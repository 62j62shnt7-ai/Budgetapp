import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import http from 'http';
import { spawn } from 'child_process';

// Optional first argument: path to a backup JSON to audit against.
// Defaults to the committed sample fixture so `npm run test:ui` behaves as before.
const dataPath = process.argv[2] || 'test/sample-data.json';
if (!fs.existsSync(dataPath)) {
  throw new Error(`Data file not found: ${dataPath}`);
}
const sampleData = JSON.parse(fs.readFileSync(dataPath, 'utf-8'));
console.log(`Auditing with data from: ${dataPath}`);

// Optional second argument: prefix for the screenshot filenames, so a run
// against different data does not overwrite the committed reference set.
const shotPrefix = process.argv[3] || '';
const auditTheme = process.env.BUDGET_AUDIT_THEME === 'light' ? 'light' : 'dark';
const useBuiltApp = process.env.BUDGET_AUDIT_DIST === '1';
const appUrl = 'http://localhost:5173';

function checkServer(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      resolve(res.statusCode >= 200 && res.statusCode < 400);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1500, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function ensureServer(port = 5173) {
  const url = `http://localhost:${port}`;
  const isRunning = await checkServer(url);
  if (isRunning) {
    console.log(`Server already running at ${url}`);
    return null;
  }

  console.log(`Starting Vite dev server on port ${port}...`);
  const serverProcess = spawn('npx', ['vite', '--port', String(port)], {
    stdio: 'ignore',
    detached: false,
    shell: process.platform === 'win32',
  });

  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 300));
    if (await checkServer(url)) {
      console.log(`Vite dev server is ready at ${url}`);
      return serverProcess;
    }
  }
  throw new Error(`Failed to start Vite dev server on ${url} within 10 seconds.`);
}

async function launchBrowser() {
  if (process.env.BUDGET_CHROMIUM_PATH) return chromium.launch({executablePath:process.env.BUDGET_CHROMIUM_PATH,headless:true});
  try {
    return await chromium.launch({ headless: true });
  } catch {
    console.log('Playwright bundled chromium not found, attempting system Google Chrome channel...');
    try {
      return await chromium.launch({ channel: 'chrome', headless: true });
    } catch (err2) {
      console.log('Attempting system Chrome executable path directly...');
      const macPath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
      if (fs.existsSync(macPath)) {
        return await chromium.launch({ executablePath: macPath, headless: true });
      }
      throw err2;
    }
  }
}

async function run() {
  const screenshotDir = process.env.BUDGET_AUDIT_SCREENSHOTS || 'test/screenshots';
  if (!fs.existsSync(screenshotDir)) {
    fs.mkdirSync(screenshotDir, { recursive: true });
  }

  const serverProcess = useBuiltApp ? null : await ensureServer(5173);
  let browser;

  try {
    browser = await launchBrowser();
  
  const testViewports = [
    { name: 'mobile-small', width: 320, height: 740 },
    { name: 'tablet', width: 768, height: 1024 },
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'desktop-wide', width: 1920, height: 1080 },
    { name: 'mobile', width: 390, height: 844 }
  ];

  for (const vp of testViewports) {
    console.log(`\n=== Testing Viewport: ${vp.name} (${vp.width}x${vp.height}) ===`);
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      serviceWorkers: 'block',
    });
    if (useBuiltApp) {
      const dist = path.resolve('dist');
      assert.ok(fs.existsSync(path.join(dist, 'index.html')), 'Build the app before auditing dist');
      await context.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== appUrl) return route.abort();
        const file = path.resolve(dist, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
        if (!file.startsWith(dist + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404 });
        return route.fulfill({ path: file });
      });
    }
    const page = await context.newPage();

    // Seed before the app initializes IndexedDB and theme preferences.
    const seedUrl = appUrl + '/__audit_seed';
    await page.route(seedUrl, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    await page.goto(seedUrl);

    // Seed localStorage with sample data
    await page.evaluate(({ data, theme }) => {
      const STORAGE_KEYS = {
        salary: 'budget-control-salary-pattern',
        entries: 'budget-control-cash-entries',
        installments: 'budget-control-installments',
        storage: 'budget-control-storage-assets',
        accounts: 'budget-control-account-balances',
        asf: 'budget-control-asf-jobs',
        irq: 'budget-control-irq-jobs',
        partTimeJobs: 'budget-control-part-time-jobs',
        rates: 'budget-control-rates',
        entryActuals: 'budget-control-entry-actuals',
        entryActualDates: 'budget-control-entry-actual-dates',
        deletedForecasts: 'budget-control-deleted-forecasts',
        archivedEntries: 'budget-control-archived-entries',
        creditDues: 'budget-control-credit-dues',
        creditDueMonths: 'budget-control-credit-due-months',
        creditSettlementOverrides: 'budget-control-credit-settlement-overrides',
        salaryAnchor: 'budget-control-salary-anchor',
        theme: 'budget-control-theme',
      };

      const payload = data.data || data;
      localStorage.setItem(STORAGE_KEYS.entries, JSON.stringify(payload.cashEntries || payload.entries || []));
      localStorage.setItem(STORAGE_KEYS.salary, JSON.stringify(payload.salaryPattern || []));
      localStorage.setItem(STORAGE_KEYS.installments, JSON.stringify(payload.installments || []));
      localStorage.setItem(STORAGE_KEYS.storage, JSON.stringify(payload.storageAssets || []));
      localStorage.setItem(STORAGE_KEYS.accounts, JSON.stringify(payload.accountBalances || payload.accounts || {}));
      localStorage.setItem(STORAGE_KEYS.asf, JSON.stringify(payload.asfJobs || []));
      localStorage.setItem(STORAGE_KEYS.irq, JSON.stringify(payload.irqJobs || []));
      localStorage.setItem(STORAGE_KEYS.partTimeJobs, JSON.stringify(payload.partTimeJobs || []));
      localStorage.setItem(STORAGE_KEYS.rates, JSON.stringify(payload.ratesData || payload.rates || {}));
      localStorage.setItem(STORAGE_KEYS.entryActuals, JSON.stringify(payload.entryActuals || {}));
      localStorage.setItem(STORAGE_KEYS.entryActualDates, JSON.stringify(payload.entryActualDates || {}));
      localStorage.setItem(STORAGE_KEYS.deletedForecasts, JSON.stringify(payload.deletedForecasts || []));
      localStorage.setItem(STORAGE_KEYS.archivedEntries, JSON.stringify(payload.archivedEntries || []));
      localStorage.setItem(STORAGE_KEYS.creditDues, JSON.stringify(payload.creditDues || {}));
      localStorage.setItem(STORAGE_KEYS.creditDueMonths, JSON.stringify(payload.creditDueMonths || {}));
      localStorage.setItem(STORAGE_KEYS.creditSettlementOverrides, JSON.stringify(payload.creditSettlementOverrides || {}));
      localStorage.setItem(STORAGE_KEYS.salaryAnchor, JSON.stringify(payload.salaryAnchorMonth || ''));
      localStorage.setItem(STORAGE_KEYS.theme, JSON.stringify(theme));
      localStorage.setItem('budget-control-seed-version', 'blank-template-v2');
      localStorage.setItem('budget-control-salary-materialized', 'true');
    }, { data: sampleData, theme: auditTheme });

    await page.goto(appUrl, { waitUntil: 'networkidle' });
    await page.waitForFunction((theme) => document.documentElement.dataset.theme === theme, auditTheme, { timeout: 5000 });
    await page.waitForTimeout(300);

    const tabs = ['dashboard', 'deficits', 'cashflow', 'history', 'accounts', 'storage', 'jobs', 'rates', 'cards', 'tools'];
    const primaryMobileLabels = { dashboard: 'Home', cashflow: 'Cashflow', cards: 'Cards' };
    const moreViewLabels = { deficits: 'Deficits', history: 'History', storage: 'Assets', jobs: 'Jobs', rates: 'Rates', accounts: 'Accounts', tools: 'Tools' };

    for (const tab of tabs) {
      if (vp.width > 980) {
        const sidebarButton = page.locator(`.sidebar button[data-view="${tab}"]`);
        await sidebarButton.click();
      } else if (primaryMobileLabels[tab]) {
        const label = primaryMobileLabels[tab];
        await page.getByRole('navigation', { name: 'Mobile primary navigation' }).getByRole('button', { name: label, exact: true }).click();
      } else {
        await page.getByRole('button', { name: 'More views' }).click();
        await page.getByRole('dialog', { name: 'Menu & Quick Actions' }).getByRole('button', { name: moreViewLabels[tab], exact: true }).click();
      }

      await page.evaluate(() => window.scrollTo(0, 0));

      await page.waitForTimeout(300);
      await page.evaluate(() => window.scrollTo(0, 0));

      // Check overflow
      const overflow = await page.evaluate(() => {
        return {
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          hasHorizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1
        };
      });

      console.log(`[${vp.name}] Tab: ${tab} - Horizontal Overflow: ${overflow.hasHorizontalScroll}`);
      assert.equal(overflow.hasHorizontalScroll, false, `${vp.name}/${tab} has horizontal page overflow`);

      const elementBounds = await page.evaluate(() => {
        const title = document.querySelector('#viewTitle')?.getBoundingClientRect();
        const quickAdd = document.querySelector('.mobile-quick-add-btn')?.getBoundingClientRect();
        const controls = document.querySelector('.cashflow-period-controls');
        const controlsBounds = controls?.getBoundingClientRect();
        const dashboardRows = Array.from(document.querySelectorAll('.dashboard-summary-grid .list-row'));
        const chartLabels = Array.from(document.querySelectorAll('.forecast-x-axis-label'))
          .map((element) => element.getBoundingClientRect())
          .sort((a, b) => a.left - b.left);
        const overlaps = Boolean(title && quickAdd && title.left < quickAdd.right && title.right > quickAdd.left && title.top < quickAdd.bottom && title.bottom > quickAdd.top);
        const periodControlsOverflow = Boolean(controls && controlsBounds && Array.from(controls.querySelectorAll('input[type="date"], .full-list-btn')).some((element) => {
          const bounds = element.getBoundingClientRect();
          return bounds.right > controlsBounds.right + 1 || bounds.left < controlsBounds.left - 1;
        }));
        const dashboardRowOverflow = dashboardRows.some((row) => {
          const rowBounds = row.getBoundingClientRect();
          const paddingRight = Number.parseFloat(getComputedStyle(row).paddingRight) || 0;
          return Array.from(row.children).some((child) => child.getBoundingClientRect().right > rowBounds.right - paddingRight + 1);
        });
        const chartLabelsOverlap = chartLabels.some((bounds, index) => index > 0 && chartLabels[index - 1].right > bounds.left + 1);

        return { overlaps, periodControlsOverflow, dashboardRowOverflow, chartLabelsOverlap };
      });

      if (vp.width <= 768) {
        assert.equal(elementBounds.overlaps, false, `${vp.name}/${tab} topbar title overlaps quick add`);
      }
      if (tab === 'cashflow') {
        assert.equal(elementBounds.periodControlsOverflow, false, `${vp.name} Cashflow period controls exceed their container`);
        const adminToggle = page.getByRole('button', { name: 'Cash Flow Admin Mode', exact: true });
        const cashflowLedger = page.getByRole('region', { name: 'Cash Flow ledger' });
        const finish = cashflowLedger.locator('.finish-loan-btn').first();
        const remove = cashflowLedger.locator('.delete-button').first();
        assert.equal(await finish.count(), 0);
        assert.equal(await remove.count(), 0);
        await adminToggle.click();
        assert.equal(await finish.isEnabled(), true);
        assert.equal(await remove.isEnabled(), true);
        if (vp.name === 'desktop-wide') {
          const actionBounds = await page.locator('.cashflow-view .table-wrap').evaluate((ledger) => {
            const visibleRight = ledger.getBoundingClientRect().left + ledger.clientLeft + ledger.clientWidth;
            return ['.delete-button', '.finish-loan-btn'].map((selector) => {
              const button = ledger.querySelector(selector);
              const bounds = button?.getBoundingClientRect();
              return { selector, visible: Boolean(bounds && bounds.width > 0 && bounds.right <= visibleRight + 1) };
            });
          });
          for (const action of actionBounds) {
            assert.equal(action.visible, true, `Wide Cash Flow ledger should show ${action.selector} without horizontal scrolling`);
          }
        }
        await adminToggle.click();
        assert.equal(await finish.count(), 0);
        assert.equal(await remove.count(), 0);
      }
      if (vp.width > 768 && (tab === 'cashflow' || tab === 'history')) {
        if (tab === 'history') {
          await page.getByRole('tab', { name: 'Transactions', exact: true }).click();
        }
        if (tab === 'history') {
          const actions = page.getByRole('columnheader', {name:'Actions',exact:true});
          assert.equal(await actions.count(),0);
          await page.getByRole('button',{name:/Admin Mode: Locked/}).click();
          assert.equal(await actions.count(),1);
          await page.getByRole('button',{name:/Admin Mode: Active/}).click();
          assert.equal(await actions.count(),0);
        }
        const ledgerName = tab === 'history' ? 'History transactions' : 'Cash Flow ledger';
        const ledger = page.getByRole('region', { name: ledgerName });
        const headers = await ledger.locator(':scope > table > thead th').evaluateAll((cells) =>
          cells.filter((cell) => cell.getBoundingClientRect().width > 0).map((cell) => cell.textContent.trim())
        );
        assert.deepEqual(headers, tab === 'history'
          ? ['Date', 'Category', 'Account', 'Type', ...(vp.width >= 1800 ? ['Source'] : []), 'Forecast', 'Actual', 'Variance']
          : ['Date', 'Category', 'Account', ...(vp.width >= 1500 ? ['Type'] : []),
            ...(vp.width >= 1800 ? ['Source'] : []), 'Amount', 'Actual', 'Balance After'],
        `${vp.name}/${tab} must show the expected ledger columns`);
      }

      if (tab === 'dashboard' && vp.width <= 360) {
        assert.equal(elementBounds.dashboardRowOverflow, false, `${vp.name} Dashboard summary text exceeds its row`);
      }
      if (tab === 'dashboard' && vp.width <= 390) {
        assert.equal(elementBounds.chartLabelsOverlap, false, `${vp.name} Dashboard forecast date labels overlap`);
      }

      if (process.env.BUDGET_AUDIT_NO_SCREENSHOTS !== '1') await page.screenshot({
        path: path.join(screenshotDir, `${shotPrefix}${vp.name}-${tab}.png`),
        fullPage: true
      });
    }

    if (vp.name === 'desktop') {
      const closeModal = async () => {
        await page.keyboard.press('Escape');
        await page.waitForTimeout(250);
        const openModal = await page.$('dialog.native-dialog[open]');
        if (openModal) {
          const btn = await openModal.$('button[aria-label="Close"], button[aria-label="Close dialog"], button.close-dialog-btn');
          if (btn) await btn.click();
          await page.waitForTimeout(200);
        }
      };

      // Test Entry Modal
      await page.keyboard.press('e');
      await page.waitForTimeout(300);
      const entryDialogHasFocus = await page.evaluate(() => {
        const dialog = document.querySelector('dialog.entry-dialog[open]');
        return Boolean(dialog && dialog.contains(document.activeElement));
      });
      assert.equal(entryDialogHasFocus, true, 'Entry dialog should receive keyboard focus when opened');
      const lastEntryControlHasFocus = await page.evaluate(() => {
        const dialog = document.querySelector('dialog.entry-dialog[open]');
        const focusableElements = Array.from(dialog?.querySelectorAll(
          'button:not(:disabled), input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea:not(:disabled)'
        ) || []).filter((element) => element.getClientRects().length > 0);
        focusableElements?.[focusableElements.length - 1]?.focus();
        return document.activeElement === focusableElements[focusableElements.length - 1];
      });
      assert.equal(lastEntryControlHasFocus, true, 'The final visible entry control should receive focus before boundary testing');
      await page.keyboard.press('Tab');
      const entryDialogKeepsFocus = await page.evaluate(() => {
        const dialog = document.querySelector('dialog.entry-dialog[open]');
        return Boolean(dialog && dialog.contains(document.activeElement));
      });
      assert.equal(entryDialogKeepsFocus, true, 'Tab navigation should remain inside the entry dialog');
      if (process.env.BUDGET_AUDIT_NO_SCREENSHOTS !== '1') await page.screenshot({ path: path.join(screenshotDir, `${shotPrefix}desktop-modal-entry.png`) });
      await closeModal();
      assert.equal(
        await page.evaluate(() => document.activeElement?.getAttribute('data-view')),
        tabs.at(-1),
        'Closing the entry dialog should return focus to its launcher context'
      );

      // Test Manage Data Tools Modal
      await page.click('#openDataToolsBtn');
      await page.waitForTimeout(300);
      if (process.env.BUDGET_AUDIT_NO_SCREENSHOTS !== '1') await page.screenshot({ path: path.join(screenshotDir, `${shotPrefix}desktop-modal-tools.png`) });
      await closeModal();

      // Test Take Loan Modal
      await page.click('#addLoanBtn');
      await page.waitForTimeout(300);
      if (process.env.BUDGET_AUDIT_NO_SCREENSHOTS !== '1') await page.screenshot({ path: path.join(screenshotDir, `${shotPrefix}desktop-modal-loan.png`) });
      await closeModal();

      // The hosted private preview intentionally exposes no Drive sign-in.
      const drive = page.locator('#gistSyncBtn');
      if (await drive.isVisible()) {
        await drive.click();
        await page.waitForTimeout(300);
        if (process.env.BUDGET_AUDIT_NO_SCREENSHOTS !== '1') await page.screenshot({ path: path.join(screenshotDir, `${shotPrefix}desktop-modal-gist.png`) });
        await closeModal();
      }
    }

    if (vp.width <= 768) {
      const moreButton = page.getByRole('button', { name: 'More views' });
      await moreButton.click();

      const actionSheet = page.getByRole('dialog', { name: 'Menu & Quick Actions' });
      const closeButton = actionSheet.getByRole('button', { name: 'Close action sheet' });
      await assert.doesNotReject(() => closeButton.waitFor({ state: 'visible' }));
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Close action sheet');

      await page.keyboard.press('Shift+Tab');
      assert.match(await page.evaluate(() => document.activeElement?.textContent || ''), /Refresh App/);
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Close action sheet');

      await page.keyboard.press('Escape');
      await actionSheet.waitFor({ state: 'detached' });
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'More views');

      if (vp.width <= 360) {
        const addExpenseButton = page.getByRole('navigation', { name: 'Mobile primary navigation' }).getByRole('button', { name: 'Add expense', exact: true });
        await addExpenseButton.click();
        const entryDialog = page.getByRole('dialog', { name: 'Add Expense' });
        await entryDialog.waitFor({ state: 'visible' });
        assert.equal(
          await page.evaluate(() => document.querySelector('dialog.entry-dialog')?.contains(document.activeElement)),
          true,
          'Mobile entry dialog should receive keyboard focus'
        );
        await page.keyboard.press('Escape');
        await entryDialog.waitFor({ state: 'detached' });
        assert.equal(await addExpenseButton.evaluate((button) => button === document.activeElement), true);
      }
    }

    await context.close();
  }
} finally {
  if (browser) {
    await browser.close().catch(() => {});
  }
  if (serverProcess) {
    serverProcess.kill();
  }
}
console.log('UI Audit Complete.');
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
