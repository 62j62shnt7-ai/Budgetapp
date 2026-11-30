import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const path=process.env.BUDGET_DIST || new URL('../../dist',import.meta.url).pathname.replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH || '/tmp/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
const fixture={app:'budget-control',version:'2.3',data:{
 accountBalances:{cib:{name:'QA CIB',balance:245,maturityDay:15},hsbc:{name:'QA HSBC',balance:480,maturityDay:30}},
 cashEntries:[{id:'bill',date:'2026-11-20',type:'expense',category:'QA Overdue bill',loanId:'strict-qa',tag:'Loan Repayment',account:'cib',amount:100,actualAmount:60,actualDate:'2026-11-27',draws:[{id:'prior',date:'2026-11-27',amount:60,account:'cib',note:'Original payment'}]}],
 entryActuals:{bill:60,'installment-split-2027-02':200},
 entryActualDates:{bill:'2026-11-27','installment-split-2027-02':'2026-12-01'},
 installments:[{id:'split',name:'QA Gym Plan',tag:'Installment',account:'hsbc',amount:200,frequency:1,day:15,startMonth:'2026-12',totalMonths:5,remainingMonths:5}],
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
 const t=await setup(390);const {p,button,go,restore,snap}=t;
 await restore(fixture);
 const base=await snap();
 await go('cashflow');
 const add=button('Add partial payment for QA Overdue bill');
 const form=p.getByRole('form',{name:'Payment for QA Overdue bill'});
 await add.click();
 await form.getByLabel('Payment amount (EGP)').fill('10');
 await button('Cancel',form).click();
 await p.reload();assert.deepEqual(await snap(),base);
 await add.click();
 await form.getByLabel('Payment amount (EGP)').fill('10');
 await form.getByLabel('Payment date').fill('2026-12-01');
 await form.getByLabel('Funding').selectOption('cib');
 await form.getByLabel('Include InstaPay fee').check();
 await button('Save payment',form).click();
 await form.waitFor({state:'hidden'});await p.reload();
 let next=await snap();
 const entry=next.cashEntries.find(e=>e.id==='bill');
 assert.equal(next.entryActuals.bill,70);
 assert.equal(next.entryActualDates.bill,'2026-12-01');
 assert.equal(entry.draws.length,2);
 assert.equal(entry.draws[0].note,'Original payment');
 assert.deepEqual([entry.draws[1].amount,entry.draws[1].account,entry.draws[1].instapayFeeAmount],[10,'cib',.5]);
 assert.equal(next.accountBalances.cib.balance,234.5);assert.deepEqual(next.accountBalances.hsbc,base.accountBalances.hsbc);
 await button(/^Undo: Record payment: QA Overdue bill/).click();
 await p.getByText('Undo saved on this device.',{exact:true}).waitFor();await p.reload();assert.deepEqual(await snap(),base);
 await button(/^Redo: Record payment: QA Overdue bill/).click();
 await p.getByText('Redo saved on this device.',{exact:true}).waitFor();await p.reload();assert.deepEqual(await snap(),next);
 console.log('390px inline partial: cancel made no writes; EGP 10 principal plus fee, original draw retained, date, immediate reload and Undo/Redo exact.');
 const edit=async()=>{
  await go('cashflow');
  await p.getByRole('group',{name:'Cash flow view'}).getByRole('button',{name:'Salary & installments'}).click();
  await button(/^QA Gym Plan/).click();
  return p.locator('#installmentForm');
 };
 let modal=await edit();
 await modal.getByLabel('Number of payments').fill('2');
 await button('Save changes',modal).click();
 await modal.getByRole('alert').getByText(/change an installment with recorded activity/).waitFor();
 await button('Close',modal).click();
 await p.reload();assert.deepEqual(await snap(),next);
 modal=await edit();
 await modal.getByLabel('Number of payments').fill('3');
 await button('Save changes',modal).click();
 await modal.waitFor({state:'hidden'});await p.reload();
 const shortened=await snap();
 assert.equal(shortened.installments[0].totalMonths,3);
 assert.deepEqual(shortened.entryActuals,next.entryActuals);assert.deepEqual(shortened.entryActualDates,next.entryActualDates);
 assert.deepEqual(shortened.accountBalances,next.accountBalances);
 await button(/^Undo: Update Installment/).click();
 await p.getByText('Undo saved on this device.',{exact:true}).waitFor();await p.reload();assert.deepEqual(await snap(),next);
 console.log('Installment: rejected shortening that cuts a later posted month; safe shortening preserved actuals, dates, balances and Undo.');
 await t.close();
}finally{await browser.close();}
