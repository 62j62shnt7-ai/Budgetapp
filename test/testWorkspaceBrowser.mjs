import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright';

const [baseDist, backup] = process.argv.slice(2);
assert.ok(baseDist && backup, 'Usage: node test/testWorkspaceBrowser.mjs BASELINE_DIST BACKUP_JSON');
const types = {html:'text/html', js:'application/javascript', css:'text/css', svg:'image/svg+xml', webmanifest:'application/manifest+json'};
const at = (pathname) => pathname === '/' ? '/index.html' : pathname;
const server = createServer(async (request,response) => {
  const requestPath = new URL(request.url,'http://localhost').pathname;
  const baseline = requestPath.startsWith('/baseline/');
  const path = at(baseline ? requestPath.slice('/baseline'.length) : requestPath);
  if (!/^\/[a-zA-Z0-9_./-]+$/.test(path) || path.includes('..')) return response.writeHead(404).end();
  try {
    const contents = await readFile(join(baseline ? baseDist : 'dist', path));
    response.writeHead(200,{'content-type':types[path.split('.').pop()]??'application/octet-stream','cache-control':'no-store'}).end(contents);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const labels = {
  dashboard: 'Overview', accounts:'Accounts', cards:'Cards', cashflow:'Cash Flow', history:'History',
  storage:'Assets', deficits:'Deficits', jobs:'Jobs', rates:'Rates', tools:'Tools',
};
const measureIds = ['#totalNetWorth','#actualCashToday','#cibCreditDue','#hsbcCreditDue','#fLineStartCash','#fLineEndCash','#fLineLowestPoint','#fLineSafeToSpend','#fLineEntryCount'];
const pageErrors=[];
let browser;
const newTestPage = async (path, options = {}) => {
  const context = await browser.newContext({ viewport:{width:1440,height:1000}, ...options });
  await context.route('**/*',route=>new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  page.on('pageerror', error => pageErrors.push(error.name));
  page.setDefaultTimeout(6500);
  await page.goto(origin + path);
  return { page, context };
};
const importFrom = async (page, isBaseline) => {
  if (isBaseline) {
    await page.locator('#openDataToolsBtn').click();
  } else {
    await page.getByRole('navigation',{ name:'Main views' }).getByRole('button',{name:'Tools',exact:true}).click();
    await page.getByRole('button',{name:/^Manage data Import a backup/}).click();
  }
  await page.locator('input[type=file]').first().setInputFiles(backup);
  await page.getByRole('button',{name:'Restore backup',exact:true}).click();
  await page.getByText(/^Restored [0-9]+ entries,/).waitFor();
};
const compareExact = (a,b,message) => assert.ok(JSON.stringify(a)===JSON.stringify(b),message);
const snapshot = async (page) => {
  await page.locator(measureIds[0]).waitFor();
  return page.evaluate(ids=>ids.map(id=>document.querySelector(id)?.textContent?.trim()),measureIds);
};
const readExport = async (page, dataBtn) => {
  await dataBtn.click();
  const download = page.waitForEvent('download');
  await page.getByRole('button',{name:'Export Backup (JSON)',exact:true}).click();
  const data = JSON.parse(await readFile(await (await download).path(),'utf8')).data;
  await page.keyboard.press('Escape');
  return data;
};
const go = (page,id) => page.getByRole('navigation',{name:'Main views'}).getByRole('button',{name:labels[id],exact:true}).click();
try {
  browser = await chromium.launch({headless:true,...(process.env.BUDGET_CHROMIUM_PATH?{executablePath:process.env.BUDGET_CHROMIUM_PATH}:{})});
  const base = (await newTestPage('/baseline/')).page;
  const desk = (await newTestPage('/')).page;
  await importFrom(base,true);
  await importFrom(desk,false);
  await go(desk,'dashboard');
  const baseMeasures = await snapshot(base);
  assert.equal(baseMeasures.filter(x=>x!==undefined).length,measureIds.length);
  compareExact(await snapshot(desk),baseMeasures,'Displayed financial metrics must match functional baseline');
  await desk.reload();
  compareExact(await snapshot(desk),baseMeasures,'Reload must preserve financial metrics');
  const baseExport = await readExport(base,base.locator('#openDataToolsBtn'));
  await go(desk,'tools');
  const newExport = await readExport(desk,desk.getByRole('button',{name:/^Manage data Import a backup/}));
  compareExact(newExport,baseExport,'Restored and exported data must match functional baseline byte-for-byte after serialization');

  for (const id of Object.keys(labels)) {
    await go(desk,id);
    await desk.getByRole('heading',{name:labels[id],level:1,exact:true}).waitFor();
    await desk.locator('section#'+id).waitFor();
  }
  await desk.goto(origin+'/#/cards');
  await desk.getByRole('heading',{name:'Cards',level:1,exact:true}).waitFor();
  await desk.getByRole('button',{name:'View CIB due in Cash Flow'}).click();
  await desk.getByRole('heading',{name:'Cash Flow',level:1,exact:true}).waitFor();
  await desk.getByRole('tab',{name:/Plan Setup/}).click();
  await desk.locator('.cashflow-setup-pane').waitFor();
  await go(desk,'history');
  await desk.getByRole('tab',{name:'Transactions'}).click();
  await desk.keyboard.press('/');
  assert.equal(await desk.evaluate(()=>document.activeElement?.getAttribute('type')),'search');
  await desk.getByRole('searchbox').fill('synthetic-unmatched-workspace-test');
  await desk.getByText('0 entries',{exact:true}).first().waitFor();

  await go(desk,'accounts');
  await desk.getByRole('button',{name:'Account setup',exact:true}).click();
  await desk.getByLabel('Primary bank account',{exact:true}).selectOption('cib');
  await desk.getByLabel('Secondary bank account',{exact:true}).selectOption('hsbc');
  await desk.getByLabel('Primary card',{exact:true}).selectOption('hsbc');
  await desk.getByRole('button',{name:'Save preferences'}).click();
  await desk.locator('#addEntry').click();
  await desk.waitForFunction(()=>document.activeElement?.getAttribute('name') === 'amount');
  assert.equal(await desk.locator('#entryForm [name=account]').inputValue(),'cib');
  await desk.getByRole('button',{name:'Close dialog',exact:true}).click();
  await go(desk,'cards');
  await desk.getByText(/Primary card/, {exact:false}).last().waitFor();
  await desk.reload();
  await desk.getByText(/Primary card/, {exact:false}).last().waitFor();
  await go(desk,'dashboard');
  compareExact(await snapshot(desk),baseMeasures,'UI settings must not change displayed totals or funding');
  await go(desk,'tools');
  compareExact(await readExport(desk,desk.getByRole('button',{name:/^Manage data Import a backup/})),baseExport,'Preferences do not enter financial backups');

  // Exercise actual writes on a separate blank context, never on the imported dataset.
  const {page: trial, context: trialContext}=await newTestPage('/');
  await trial.locator('#addEntry').click();
  await trial.locator('#entryForm [name=amount]').fill('12.34');
  await trial.locator('#entryForm [name=category]').fill('Workspace synthetic expense');
  await trial.getByRole('button',{name:'Save entry',exact:true}).click();
  await trial.locator('#entryForm').waitFor({state:'detached'});
  await go(trial,'cashflow');
  const ledger = trial.locator('#forecastEntriesPanel');
  await ledger.getByRole('button',{name:/^Edit Workspace synthetic expense on /}).click();
  await trial.locator('#entryForm [name=amount]').fill('23.45');
  await trial.getByRole('button',{name:'Update entry',exact:true}).click();
  await trial.locator('#entryForm').waitFor({state:'detached'});
  await go(trial,'tools');
  const updated = await readExport(trial,trial.getByRole('button',{name:/^Manage data Import a backup/}));
  assert.equal(updated.cashEntries.find(entry=>entry.category==='Workspace synthetic expense')?.amount,23.45);
  await go(trial,'storage');
  await trial.getByRole('button',{name:'Add asset',exact:true}).click();
  await trial.getByRole('dialog').waitFor();
  await trial.keyboard.press('Escape');
  await go(trial,'jobs');
  await trial.getByRole('button',{name:'New Project',exact:true}).click();
  await trial.getByRole('dialog').waitFor();
  await trial.keyboard.press('Escape');
  await go(trial,'rates');
  await trial.getByRole('button',{name:'Edit',exact:true}).first().click();
  await trial.getByRole('dialog').waitFor();
  await trial.keyboard.press('Escape');
  await trialContext.close();

  for(const width of [320,390,768]) {
    const {page,context}=await newTestPage('/',{viewport:{width,height:844},hasTouch:true,isMobile:true});
    for(const [id,label] of Object.entries(labels)) {
      await page.goto(origin+'/#/'+id);
      await page.getByRole('heading',{name:label,level:1,exact:true}).waitFor();
      await page.locator('section#'+id).waitFor();
      const widthCheck = await page.evaluate(() => ({screen:document.documentElement.clientWidth, body:document.documentElement.scrollWidth}));
      assert.ok(widthCheck.body <= widthCheck.screen + 1, 'Unexpected horizontal page overflow in '+id+' at '+width);
    }
    await page.getByRole('navigation',{name:'Mobile primary navigation'}).getByRole('button',{name:'Cards',exact:true}).click();
    await page.getByRole('heading',{name:'Cards',level:1,exact:true}).waitFor();
    await page.getByRole('button',{name:'More views',exact:true}).click();
    await page.getByRole('dialog').getByRole('button',{name:'Accounts',exact:true}).click();
    await page.getByRole('heading',{name:'Accounts',level:1,exact:true}).waitFor();
    await page.getByRole('navigation',{name:'Mobile primary navigation'}).getByRole('button',{name:'Add expense',exact:true}).click();
    await page.waitForFunction(()=>document.activeElement?.getAttribute('name') === 'amount');
    await context.close();
  }
  assert.deepEqual(pageErrors,[]);
  console.log('Workspace: displayed amounts, exact backup parity and reload passed; desktop navigation and workflows passed; all ten views and fast actions passed at 320/390/768 px.');
} finally {
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
