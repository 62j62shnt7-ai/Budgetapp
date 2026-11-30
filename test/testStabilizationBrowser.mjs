import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {build} from 'vite';

const compiled = await build({configFile:false, logLevel:'error', publicDir:false, define:{'process.env.NODE_ENV':'"production"'}, build:{
  write:false, lib:{entry:'test/stabilizationHarness.ts', formats:['es']},
}});
const code = compiled[0].output.find(output => output.type === 'chunk').code;
const types = { html:'text/html', js:'application/javascript', css:'text/css', svg:'image/svg+xml',
  webmanifest:'application/manifest+json' };
const server=createServer(async (req,res) => {
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(pathname==='/audit.html') return res.writeHead(200,{'content-type':'text/html'})
    .end('<!doctype html><script type="module" src="/audit.js"></script>');
  if(pathname==='/audit.js') return res.writeHead(200,{'content-type':'application/javascript'}).end(code);
  const p=pathname==='/'?'/index.html':pathname;
  if(!/^\/[a-zA-Z0-9_./-]+$/.test(p)||p.includes('..')) return res.writeHead(404).end();
  try {
    const bytes=await readFile('dist'+p);
    res.writeHead(200,{'content-type':types[p.split('.').pop()]??'application/octet-stream','cache-control':'no-store'}).end(bytes);
  } catch { res.writeHead(404).end(); }
});
await new Promise((resolve,reject)=>server.on('error',reject).listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try {
  browser=await chromium.launch({headless:true,...(process.env.BUDGET_CHROMIUM_PATH ? {executablePath:process.env.BUDGET_CHROMIUM_PATH} : {})});
  for(const testCase of ['atomic','recovery']) {
    const context=await browser.newContext();
    await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await context.newPage();
    page.on('pageerror', error => console.error(error.message));
    await page.goto(origin+'/audit.html');
    await page.waitForFunction(()=>Boolean(globalThis.budgetTest),{},{timeout:6000});
    const result=await page.evaluate(async testCase=>{
      const {useBudgetStore,STORAGE_KEYS:k,saveStorageAsync:save,flushStorageWrites:flush,
        exportAllFromStorage:exportRaw,retryFailedStorageWrites:retry}=globalThis.budgetTest;
      const entry={id:'synthetic-payment',date:'2026-11-29',type:'expense',amount:100,category:'Synthetic',account:'cib'};
      const bank={cib:{name:'CIB',balance:1000,maturityDay:15},hsbc:{name:'HSBC',balance:2000,maturityDay:30}};
      await save(k.entries,[entry]); await save(k.accounts,bank);
      if(testCase==='recovery'){
        await save(k.rates,{currencies:'invalid',gold:[]});
        await useBudgetStore.getState().initStorage();
        return {recovery:useBudgetStore.getState().storageRecoveryRequired, saved:(await exportRaw())[k.entries].length};
      }
      await useBudgetStore.getState().initStorage();
      const original=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(value,key){
        if(key===k.accounts)throw new DOMException('Synthetic quota failure','QuotaExceededError');
        return original.call(this,value,key);
      };
      let failed=false;
      try {
        useBudgetStore.getState().recordInstaPayDeduction({entryId:entry.id,principalAmount:100,accountKey:'cib',date:entry.date});
        try {await flush();} catch {failed=true;}
      } finally { IDBObjectStore.prototype.put=original; }
      const old=await exportRaw();
      await retry(); await flush();
      const next=await exportRaw();
      return {failed, oldBalance:old[k.accounts].cib.balance, oldDraws:old[k.entries][0].draws?.length??0,
        newBalance:next[k.accounts].cib.balance, newDraws:next[k.entries][0].draws?.length??0};
    },testCase);
    if(testCase==='atomic') assert.deepEqual(result,{failed:true,oldBalance:1000,oldDraws:0,newBalance:899.5,newDraws:1});
    else {
      assert.deepEqual(result,{recovery:true,saved:1});
      await page.goto(origin+'/');
      await page.getByRole('heading',{name:'Budget recovery needed'}).waitFor();
      const downloading=page.waitForEvent('download');
      await page.getByRole('button',{name:'Export recovery backup'}).click();
      const download=await downloading;
      const dumped=JSON.parse(await readFile(await download.path(),'utf8'));
      assert.equal(dumped.storageDump['budget-control-cash-entries'].length,1);
    }
    await context.close();
  }

  const offline=await browser.newContext({viewport:{width:390,height:844}});
  await offline.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const page=await offline.newPage();
  await page.goto(origin+'/');
  await page.locator('#workspace-heading').waitFor();
  await page.waitForFunction(()=>navigator.serviceWorker.controller);
  await offline.setOffline(true);
  assert.equal((await page.reload()).status(),200);
  await page.locator('#workspace-heading').waitFor();
  await offline.close();
  console.log('Chromium: payment rollback/retry, recovery export, and first-visit offline reload passed.');
} finally {
  await browser?.close();
  server.close();
}
