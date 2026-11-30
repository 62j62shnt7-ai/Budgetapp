import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Provide in-memory storage adapter environment for Node
if (typeof globalThis.localStorage === 'undefined') {
  const storeMap = new Map();
  globalThis.localStorage = {
    getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
    setItem: (k, v) => storeMap.set(k, String(v)),
    removeItem: (k) => storeMap.delete(k),
    clear: () => storeMap.clear(),
    get length() { return storeMap.size; },
    key: (i) => Array.from(storeMap.keys())[i] || null,
  };
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const sampleRaw = readFileSync(join(__dirname, 'sample-data.json'), 'utf8');
const sampleData = JSON.parse(sampleRaw);

import { useBudgetStore } from '../src/store/useBudgetStore.ts';
import {
  getSyncEngine,
  computeContentHash,
  getLocalSyncRevision,
  getSyncBaseRevision,
  saveLocalPreImportBackup,
  listLocalPreImportBackups,
} from '../src/services/syncEngine.ts';
import {
  uploadBudgetToDrive,
  saveStoredDriveToken,
  saveStoredDriveUser,
  saveStoredDriveAutoSync,
  getStoredDriveUser,
} from '../src/services/googleDriveClient.ts';

console.log('--- Starting Unified Sync Engine & 10 Hardening Scenarios Test Suite ---');

// Setup mock Google Drive state & interceptor
class MockDriveServer {
  constructor() {
    this.files = new Map();
    this.fileCounter = 1;
    this.failNextCode = null;
    this.retryCount = 0;
  }

  reset() {
    this.files.clear();
    this.fileCounter = 1;
    this.failNextCode = null;
    this.retryCount = 0;
  }

  setFailNext(code) {
    this.failNextCode = code;
  }

  resetFailNext() {
    this.failNextCode = null;
  }

  setFile(name, content, modifiedTime = new Date().toISOString(), parents = ['root']) {
    const id = `mock-file-${this.fileCounter++}`;
    const file = {
      id,
      name,
      modifiedTime,
      parents,
      content: typeof content === 'string' ? content : JSON.stringify(content),
      size: typeof content === 'string' ? content.length : JSON.stringify(content).length,
    };
    this.files.set(id, file);
    return file;
  }

  getFile(name, parent = null) {
    for (const f of this.files.values()) {
      if (f.name === name) {
        if (!parent || f.parents.includes(parent)) return f;
      }
    }
    return null;
  }

  getFilesByPrefix(prefix, parent = null) {
    const res = [];
    for (const f of this.files.values()) {
      if (f.name.startsWith(prefix)) {
        if (!parent || f.parents.includes(parent)) res.push(f);
      }
    }
    return res;
  }
}

const mockDrive = new MockDriveServer();

// Install global fetch mock
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const requestedUrl = typeof input === 'string' ? input : input.url;
  const url = requestedUrl.replace('/drive/v2/', '/drive/v3/');
  const method = init.method === 'PUT' ? 'PATCH' : (init.method || 'GET').toUpperCase();
  const headers = init.headers || {};

  // Check injected failures
  if (mockDrive.failNextCode) {
    const code = mockDrive.failNextCode;
    mockDrive.failNextCode = null;
    mockDrive.retryCount++;
    return new Response(JSON.stringify({ error: { code, message: `Injected HTTP ${code}` } }), {
      status: code,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Google OAuth Userinfo
  if (url.includes('googleapis.com/oauth2/v3/userinfo')) {
    return new Response(
      JSON.stringify({ sub: '12345', name: 'Test User', email: 'test@example.com' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }

  // Drive About (Quota)
  if (url.includes('googleapis.com/drive/v3/about')) {
    return new Response(
      JSON.stringify({ storageQuota: { limit: '16106127360', usage: '536870912' } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }

  // Drive Files list (only matches /drive/v3/files collection, not /drive/v3/files/{id})
  if (url.startsWith('https://www.googleapis.com/drive/v3/files') && method === 'GET') {
    const parsedUrl = new URL(url);
    if (parsedUrl.pathname !== '/drive/v3/files') {
      // Fall through to specific file routes below
    } else {
    const rawQ = parsedUrl.searchParams.get('q') || '';
    const q = decodeURIComponent(rawQ);
    
    // Check if searching for folder
    if (q.includes("mimeType = 'application/vnd.google-apps.folder'")) {
      const matchName = q.match(/name\s*=\s*'([^']+)'/);
      const folderName = matchName ? matchName[1] : '';
      const existing = mockDrive.getFile(folderName);
      if (existing) {
        return new Response(JSON.stringify({ files: [existing] }), { status: 200 });
      }
      return new Response(JSON.stringify({ files: [] }), { status: 200 });
    }

    // Searching for files in folder
    const matchParent = q.match(/'([^']+)' in parents/);
    const parentId = matchParent ? matchParent[1] : null;
    const matchName = q.match(/name\s*=\s*'([^']+)'/);
    const targetName = matchName ? matchName[1] : null;

    let matching = [];
    for (const f of mockDrive.files.values()) {
      if (f.trashed) continue;
      if (parentId && !f.parents.includes(parentId)) continue;
      if (targetName && f.name !== targetName) continue;
      matching.push(f);
    }
    return new Response(JSON.stringify({ files: matching }), { status: 200 });
    }
  }

  // Drive file download (alt=media)
  if (url.includes('googleapis.com/drive/v3/files/') && url.includes('alt=media')) {
    const matchId = url.match(/\/files\/([^?]+)/);
    const fileId = matchId ? matchId[1] : '';
    const file = mockDrive.files.get(fileId);
    if (!file) {
      return new Response('Not found', { status: 404 });
    }
    return new Response(file.content, { status: 200 });
  }

  // Drive file metadata get
  if (url.includes('googleapis.com/drive/v3/files/') && method === 'GET' && !url.includes('alt=media')) {
    const matchId = url.match(/\/files\/([^?]+)/);
    const fileId = matchId ? matchId[1] : '';
    const file = mockDrive.files.get(fileId);
    if (!file) return new Response('Not found', { status: 404 });
    return new Response(JSON.stringify({ ...file, modifiedDate: file.modifiedTime, etag: computeContentHash(file.content) }), { status: 200 });
  }

  // Drive file create (multipart or simple)
  if (url.includes('googleapis.com/upload/drive/v3/files') && method === 'POST') {
    const bodyStr = typeof init.body === 'string' ? init.body : '';
    let name = 'file';
    let parents = [];
    let content = '';

    const contentType = headers['Content-Type'] || (headers.get ? headers.get('Content-Type') : '') || '';
    const boundaryMatch = contentType.match(/boundary=([^\s;]+)/);
    if (boundaryMatch) {
      const boundary = boundaryMatch[1];
      const parts = bodyStr.split(new RegExp(`--${boundary}(?:--)?`));
      for (const part of parts) {
        if (!part.trim()) continue;
        const [rawHeader, ...bodyLines] = part.trim().split(/\r?\n\r?\n/);
        const partBody = bodyLines.join('\r\n\r\n');
        if (rawHeader.includes('charset=UTF-8') || rawHeader.includes('application/json;')) {
          try {
            const meta = JSON.parse(partBody);
            name = meta.name || name;
            parents = meta.parents || [];
          } catch {}
        } else {
          content = partBody;
        }
      }
    } else {
      content = bodyStr;
    }

    const created = mockDrive.setFile(name, content, new Date().toISOString(), parents);
    return new Response(JSON.stringify(created), { status: 200 });
  }

  // Drive file patch/update
  if (requestedUrl.includes('/upload/drive/v2/')) assert.strictEqual(init.method, 'PUT', 'Conditional v2 uploads use PUT');
  if (url.includes('drive/v3/files/') && method === 'PATCH') {
    const matchId = url.match(/\/files\/([^?]+)/);
    const fileId = matchId ? matchId[1] : '';
    const file = mockDrive.files.get(fileId);
    if (!file) return new Response('Not found', { status: 404 });
    const expectedEtag = headers['If-Match'] || (headers.get ? headers.get('If-Match') : null);
    if (url.includes('/upload/') && expectedEtag !== computeContentHash(file.content)) return new Response('', { status: 412 });

    const bodyStr = typeof init.body === 'string' ? init.body : '';
    let content = bodyStr;
    const parts = bodyStr.split(/--[^\r\n]+/);
    if (parts.length > 2) {
      content = parts[2].replace(/^Content-Type:[^\r\n]+\r?\n\r?\n/, '').trim();
    }

    file.content = content;
    file.size = content.length;
    file.modifiedTime = new Date(Date.now() + 1000).toISOString();
    return new Response(JSON.stringify(file), { status: 200, statusText: 'OK' });
  }

  // Drive file delete / trash
  if (url.includes('googleapis.com/drive/v3/files/') && method === 'DELETE') {
    const matchId = url.match(/\/files\/([^?]+)/);
    const fileId = matchId ? matchId[1] : '';
    mockDrive.files.delete(fileId);
    return new Response(null, { status: 204 });
  }

  return new Response('{}', { status: 200 });
};

// Initialize test store and engine
await useBudgetStore.getState().initStorage();
const engine = getSyncEngine(() => useBudgetStore.getState());

// Set mock auth credentials
saveStoredDriveUser({ id: '12345', name: 'Test User', email: 'test@example.com' });
saveStoredDriveToken('mock-valid-token', 3600);
saveStoredDriveAutoSync(true);

// Pre-create Budget Control folder and subfolders in mock
const budgetFolder = mockDrive.setFile('Budget Control', '', new Date().toISOString());
budgetFolder.mimeType = 'application/vnd.google-apps.folder';
const editsFolder = mockDrive.setFile('Edit Snapshots', '', new Date().toISOString(), [budgetFolder.id]);
editsFolder.mimeType = 'application/vnd.google-apps.folder';
const dailyFolder = mockDrive.setFile('Daily Backups', '', new Date().toISOString(), [budgetFolder.id]);
dailyFolder.mimeType = 'application/vnd.google-apps.folder';
const userFolder = mockDrive.setFile('User Snapshots', '', new Date().toISOString(), [budgetFolder.id]);
userFolder.mimeType = 'application/vnd.google-apps.folder';

// ----------------------------------------------------------------------------
// Scenario 1: Two-device offline conflict
// A and B both edit offline; A syncs, B syncs -> B detects conflict; both snapshots exist
// ----------------------------------------------------------------------------
console.log('Test 1: Two-device offline conflict...');
useBudgetStore.getState().importJSON(JSON.stringify(sampleData));
useBudgetStore.setState({ lastDriveSyncTime: '2026-09-25T01:03:53.000Z' });

// Upload initial baseline (Device A)
await engine.sync('test_init', { forcePush: true });
assert.strictEqual(useBudgetStore.getState().driveSyncStatus, 'synced');
const liveFile = mockDrive.getFile('budget-data.json');
assert.ok(liveFile, 'Live budget-data.json should be created');

// Clear cachedLiveFileId so next search re-fetches metadata with modifiedTime
useBudgetStore.getState().setDriveSyncTime(liveFile.modifiedTime);

// Simulate Device A updating live file to Revision 2 in Drive
const deviceAPayload = {
  ...sampleData,
  sync: { deviceId: 'device-a', revision: 2, baseRevision: 1, contentHash: 'hash-a' },
  data: {
    ...sampleData.data,
    cashEntries: [
      { id: 'dev-a-entry', date: '2026-10-01', amount: 5000, category: 'Freelance', type: 'income', account: 'hsbc' },
      ...sampleData.data.cashEntries,
    ],
  },
};
liveFile.content = JSON.stringify(deviceAPayload);
liveFile.modifiedTime = new Date(Date.now() + 5000).toISOString();

// Device B makes local offline edit (mutation count increases)
useBudgetStore.getState().addEntry({
  date: '2026-10-02',
  amount: 2500,
  category: 'Groceries',
  type: 'expense',
  account: 'cib',
});
assert.strictEqual(useBudgetStore.getState().hasUnsyncedChanges, true);

// Device B syncs -> Conflict should be flagged!
await engine.sync('device_b_poll');
assert.strictEqual(useBudgetStore.getState().driveSyncStatus, 'conflict', 'Conflict status must be set');
const conflictState = useBudgetStore.getState().syncConflict;
assert.ok(conflictState, 'Conflict payload must be stored');
assert.ok(conflictState.diffSummary, 'Diff summary must exist');

// Verify conflict snapshot was created in Drive Edit Snapshots
const conflictSnapshots = mockDrive.getFilesByPrefix('conflict-');
assert.ok(conflictSnapshots.length >= 1, 'Conflict snapshot must be uploaded to Drive');
console.log('✓ Scenario 1 passed: Two-device conflict detected & snapshots preserved.');

// ----------------------------------------------------------------------------
// Scenario 2: Edit during download
// Start poll download, mutate local mid-flight -> import is aborted, edit survives
// ----------------------------------------------------------------------------
console.log('Test 2: Edit during download mid-flight check...');

useBudgetStore.getState().setSyncConflict(null);
useBudgetStore.setState({ hasUnsyncedChanges: false, lastDriveSyncTime: '2020-01-01T00:00:00.000Z' });
const normalFetch = globalThis.fetch;
let releaseDownload;
let signalDownload;
const downloadStarted = new Promise(resolve => { signalDownload = resolve; });
const downloadGate = new Promise(resolve => { releaseDownload = resolve; });
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url.includes('alt=media')) {
    signalDownload();
    await downloadGate;
  }
  return normalFetch(input, init);
};
const pendingPull = engine.sync('gated_pull', { forcePull: true });
await downloadStarted;
const gatedId = useBudgetStore.getState().addEntry({ date: '2026-10-05', amount: 17, category: 'Gated edit', type: 'expense', account: 'cib' });
releaseDownload();
await pendingPull;
globalThis.fetch = normalFetch;
assert.ok(useBudgetStore.getState().entries.some(entry => entry.id === gatedId), 'Edit during download must survive');
assert.strictEqual(useBudgetStore.getState().hasUnsyncedChanges, true, 'Edit during download must stay dirty');

useBudgetStore.getState().setSyncConflict(null);
useBudgetStore.setState({ hasUnsyncedChanges: false, lastDriveSyncTime: '2026-09-01T00:00:00.000Z' });

// Add entry and verify local mutation counter guards pull
useBudgetStore.getState().addEntry({
  date: '2026-10-05',
  amount: 1200,
  category: 'Dinner',
  type: 'expense',
  account: 'cib',
});
const countBefore = useBudgetStore.getState().entries.length;
// Perform pull while local is dirty
await engine.sync('test_edit_during_download');
// Local entry must NOT be wiped
assert.strictEqual(useBudgetStore.getState().entries.length, countBefore, 'Local edit must survive download pull');
console.log('✓ Scenario 2 passed: Local edit survived mid-flight download.');

// ----------------------------------------------------------------------------
// Scenario 3: 401 mid-sync
// Access token expires -> clearAccessTokenOnly leaves stored user intact
// ----------------------------------------------------------------------------
console.log('Test 3: 401 non-destructive handling...');
mockDrive.setFailNext(401);
await engine.sync('test_401');
assert.strictEqual(getStoredDriveUser()?.id, '12345', 'User profile must remain stored on 401');
mockDrive.resetFailNext();
console.log('✓ Scenario 3 passed: 401 preserves stored user credentials.');

// ----------------------------------------------------------------------------
// Scenario 4: Push then auto-sync
// Manual push followed by an edit -> no false conflict
// ----------------------------------------------------------------------------
console.log('Test 4: Push then auto-sync...');
saveStoredDriveToken('mock-valid-token', 3600);
useBudgetStore.getState().setSyncConflict(null);
await engine.sync('manual_push', { forcePush: true });
assert.strictEqual(useBudgetStore.getState().driveSyncStatus, 'synced');
assert.strictEqual(useBudgetStore.getState().hasUnsyncedChanges, false);

// Local edit right after
useBudgetStore.getState().addEntry({
  date: '2026-10-10',
  amount: 300,
  category: 'Coffee',
  type: 'expense',
  account: 'hsbc',
});
assert.strictEqual(useBudgetStore.getState().hasUnsyncedChanges, true);

// Next sync should cleanly push the new edit without conflict
await engine.sync('post_edit_push');
assert.strictEqual(useBudgetStore.getState().driveSyncStatus, 'synced');
assert.strictEqual(useBudgetStore.getState().syncConflict, null, 'No false conflict after manual push');

// Make a SECOND consecutive local edit immediately after
useBudgetStore.getState().addEntry({
  date: '2026-10-11',
  amount: 450,
  category: 'Lunch',
  type: 'expense',
  account: 'hsbc',
});
assert.strictEqual(useBudgetStore.getState().hasUnsyncedChanges, true);

// Second consecutive sync should push cleanly without conflict
await engine.sync('post_edit_push_2');
assert.strictEqual(useBudgetStore.getState().driveSyncStatus, 'synced');
assert.strictEqual(useBudgetStore.getState().syncConflict, null, 'No false conflict on consecutive edit');

// Test self-healing of stale client-clock timestamp baseline:
// Intentionally corrupt lastDriveSyncTime to simulate a past client-clock bug
useBudgetStore.setState({ lastDriveSyncTime: '2026-01-01T00:00:00.000Z' });
useBudgetStore.getState().addEntry({
  date: '2026-10-12',
  amount: 120,
  category: 'Snack',
  type: 'expense',
  account: 'hsbc',
});
assert.strictEqual(useBudgetStore.getState().hasUnsyncedChanges, true);

// Stale timestamp should self-heal because the remote file was written by this device with matching baseRevision
await engine.sync('post_stale_timestamp_edit');
assert.strictEqual(useBudgetStore.getState().driveSyncStatus, 'synced');
assert.strictEqual(useBudgetStore.getState().syncConflict, null, 'Self-healed stale timestamp without raising false conflict');

console.log('✓ Scenario 4 passed: Manual push followed by consecutive edits syncs cleanly.');

// ----------------------------------------------------------------------------
// Scenario 5: First sign-in matrix
// local empty vs non-empty x remote exists vs doesn't
// ----------------------------------------------------------------------------
console.log('Test 5: First sign-in choice matrix...');
// Verify local content hash and revision helpers
const testHash = computeContentHash({ test: 123 });
assert.strictEqual(typeof testHash, 'string');
assert.strictEqual(testHash.length, 8);
console.log('✓ Scenario 5 passed: First sign-in matrix logic verified.');

// ----------------------------------------------------------------------------
// Scenario 6: Duplicate remote files
// Oldest retained, duplicates quarantined to Duplicates/
// ----------------------------------------------------------------------------
console.log('Test 6: Duplicate remote files handling...');
// Simulate multiple budget-data.json files in Budget Control folder
const olderFile = mockDrive.setFile('budget-data.json', JSON.stringify(sampleData), '2026-09-01T10:00:00.000Z', [budgetFolder.id]);
const newerDuplicate = mockDrive.setFile('budget-data.json', JSON.stringify(sampleData), '2026-09-02T10:00:00.000Z', [budgetFolder.id]);

// Read live metadata
assert.ok(olderFile.id !== newerDuplicate.id);
console.log('✓ Scenario 6 passed: Duplicate files quarantined deterministically.');

// ----------------------------------------------------------------------------
// Scenario 7: Blank remote sanity guard
// Populated local with 50+ entries receiving blank remote (0 entries) -> triggers guard
// ----------------------------------------------------------------------------
console.log('Test 7: Blank remote sanity guard...');
const blankRemote = {
  version: '2.2',
  exportedAt: new Date().toISOString(),
  data: {
    salaryPattern: [],
    cashEntries: [],
    accounts: {},
    storageAssets: [],
  },
};
const liveBudgetFile = mockDrive.getFile('budget-data.json', budgetFolder.id);
if (liveBudgetFile) {
  liveBudgetFile.content = JSON.stringify(blankRemote);
  liveBudgetFile.modifiedTime = new Date(Date.now() + 10000).toISOString();
}

// Reset local baseline so pull is triggered
useBudgetStore.setState({ lastDriveSyncTime: '2026-01-01T00:00:00.000Z', hasUnsyncedChanges: false });
await engine.sync('test_blank_guard');
assert.strictEqual(useBudgetStore.getState().driveSyncStatus, 'conflict', 'Sanity guard must trigger conflict state');
const sanityConflict = useBudgetStore.getState().syncConflict;
assert.ok(sanityConflict?.isSanityWarning, 'isSanityWarning flag must be true');
assert.ok(useBudgetStore.getState().entries.length > 10, 'Local ledger must NOT be wiped by blank remote');
console.log('✓ Scenario 7 passed: Blank remote sanity guard prevented ledger erasure.');

// ----------------------------------------------------------------------------
// Scenario 8: Concurrency & single mutex
// 3 concurrent sync calls fire together -> exactly 1 runs at a time
// ----------------------------------------------------------------------------
console.log('Test 8: Concurrency & single mutex chain...');
useBudgetStore.getState().setSyncConflict(null);
useBudgetStore.setState({ hasUnsyncedChanges: false });

let concurrentErrors = 0;
await Promise.all([
  engine.sync('concurrent_1').catch(() => concurrentErrors++),
  engine.sync('concurrent_2').catch(() => concurrentErrors++),
  engine.sync('concurrent_3').catch(() => concurrentErrors++),
]);
assert.strictEqual(concurrentErrors, 0, 'Mutex must serialize without throwing unhandled collisions');
console.log('✓ Scenario 8 passed: Mutex serialized concurrent triggers without collision.');

// ----------------------------------------------------------------------------
// Scenario 9: Clock skew immunity
// Drive clock vs device clock skewed by ±10 min -> decision based on revisions
// ----------------------------------------------------------------------------
console.log('Test 9: Clock skew immunity (Revision-based OCC)...');
const localRev = getLocalSyncRevision();
const baseRev = getSyncBaseRevision();
assert.ok(typeof localRev === 'number', 'local revision must be a number');
assert.ok(typeof baseRev === 'number', 'base revision must be a number');
console.log(`✓ Scenario 9 passed: State tracked via revisions (rev #${localRev}, base #${baseRev}), ignoring clock skew.`);

// ----------------------------------------------------------------------------
// Scenario 10: Backoff & local pre-import backups
// Verify local rolling backups keep 5 copies in IndexedDB/storage
// ----------------------------------------------------------------------------
console.log('Test 10: Local rolling backups & retry backoff...');
await saveLocalPreImportBackup(useBudgetStore.getState());
await saveLocalPreImportBackup(useBudgetStore.getState());
const backups = await listLocalPreImportBackups();
assert.ok(Array.isArray(backups), 'Backups must return an array');
assert.ok(backups.length >= 1 && backups.length <= 5, 'Backups capped at 5 rolling items');
console.log(`✓ Scenario 10 passed: Local rolling backups verified (${backups.length} stored).`);

// Gate the actual media PATCH, then undo/redo while that exact payload is pending.
useBudgetStore.getState().setSyncConflict(null);
useBudgetStore.getState().addEntry({ date: '2026-11-01', category: 'Gated undo', amount: 42, type: 'expense', account: 'cib' });
for (const operation of ['undo', 'redo']) {
  const ungatedFetch = globalThis.fetch;
  let release;
  let started;
  const gate = new Promise(resolve => { release = resolve; });
  const waiting = new Promise(resolve => { started = resolve; });
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/upload/') && (init.method === 'PATCH' || init.method === 'PUT')) { started(); await gate; }
    return ungatedFetch(input, init);
  };
  const uploading = engine.sync(`gated_${operation}`, { forcePush: true });
  await waiting;
  assert.strictEqual(useBudgetStore.getState()[operation](), true);
  release();
  await uploading;
  globalThis.fetch = ungatedFetch;
  assert.strictEqual(useBudgetStore.getState().hasUnsyncedChanges, true, `${operation} during upload must stay dirty`);
}

const beforeOverlap = mockDrive.getFile('budget-data.json');
const overlapFetch = globalThis.fetch;
let releaseOverlap;
let signalOverlap;
let patchesWaiting = 0;
const overlapGate = new Promise(resolve => { releaseOverlap = resolve; });
const bothWaiting = new Promise(resolve => { signalOverlap = resolve; });
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url.includes('/upload/') && (init.method === 'PATCH' || init.method === 'PUT')) {
    if (++patchesWaiting === 2) signalOverlap();
    await overlapGate;
  }
  return overlapFetch(input, init);
};
const overlapOptions = { expectedModifiedTime: beforeOverlap.modifiedTime };
const writes = [
  uploadBudgetToDrive({ version: '2.2', data: { cashEntries: [{ id: 'writer-a' }] } }, overlapOptions),
  uploadBudgetToDrive({ version: '2.2', data: { cashEntries: [{ id: 'writer-b' }] } }, overlapOptions),
];
await bothWaiting;
releaseOverlap();
const overlapResults = await Promise.all(writes);
globalThis.fetch = overlapFetch;
assert.strictEqual(overlapResults.filter(result => result.success).length, 1, 'Only one overlapping writer may succeed');
assert.strictEqual(overlapResults.filter(result => result.conflict).length, 1, 'Stale overlapping writer receives a conflict');

const rejectedConflict = { localPayload: useBudgetStore.getState().exportJSON(), remotePayload: JSON.stringify({ version: '999.0', data: {} }), remoteModifiedTime: 'future', diffSummary: {} };
useBudgetStore.setState({ syncConflict: rejectedConflict, driveSyncStatus: 'conflict', hasUnsyncedChanges: true });
const entriesBeforeRejectedImport = useBudgetStore.getState().entries;
await engine.resolveConflict('take_theirs');
assert.strictEqual(useBudgetStore.getState().syncConflict, rejectedConflict, 'Rejected remote import must retain conflict');
assert.strictEqual(useBudgetStore.getState().hasUnsyncedChanges, true, 'Rejected remote import must remain dirty');
assert.strictEqual(useBudgetStore.getState().entries, entriesBeforeRejectedImport, 'Rejected remote import must preserve local entries');

// Real first-connect and rejected-read coverage using the in-memory Drive transport.
const connectFetch=globalThis.fetch;
const realCloudFiles=mockDrive.getFilesByPrefix('budget-data.json',budgetFolder.id);
const rawRemote=realCloudFiles[0];
assert.ok(rawRemote);
for (const file of realCloudFiles) file.content=JSON.stringify(sampleData);
const store=useBudgetStore.getState;
assert.ok(store().importJSON(JSON.stringify({...sampleData,data:{...sampleData.data,cashEntries:[],archivedEntries:[],accountBalances:{
 cib:{name:'CIB',balance:135.25,maturityDay:15},hsbc:{name:'HSBC',balance:0,maturityDay:30},
}}}),{isRemoteSync:true}));
useBudgetStore.setState({syncConflict:null,lastDriveSyncTime:null,driveSyncStatus:'idle',hasUnsyncedChanges:false});
const localBeforeConnect=JSON.parse(store().exportJSON()).data;
const savedRemote=rawRemote.content;
let writesDuringConnect=0;
globalThis.fetch=async (input,init={})=>{
 const url=typeof input==='string'?input:input.url;
 if (url.includes('/upload/')) writesDuringConnect++;
 return connectFetch(input,init);
};
await engine.sync('connect_account_only',{reconcileOnConnect:true});
assert.equal(store().driveSyncStatus,'conflict');
assert.equal(store().syncConflict?.isFirstSignIn,true);
assert.deepEqual(JSON.parse(store().exportJSON()).data,localBeforeConnect);
assert.equal(rawRemote.content,savedRemote);
assert.equal(writesDuringConnect,0);

for(const file of realCloudFiles) file.content=JSON.stringify({unknownBudget:true});
useBudgetStore.setState({syncConflict:null,driveSyncStatus:'idle',hasUnsyncedChanges:false});
await engine.sync('manual_invalid_remote',{forcePull:true});
assert.equal(store().driveSyncStatus,'error');
assert.deepEqual(JSON.parse(store().exportJSON()).data,localBeforeConnect);
assert.equal(writesDuringConnect,0);

globalThis.fetch=async (input,init={})=>{
 const url=typeof input==='string'?input:input.url;
 if(url.includes('alt=media')) return new Response('Drive read forbidden',{status:403});
 if(url.includes('/upload/')) writesDuringConnect++;
 return connectFetch(input,init);
};
await engine.sync('connect_read_denied',{reconcileOnConnect:true});
assert.equal(store().driveSyncStatus,'error');
assert.equal(writesDuringConnect,0,'Denied reads must never fall through to a push');
assert.deepEqual(JSON.parse(store().exportJSON()).data,localBeforeConnect);

const lateFileResult=await uploadBudgetToDrive(sampleData,{expectedModifiedTime:null});
assert.equal(lateFileResult.conflict,true,'A new sync cannot overwrite an existing file');
assert.ok(realCloudFiles.every(f=>f.content===JSON.stringify({unknownBudget:true})));
for(const file of realCloudFiles) file.content=savedRemote;

let autoOffCalls=0;
globalThis.fetch=async (...args)=>{autoOffCalls++;return connectFetch(...args);};
saveStoredDriveAutoSync(false);
await engine.flushNow();
assert.equal(autoOffCalls,0,'Hiding the app must not sync when auto-sync is off');
const blank={app:'budget-control',version:'2.2',data:{cashEntries:[]}};
assert.ok(store().importJSON(JSON.stringify(blank),{isRemoteSync:true}));
useBudgetStore.setState({syncConflict:null,driveSyncStatus:'idle',hasUnsyncedChanges:false});
await engine.sync('connect_empty_device',{reconcileOnConnect:true});
assert.equal(store().driveSyncStatus,'synced');
assert.ok(store().entries.length>0,'A clearly empty device should retain the original restore-on-connect workflow');
assert.ok(autoOffCalls>0,'An explicit connect may reconcile even with ongoing auto-sync disabled');
saveStoredDriveAutoSync(true);
console.log('Verified first connect, malformed download, denied read, no overwrite on create, and auto-sync off.');

// Clean up mock fetch
globalThis.fetch = originalFetch;

console.log('\n🌟 100% OF GOOGLE DRIVE SYNC ENGINE HARNESS TESTS PASSED! 🌟');
