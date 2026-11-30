import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const path=process.env.BUDGET_DIST || new URL('../../dist',import.meta.url).pathname.replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH || '/tmp/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
const fixture={app:'budget-control',version:'2.3',data:{
 accountBalances:{cib:{name:'QA CIB',balance:15000,maturityDay:15},hsbc:{name:'QA HSBC',balance:10000,maturityDay:30}},
 cashEntries:[
  {id:'qa-pending',date:'2026-11-20',type:'expense',category:'QA partial loan',account:'cib',amount:100,actualAmount:60,actualDate:'2026-11-27',loanId:'qa-loan',tag:'Loan Repayment',draws:[{id:'qa-old-draw',date:'2026-11-27',amount:60,account:'cib'}]},
  {id:'qa-due',date:'2026-11-29',type:'expense',category:'QA unpaid utility',account:'cib',amount:12},
  {id:'qa-fees',date:'2026-11-10',type:'expense',category:'QA paid expense',account:'cib',amount:1000,actualAmount:1000,actualDate:'2026-11-10',draws:[{id:'qa-fee',date:'2026-11-10',amount:1000,account:'cib',paymentMethod:'instapay',instapayFeeAmount:5}]},
  {id:'qa-income',date:'2026-11-05',type:'income',category:'QA paid income',account:'cib',amount:5000,actualAmount:5000,actualDate:'2026-11-05'}
 ],
 entryActuals:{'qa-pending':60,'qa-fees':1000,'qa-income':5000},
 entryActualDates:{'qa-pending':'2026-11-27','qa-fees':'2026-11-10','qa-income':'2026-11-05'},
}};
async function setup(width=1440,dist=path,old=false){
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
   const backup=old?p.locator('#openDataToolsBtn'):button('Backup');
   await backup.evaluate(e=>e.scrollIntoView({block:'center'}));
   await backup.click();await dlg.waitFor();
 };
 const clickClose=async()=>{await button('Close',dlg).first().click();await dlg.waitFor({state:'hidden'});};
 const select=async (payload,alreadyOpen=false)=>{
   if(!alreadyOpen)await open();
   await dlg.locator('input[type=file]').first().setInputFiles({name:'qa.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(payload))});
 };
 const restore=async (payload)=>{await select(payload);if(!old)await button('Restore backup').click();await dlg.waitFor({state:'hidden'});};
 const snap=async()=>{await open();const download=p.waitForEvent('download');await button('Export Backup (JSON)').click();const data=JSON.parse(await readFile(await(await download).path(),'utf8')).data;await clickClose();return data;};
 const close=async()=>{assert.deepEqual(errors,[]);await context.close();};
 return {p,context,button,go,open,clickClose,select,restore,snap,close,dlg};
}

try{
const old=await setup(1440,process.env.BUDGET_ORIGINAL||'/tmp/budget-old/dist',true);
const daily=await setup(390);
for(const t of [old,daily])await t.restore(fixture);
const baseline=await daily.snap();
await old.go('cashflow');await daily.go('cashflow');
const {p}=daily;
await daily.p.getByRole('searchbox',{name:'Search ledger'}).fill('QA partial loan');
// Compare the original whole visible forecast, where this is the only remaining expense.
const oldPlan=(await old.p.locator('#cashflowSummary').innerText()).replace(/\s+/g,' ');
const dailyPlan=(await p.locator('.cal-ledger-totals').first().innerText()).replace(/\s+/g,' ');
assert.match(oldPlan,/Forecast Expenses -52 EGP/);
const beforeFix=process.env.AUDIT_BEFORE==='1';
assert.match(dailyPlan,beforeFix?/Direct spending 100 EGP/:/Direct spending 40 EGP/);
await daily.button('Add partial payment for QA partial loan').click();
await daily.p.getByRole('form',{name:'Payment for QA partial loan'}).getByText(/40 EGP remaining/).waitFor();
await daily.button('Cancel',daily.p.getByRole('form',{name:'Payment for QA partial loan'})).click();
await old.go('history');await daily.go('history');
await old.p.getByRole('tab',{name:'Monthly Summary'}).click();
const oldFees=(await old.p.locator('#historyLifetimeInstaPayFees').innerText()).trim();
const oldNet=(await old.p.locator('#historyLifetimeNet').innerText()).trim();
await daily.button('Spending & monthly review').click();
const review=p.getByRole('heading',{name:'Monthly review'}).locator('../../..');
const dailyMonth=(await review.innerText()).replace(/\s+/g,' ');
const dailyTotals=(await p.locator(beforeFix?'.cal-ledger-totals':'.daily-journal-summary').first().innerText()).replace(/\s+/g,' ');
assert.equal(oldFees,'5 EGP');assert.equal(oldNet,'+3,935 EGP');
assert.match(dailyTotals,beforeFix?/Net cash movement 3,940 EGP/:/Net cash movement 3,935\.00/);
assert.match(dailyMonth,beforeFix?/4,000 EGP/:/Net\s*3,935\.00/);
if(!beforeFix)assert.match(dailyMonth,/InstaPay fees 5\.00/);
await old.go('deficits');await daily.go('deficits');
const dailyOverdue=(await p.locator('#deficits').innerText()).replace(/\s+/g,' ');
if(beforeFix)assert.doesNotMatch(dailyOverdue,/Mark (?:paid|received)/i);
else assert.match(dailyOverdue,/Mark paid/i);
assert.deepEqual(await daily.snap(),baseline);
console.log(JSON.stringify({oldPlan,dailyPlan,oldFees,oldNet,dailyMonth,dailyTotals,backupUnchanged:true},null,2));
await old.close();await daily.close();
}finally{await browser.close();}
