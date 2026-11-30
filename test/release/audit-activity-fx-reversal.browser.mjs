import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const path=process.env.BUDGET_DIST || new URL('../../dist',import.meta.url).pathname.replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH || '/tmp/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
const paymentDate='2026-11-24';
const fixture={app:'budget-control',version:'2.3',data:{
 accountBalances:{cib:{name:'QA CIB',balance:245,maturityDay:15}},
 cashEntries:[{id:'qa-forecast',type:'income',category:'QA foreign project',source:'project',jobId:'qa-project',account:'storage:existing-qa-fx-b',date:'2026-11-23',
  amount:3000,currency:'USD',originalAmount:60,fxRateAtEntry:50,actualAmount:1000,actualDate:paymentDate,
  keepOngoing:true,draws:[{id:'qa-pay',date:paymentDate,account:'storage:existing-qa-fx-b',amount:1000,note:'QA foreign receipt'}]}],
 entryActuals:{'qa-forecast':1000},entryActualDates:{'qa-forecast':paymentDate},
 partTimeJobs:[{id:'qa-project',title:'QA foreign project',currency:'USD',type:'lumpsum',lumpSumAmount:60,rateType:'fixed',rateAmount:60,status:'partial',
  forecastEntryId:'qa-forecast',forecastAmount:40,forecastDueDate:'2026-11-23',forecastDestination:'storage:existing-qa-fx-b',
  daysWorked:[],expenses:[],payments:[{id:'qa-pay',entryId:'qa-forecast',date:paymentDate,amount:20,currency:'USD',egpAmount:1000,paymentNote:'QA foreign receipt',
  settlementAccount:'storage:existing-qa-fx-b',account:'storage:existing-qa-fx-b'}]}],
 storageAssets:[
 {id:'qa-fx-a',name:'QA USD reserve A',category:'Currency',currency:'USD',unit:'USD',quantity:100,rate:50,buyPrice:50,rateSource:'manual',locationType:'bank',location:'cib'},
 {id:'qa-fx-b',name:'QA USD reserve B',category:'Currency',currency:'USD',unit:'USD',quantity:70,rate:50,buyPrice:50,rateSource:'manual',locationType:'vault',location:'vault'}
 ]
}};
async function setup(width=1440,dist=path){
 const origin='http://127.0.0.1:12777';
 const context=await browser.newContext({viewport:{width,height:width<851?780:900},isMobile:width<851,hasTouch:width<851,acceptDownloads:true,serviceWorkers:'block',timezoneId:'Africa/Cairo'});
 await context.route('**/*',async r=>{
   const url=new URL(r.request().url());
   if(url.origin!==origin) return r.abort();
   const pathname=url.pathname==='/'?'/index.html':url.pathname;
   try { await r.fulfill({status:200,body:await readFile(dist+pathname),contentType:{html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml',webmanifest:'application/manifest+json'}[pathname.split('.').at(-1)]||'application/octet-stream'}); }
   catch { await r.fulfill({status:404,body:'Not found'}); }
 });
 await context.addInitScript(()=>{const D=Date;const now=D.parse('2026-12-02T10:00:00Z');window.Date=class extends D {constructor(...a){super(...(a.length?a:[now]));}static now(){return now;}};});
 const p=await context.newPage(),errors=[]; p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(3500);
 const button=(name,scope=p)=>scope.getByRole('button',{name,exact:typeof name==='string'});
 const go=async tab=>{await p.goto(origin+'/#/'+tab);await p.locator('#'+tab).waitFor();};
 await go('dashboard');
 const dlg=p.locator('#dataToolsDialog');
 const open=async()=>{
   const dismiss=p.getByRole('button',{name:'Dismiss notification',exact:true});
   for(const toast of await dismiss.all())if(await toast.isVisible())await toast.click();
   const backup=button('Backup');
   await backup.evaluate(e=>e.scrollIntoView({block:'center'}));
   await backup.click();await dlg.waitFor();
 };
 const clickClose=async()=>{await button('Close',dlg).first().click();await dlg.waitFor({state:'hidden'});};
 const select=async (payload,alreadyOpen=false)=>{
   if(!alreadyOpen)await open();
   await dlg.locator('input[type=file]').first().setInputFiles({name:'qa.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(payload))});
 };
 const restore=async (payload)=>{await select(payload);await button('Restore backup').click();await dlg.waitFor({state:'hidden'});};
 const snap=async()=>{await open();const download=p.waitForEvent('download');await button('Export Backup (JSON)').click();const data=JSON.parse(await readFile(await(await download).path(),'utf8')).data;await clickClose();return data;};
 const close=async()=>{assert.deepEqual(errors,[]);await context.close();};
 return {p,context,button,go,open,clickClose,select,restore,snap,close,dlg};
}


try {
 const t=await setup();const {p,button,go}=t;await t.restore(fixture);
 const base=await t.snap();
 await go('history');
 await button(/^QA foreign project/).click();
 await p.getByLabel('Admin actions').check();
 await button('Clear actual').click();
 const d=p.getByRole('dialog',{name:'Clear recorded actual'});
 const beforeFix=process.env.AUDIT_BEFORE==='1';
 await d.getByText('Storage Holding: QA USD reserve '+(beforeFix?'A':'B'),{exact:true}).waitFor();
 await button('Apply Changes',d).click();
 await d.waitFor({state:'hidden'});
 const changed=await t.snap();
 const holdings=state=>Object.fromEntries(state.storageAssets.map(a=>[a.id,a.quantity]));
 assert.deepEqual(holdings(base),{'qa-fx-a':100,'qa-fx-b':70});
 assert.deepEqual(holdings(changed),beforeFix?{'qa-fx-a':80,'qa-fx-b':70}:{'qa-fx-a':100,'qa-fx-b':50});
 if(!beforeFix){
  await button(/^Undo: Clear/).click();
  await p.getByText('Undo saved on this device.',{exact:true}).waitFor();
  await p.reload();
  assert.deepEqual(await t.snap(),base);
  const open=async()=>{await go('history');await button(/^QA foreign project/).click();await p.getByLabel('Admin actions').check();};
  await open();
  await button('Delete entry').click();
  const deleteModal=p.getByRole('dialog',{name:'Delete budget entry'});
  await deleteModal.getByText('Storage Holding: QA USD reserve B',{exact:true}).waitFor();
  await button(/Confirm & Delete/,deleteModal).click();await deleteModal.waitFor({state:'hidden'});
  assert.deepEqual(holdings(await t.snap()),{'qa-fx-a':100,'qa-fx-b':50});
  await button(/^Undo: Delete/).click();
  await p.getByText('Undo saved on this device.',{exact:true}).waitFor();await p.reload();assert.deepEqual(await t.snap(),base);
  await open();
  await button('Edit posted entry').click();
  const form=p.locator('#entryForm');
  await form.getByTitle(/Delete this draw/).click();
  const tranche=p.getByRole('dialog',{name:'Delete Tranche Draw'});
  await tranche.getByText('Storage Asset: QA USD reserve B',{exact:true}).waitFor();
  await button(/Confirm & Delete/,tranche).click();await tranche.waitFor({state:'hidden'});
  await button('Close dialog',form).click();await form.waitFor({state:'hidden'});
  assert.deepEqual(holdings(await t.snap()),{'qa-fx-a':100,'qa-fx-b':50});
  await button(/^Undo: Delete Payment Tranche/).click();
  await p.getByText('Undo saved on this device.',{exact:true}).waitFor();await p.reload();assert.deepEqual(await t.snap(),base);
  const invalid=structuredClone(fixture);
  const record=invalid.data.cashEntries[0];
  const job=invalid.data.partTimeJobs[0];
  record.account=record.draws[0].account='storage:existing-not-available';
  job.payments[0].account=job.payments[0].settlementAccount=record.account;
  await t.restore(invalid);
  const before=await t.snap();
  await go('history');await button(/^QA foreign project/).click();
  await p.getByLabel('Admin actions').check();await button('Clear actual').click();
  const unavailable=p.getByRole('dialog',{name:'Clear recorded actual'});
  await unavailable.getByText(/original destination cannot be verified/).waitFor();
  await button('Apply Changes',unavailable).click();await unavailable.waitFor({state:'hidden'});
  assert.deepEqual(await t.snap(),before);
 }
 console.log(beforeFix?'Reproduced wrong USD reserve A debit':'Activity Clear, Delete entry and Delete tranche reversed the exact USD reserve B; missing ID made no writes, and Undo after reload restored the full export');
 await t.close();
}finally{await browser.close();}
