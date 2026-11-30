import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const path=process.env.BUDGET_DIST || new URL('../../dist',import.meta.url).pathname.replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH || '/tmp/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
const fixture={app:'budget-control',version:'2.3',data:{
 accountBalances:{cib:{name:'QA CIB',balance:245,maturityDay:15},hsbc:{name:'QA HSBC',balance:480,maturityDay:30}},
 storageAssets:[
 {id:'qa-fx',name:'QA USD reserve',category:'Currency',unit:'USD',currency:'EGP',quantity:20,rate:50,buyPrice:50,rateSource:'manual',locationType:'bank',location:'cib'},
 {id:'qa-gold',name:'QA Gold reserve',category:'Gold',unit:'g',currency:'EGP',quantity:2,rate:350,buyPrice:350,rateSource:'manual',locationType:'vault',location:'vault'}],
 cashEntries:[
 {id:'qa-late-receipt',date:'2026-11-29',type:'income',category:'QA Late receipt',account:'cib',amount:150},
 {id:'qa-overdue',date:'2026-11-29',type:'expense',category:'QA Overdue utility',account:'cib',amount:45},
 {id:'qa-rent',date:'2026-12-04',type:'expense',category:'QA Rent',account:'cib',amount:1600,priority:'low'},
 {id:'qa-income',date:'2026-12-12',type:'income',category:'QA planned income',account:'hsbc',amount:1800},
 {id:'bill',date:'2026-11-20',type:'expense',category:'QA Overdue bill',loanId:'strict-qa',tag:'Loan Repayment',account:'cib',amount:100,actualAmount:60,actualDate:'2026-11-27',draws:[{id:'prior',date:'2026-11-27',amount:60,account:'cib',note:'Original payment'}]}],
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


try{
 const t=await setup(390);const {p,button,go,restore,snap}=t;
 await restore(fixture);const base=await snap();
 await go('dashboard');
 const choices=p.getByRole('group',{name:'Options for this cash shortfall'});
 await choices.getByText(/Projected recovery Dec 12/).waitFor();
 await choices.getByText(/About .* USD at 50 EGP per USD/).waitFor();
 await choices.getByText(/About .* g at 350 EGP per g/).waitFor();
 await button(/^Review foreign currency/,choices).click();
 await p.locator('#asset-holding-details').getByRole('heading',{name:'QA USD reserve',exact:true}).waitFor();
 await go('dashboard');await button(/^Review gold reserve/,choices).click();
 await p.locator('#asset-holding-details').getByRole('heading',{name:'QA Gold reserve',exact:true}).waitFor();
 await go('dashboard');await button(/^Review timing: QA Rent/,choices).click();
 const editor=p.locator('#entryForm');await editor.waitFor();
 await button('Close dialog',editor).click();await editor.waitFor({state:'hidden'});
 assert.deepEqual(await snap(),base);
 await go('dashboard');
 const allocation=p.locator('details').filter({has:p.getByText('Asset allocation',{exact:true})});
 await allocation.getByText('Asset allocation',{exact:true}).click();
 await allocation.getByRole('button',{name:/Foreign currency.*1,000 EGP/}).waitFor();
 await allocation.getByRole('button',{name:/Gold and metals.*700 EGP/}).waitFor();
 const mix=p.locator('details').filter({has:p.getByText('Category expense breakdown',{exact:true})});
 await mix.getByText('Category expense breakdown',{exact:true}).click();
 await mix.getByRole('button',{name:/QA Rent.*1,600 EGP/}).click();
 await p.locator('#cashflow').waitFor();
 assert.equal(await p.locator('.cal-ledger li').count(),1);
 await go('storage');
 const reserve=p.locator('details').filter({has:p.getByText('Reserve summary by location',{exact:true})});
 await reserve.getByText('Reserve summary by location',{exact:true}).click();
 await reserve.getByRole('button',{name:/Bank holdings.*1,000 EGP/}).click();
 await p.locator('#storage .cal-inline-label select').evaluate(el=>{if(el.value!=='bank')throw new Error('Reserve drill-down did not filter');});
 await go('cashflow');
 await p.getByRole('group',{name:'Cash flow view'}).getByRole('button',{name:'Salary & installments'}).click();
 const due=p.getByLabel('Installment commitments');
 await due.getByText('800 EGP',{exact:true}).waitFor();
 await due.getByText('200 EGP',{exact:true}).waitFor();
 await go('dashboard');await button(/^Review shortfall and bridge/,choices).click();
 await p.locator('#deficits').waitFor();
 const row=p.locator('.cal-overdue-entry').filter({hasText:'QA Overdue utility'});
 const mark=button('Mark paid',row);
 const payment=p.getByRole('form',{name:'Payment for QA Overdue utility'});
 await mark.click();assert.equal(await payment.getByLabel('Payment amount (EGP)').inputValue(),'45');
 await button('Cancel',payment).click();assert.deepEqual(await snap(),base);
 await mark.click();
 await payment.getByLabel('Funding').selectOption('cib');
 await button('Save payment',payment).click();await payment.waitFor({state:'hidden'});
 await p.reload();
 const after=await snap();
 assert.equal(after.entryActuals['qa-overdue'],45);assert.equal(after.accountBalances.cib.balance,200);
 await button(/^Undo: Record payment: QA Overdue utility/).click();
 await p.getByText('Undo saved on this device.',{exact:true}).waitFor();await p.reload();
 assert.deepEqual(await snap(),base);
 const receiptRow=p.locator('.cal-overdue-entry').filter({hasText:'QA Late receipt'});
 const stageReceipt=async()=>{
  await button('Mark received',receiptRow).click();
  const form=p.locator('#entryForm');
  assert.equal(await form.getByLabel(/Actual amount/).inputValue(),'150');
  await button('Update entry',form).click();
  const deposit=p.getByRole('dialog',{name:'Deposit to QA CIB'});
  await deposit.getByText(/Confirm receipt and deposit together/).waitFor();
  return deposit;
 };
 let deposit=await stageReceipt();
 await button('Close',deposit).click();await deposit.waitFor({state:'hidden'});
 assert.deepEqual(await snap(),base);
 deposit=await stageReceipt();
 await button('Deposit to QA CIB & Save',deposit).click();await deposit.waitFor({state:'hidden'});await p.reload();
 const received=await snap();
 assert.equal(received.entryActuals['qa-late-receipt'],150);assert.equal(received.accountBalances.cib.balance,395);
 await button(/^Undo: Record payment: QA Late receipt/).click();
 await p.getByText('Undo saved on this device.',{exact:true}).waitFor();await p.reload();assert.deepEqual(await snap(),base);
 console.log('Today shortfall estimates and exact links did not write; installment outstanding and cadence; Mark paid and Mark received cancel without writes, save a single bank movement, and Undo restores full export.');
 await t.close();
}finally{await browser.close();}
