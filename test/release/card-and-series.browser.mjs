import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const published=process.env.BUDGET_REFERENCE==='published';
const original=process.env.BUDGET_REFERENCE==='original';
const path=process.env.BUDGET_DIST || new URL('../../dist',import.meta.url).pathname.replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH || '/tmp/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
const fixture={app:'budget-control',version:'2.3',data:{
 accountBalances:{cib:{name:'QA CIB',balance:1000,maturityDay:15},hsbc:{name:'QA HSBC',balance:2000,maturityDay:30}},
 creditDues:{cib:{'2026-12':240},hsbc:{'2026-12':310}},
 cashEntries:[
  {id:'qa-earlier',type:'expense',source:'recurring',isRecurring:true,seriesId:'qa-series',date:'2026-11-01',category:'QA subscription',account:'cib',amount:25},
  {id:'qa-target',type:'expense',source:'recurring',isRecurring:true,seriesId:'qa-series',date:'2026-12-05',category:'QA subscription',account:'cib',amount:25},
  {id:'qa-paid',type:'expense',source:'recurring',isRecurring:true,seriesId:'qa-series',date:'2026-12-19',category:'QA subscription',account:'cib',amount:40,
    actualAmount:40,actualDate:'2026-12-01',draws:[{id:'qa-preserve-draw',date:'2026-12-01',amount:40,account:'cib',note:'Preserve this payment'}]},
  {id:'qa-later',type:'expense',source:'recurring',isRecurring:true,seriesId:'qa-series',date:'2027-01-01',category:'QA subscription',account:'cib',amount:25},
 ],
 entryActuals:{'qa-paid':40},entryActualDates:{'qa-paid':'2026-12-01'},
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
   const backup=original?p.locator('#openDataToolsBtn'):button('Backup');
   await backup.evaluate(e=>e.scrollIntoView({block:'center'}));
   await backup.click();await dlg.waitFor();
 };
 const clickClose=async()=>{await button('Close',dlg).first().click();await dlg.waitFor({state:'hidden'});};
 const select=async (payload,alreadyOpen=false)=>{
   if(!alreadyOpen)await open();
   await dlg.locator('input[type=file]').first().setInputFiles({name:'qa.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(payload))});
 };
 const restore=async (payload)=>{await select(payload);if(!original)await button('Restore backup').click();await dlg.waitFor({state:'hidden'});};
 const snap=async()=>{await open();const download=p.waitForEvent('download');await button('Export Backup (JSON)').click();const data=JSON.parse(await readFile(await(await download).path(),'utf8')).data;await clickClose();return data;};
 const close=async()=>{assert.deepEqual(errors,[]);await context.close();};
 return {p,context,button,go,open,clickClose,select,restore,snap,close,dlg};
}


try {
 const {p,button,go,restore,snap,close}=await setup();
 await restore(fixture);
 const baseline=await snap();
 const form=p.locator('#entryForm');
 const entry=(d,id)=>d.cashEntries.find(e=>e.id===id);
 const openScheduled=async(label, action)=>{
  await go('cashflow');
  if(original) {
   const row=p.locator('tr[data-entry-id^="credit-settlement-"]').filter({hasText:label});
   await row.first().locator('td').first().click();
   await form.waitFor();
   return;
  }
  await p.getByRole('searchbox',{name:'Search ledger'}).fill('');
  const row=p.locator('.cal-ledger li').filter({hasText:label});
  await row.first().locator('button.cal-item').click();
  await button(action,p.locator('#ledger-inspector')).click();

  await form.waitFor();
 };
 for (const [card,amount] of [['CIB',240],['HSBC',310]]) {
  const id=`credit-settlement-${card.toLowerCase()}-2026-12`;
  const stage=async()=>{
   await openScheduled(`${card} Credit Due`,/Edit or record actual|Open settlement/);
   await form.getByLabel(/Actual amount/).fill(String(amount));
   await button('Update entry',form).click();
   if(!original) await p.getByText(/Confirm (?:both the )?payment and funding together/).waitFor();
   return p.getByRole('dialog',{name:/Deduct from QA/});
  };
  let dialog=await stage();
  if(original) await p.keyboard.press('Escape');
  else await button('Close',dialog).click();
  if(original) {
    const canceled=await snap();
    assert.equal(canceled.entryActuals[id],amount);
    assert.deepEqual(canceled.accountBalances,baseline.accountBalances);
    console.log(`${card}: original commits the actual before funding confirmation; Cancel leaves the card marked paid without debiting cash.`);
    await restore(fixture);
    continue;
  }
  await p.reload();
  assert.deepEqual(await snap(),baseline);
  dialog=await stage();
  const expected=`Deduct from QA ${card} & Save`;
  if (card==='CIB' && !published) {
   await p.evaluate(()=>{
    const transaction=IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction=function(...args){
      if(args[1]==='readwrite'){
        IDBDatabase.prototype.transaction=transaction;
        throw new DOMException('Synthetic disk write failure','QuotaExceededError');
      }
      return transaction.apply(this,args);
    };
   });
  }
  await dialog.getByLabel('Payment date').fill('2026-12-01');
  await button(expected,dialog).click();
  if(card==='CIB' && !published) await button('Retry saving',dialog).click();
  await dialog.waitFor({state:'hidden'}).catch(async e=>{console.log(await dialog.innerText());throw e;});
  await p.reload();
  const after=await snap();
  const key=card.toLowerCase();
  const other=key==='cib'?'hsbc':'cib';
  assert.equal(after.entryActuals[id],amount);
  assert.equal(after.entryActualDates[id],'2026-12-01');
  assert.equal(after.accountBalances[key].balance,baseline.accountBalances[key].balance-amount);
  assert.deepEqual(after.accountBalances[other],baseline.accountBalances[other]);
  assert.equal(after.creditSettlementOverrides[id].isClosed,true);
  assert.deepEqual(after.creditSettlementOverrides[id].draws.map(({amount,account})=>({amount,account})),[{amount,account:key}]);
  await button(/^Undo: Record payment/).click();
  await p.getByText('Undo saved on this device.',{exact:true}).waitFor();await p.reload();
  assert.deepEqual(await snap(),baseline);
  await button(/^Redo: Record payment/).click();
  await p.getByText('Redo saved on this device.',{exact:true}).waitFor();await p.reload();
  assert.deepEqual(await snap(),after);
  await button(/^Undo: Record payment/).click();
  await p.getByText('Undo saved on this device.',{exact:true}).waitFor();await p.reload();
  assert.deepEqual(await snap(),baseline);
  console.log(`${card} full settlement: cancel left whole export intact, exactly one debit and draw, reload and atomic Undo/Redo.`);
  if(!published){
   await go('cashflow');
   await button(`Add partial payment for QA ${card} Credit Due`).click();
   const partial=p.getByRole('form',{name:`Payment for QA ${card} Credit Due`});
   await partial.getByLabel('Payment amount (EGP)').fill('50');
   await partial.getByLabel('Funding').selectOption(key);
   await button('Save payment',partial).click();await partial.waitFor({state:'hidden'});
   await p.reload();
   const recorded=await snap();
   assert.equal(recorded.entryActuals[id],50);assert.equal(recorded.accountBalances[key].balance,baseline.accountBalances[key].balance-50);
   dialog=await stage();
   await button('Close',dialog).click();await dialog.waitFor({state:'hidden'});
   assert.deepEqual(await snap(),recorded);
   dialog=await stage();await button(expected,dialog).click();await dialog.waitFor({state:'hidden'});
   await p.reload();
   const complete=await snap();
   assert.equal(complete.accountBalances[key].balance,baseline.accountBalances[key].balance-amount);
   assert.deepEqual(complete.creditSettlementOverrides[id].draws.map(d=>d.amount),[50,amount-50]);
   await button(/^Undo: Record payment/).click();await p.getByText('Undo saved on this device.',{exact:true}).waitFor();
   await p.reload();assert.deepEqual(await snap(),recorded);
   await button(/^Undo: Record payment/).click();await p.getByText('Undo saved on this device.',{exact:true}).waitFor();
   await p.reload();assert.deepEqual(await snap(),baseline);
   console.log(`${card} partial to full confirmed exact total debits, posted tranches, cancel and two Undo steps.`);
  }
 }
 if(!original){
  await go('cashflow');
  await p.getByRole('searchbox',{name:'Search ledger'}).fill('QA subscription');
  const target=p.locator('.cal-ledger li').filter({has:p.locator('time[datetime="2026-12-05"]')});
  const recurring=async(future)=>{
   await target.locator('button.cal-item').click();
   await button('Edit or record actual',p.locator('#ledger-inspector')).click();
   await form.locator('input[name=amount]').fill('55');
   if(future) await form.getByLabel('All future occurrences').check();
   await button('Update entry',form).click();await form.waitFor({state:'hidden'});
   if (published) await p.waitForFunction(() => document.querySelector("#ledger-inspector")?.innerText.includes("55 EGP"));
   await p.reload();
   const result=await snap();
   assert.equal(entry(result,'qa-target').amount,55);
   assert.equal(entry(result,'qa-earlier').amount,25);
   assert.equal(entry(result,'qa-later').amount,future?55:25);
   assert.deepEqual(entry(result,'qa-paid'),entry(baseline,'qa-paid'));
   assert.deepEqual(result.entryActuals,baseline.entryActuals);
   assert.deepEqual(result.entryActualDates,baseline.entryActualDates);
   assert.deepEqual(result.accountBalances,baseline.accountBalances);
   await button(/^Undo: Update Expense: QA subscription/).click();
   await p.getByText('Undo saved on this device.',{exact:true}).waitFor();
   await p.reload();
   assert.deepEqual(await snap(),baseline);
   await p.getByRole('searchbox',{name:'Search ledger'}).fill('QA subscription');
  };
  await recurring(false);
  await recurring(true);
  console.log('Recurring single and future scope: exact eligible plan changes; earlier and paid occurrences, payment metadata, and bank balances preserved.');
 }
 await close();
}finally{await browser.close();}
