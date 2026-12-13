import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const path=process.env.BUDGET_DIST || new URL('../../dist',import.meta.url).pathname.replace(/\/$/,'');
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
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
 const open=async()=>{const dismiss=p.getByRole('button',{name:'Dismiss notification'});for(const b of await dismiss.all())if(await b.isVisible())await b.click();const backup=button('Backup');await backup.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'})); await backup.click();await dlg.waitFor();};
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
const rows=[
 {id:'qa-a',date:'2026-11-11',category:'Case one',type:'expense',account:'CIB',amount:100},
 {id:'qa-b',date:'2026-11-12',category:'Case two',type:'expense',account:'cib',amount:200},
 {id:'qa-c',date:'2026-11-13',category:'Credit case one',type:'expense',account:'HSBC CREDIT',amount:400},
 {id:'qa-d',date:'2026-11-14',category:'Credit case two',type:'expense',account:'HSBC Credit',amount:500},
 {id:'qa-e',date:'2026-11-15',category:'Credit case three',type:'expense',account:'hsbc',amount:600,draws:[{date:'2026-11-15',account:'hsbc credit',amount:600}]},
 {id:'qa-f',date:'2026-11-16',category:'Different HSBC account',tag:'Spare',type:'expense',account:'hsbc usd account',amount:700},
 {id:'qa-g',date:'2026-11-17',category:'Groceries',tag:'Home',note:'First grocery test',type:'expense',account:'cib',amount:30},
 {id:'qa-h',date:'2026-11-18',category:'groceries',tag:'home',note:'Second grocery test',type:'expense',account:'CIB',amount:55},
 {id:'qa-i',date:'2026-11-19',category:'Transport',type:'expense',account:'hsbc',amount:25,draws:[{date:'2026-11-19',account:'hsbc',tag:'HOME',amount:25}]},
].map(r=>({...r,actualAmount:r.amount,actualDate:r.date}));
const fixture={app:'budget-control',version:'2.0',data:{cashEntries:rows,
 entryActuals:Object.fromEntries(rows.map(r=>[r.id,r.amount])),entryActualDates:Object.fromEntries(rows.map(r=>[r.id,r.date]))}};
const t=await setup(390);
try{
 await t.restore(fixture);
 const original=await t.snap();
 await t.go('history');
 await t.button('Filters').click();
 const account=t.p.getByLabel('Account',{exact:true});
 const values=await account.locator('option').evaluateAll(xs=>xs.map(x=>[x.value,x.textContent]));
 assert.deepEqual(values,[['','All'],['cib','CIB'],['hsbc','HSBC'],['hsbc credit','HSBC CREDIT'],['hsbc usd account','HSBC USD ACCOUNT']]);
 const category=t.p.getByLabel('Category',{exact:true}),tag=t.p.getByLabel('Tag',{exact:true});
 assert.equal(await category.locator('option[value=groceries]').count(),1);
 assert.equal(await tag.locator('option[value=home]').count(),1);
 await category.selectOption('groceries');
 assert.equal(await t.p.locator('.cal-ledger li').count(),2);
 await category.selectOption('');
 await tag.selectOption('home');
 assert.equal(await t.p.locator('.cal-ledger li').count(),3);
 assert.match(await t.p.locator('.cal-ledger').innerText(),/Transport/);
 await tag.selectOption('__untagged__');
 assert.doesNotMatch(await t.p.locator('.cal-ledger').innerText(),/Groceries|Transport/i);
 await tag.selectOption('');
 await account.selectOption('cib');
 const entries=t.p.locator('.cal-ledger');
 assert.match(await entries.innerText(),/Case one/);
 assert.match(await entries.innerText(),/Case two/);
 assert.doesNotMatch(await entries.innerText(),/Credit case/);
 await t.p.getByRole('button',{name:/Case two.*CIB/}).click();
 const inspector=t.p.locator('#ledger-inspector');
 assert.match(await inspector.innerText(),/Account\s+CIB/);
 await account.selectOption('hsbc credit');
 const credit=await entries.innerText();
 for(const word of ['one','two','three']) assert.match(credit,new RegExp('Credit case '+word));
 assert.doesNotMatch(credit,/Different HSBC account/);
 assert.match(credit,/HSBC CREDIT/);
 await t.p.getByRole('button',{name:/Credit case three/}).click();
 await inspector.getByText('Payment breakdown',{exact:true}).click();
 assert.match(await inspector.innerText(),/HSBC CREDIT/);
 assert.deepEqual(await t.snap(),original);
 console.log('Account, category and tag variants each share one option, match recorded payments, and leave saved transactions unchanged.');
}finally{await t.close();}

const h=await setup(390);
try{
 const expense={id:'payment-edit',date:'2026-11-01',category:'Repair payment test',type:'expense',account:'bank',amount:100,
   isClosed:true,actualAmount:100,actualDate:'2026-11-21',draws:[
     {id:'draw-1',date:'2026-11-11',account:'bank',amount:30,bankDebitRecorded:true},
     {id:'draw-2',account:'none',amount:70,bankDebitRecorded:false},
   ]};
 await h.restore({data:{cashEntries:[expense],entryActuals:{'payment-edit':100},
   entryActualDates:{'payment-edit':'2026-11-21'},accountBalances:{bank:{name:'Test bank',balance:500,maturityDay:15}}}});
 await h.go('history');
 await h.button('Filters').click();
 await h.p.getByLabel('Month',{exact:true}).selectOption('2026-11');
 await h.p.getByRole('button',{name:/Repair payment test/}).click();
 const inspector=h.p.locator('#ledger-inspector');
 await inspector.getByRole('checkbox',{name:'Admin actions'}).check();
 await inspector.getByText('Payment breakdown',{exact:true}).click();
 await inspector.getByRole('button',{name:/Edit payment 1/}).click();
 const edit=h.p.getByRole('dialog',{name:'Edit partial payment'});
 await edit.getByLabel('Payment amount (EGP)',{exact:true}).fill('20.15');
 await edit.getByLabel('Payment date',{exact:true}).fill('2026-11-22');
 await edit.getByRole('button',{name:'Save changes'}).click();
 await edit.waitFor({state:'hidden'});
 const saved=await h.snap();
 const row=saved.cashEntries.find(e=>e.id===expense.id);
 assert.equal(row.actualAmount,90.15);
 assert.equal(row.actualDate,'2026-11-22');
 assert.equal(row.isClosed,false);
 assert.deepEqual(row.draws.map(d=>d.amount),[20.15,70]);
 assert.equal(row.draws[1].date,'2026-11-21');
 assert.equal(saved.accountBalances.bank.balance,509.85);
 console.log('History payment can be corrected from the mobile inspector without editing the sibling payment.');
}finally{await h.close();}

try {
 for (const width of [390, 1440]) {
  const t=await setup(width);
  try {
   await t.restore({data:{cashEntries:[],accountBalances:{
    hsbc:{name:'Sample HSBC',balance:100,maturityDay:15},
    cib:{name:'Sample CIB',balance:200,maturityDay:15},
   }}});
   await t.go('accounts');
   const transfer=t.p.getByRole('button',{name:'Transfer',exact:true});
   const dialog=t.p.getByRole('dialog',{name:'Transfer Funds Between Accounts'});
   const from=dialog.getByLabel(/From Account/),to=dialog.getByLabel(/To Account/);
   const pair=async()=>[await from.inputValue(),await to.inputValue()];
   const save=async amount=>{
    await dialog.getByRole('spinbutton').fill(amount);
    await dialog.getByRole('button',{name:'Transfer Funds',exact:true}).click();
    await dialog.waitFor({state:'hidden'});
   };
   await t.p.getByRole('button',{name:/Sample CIB/}).click();
   await transfer.click();
   assert.deepEqual(await pair(),['cib','hsbc']);
   assert.equal(await from.locator('option[value=hsbc]').isEnabled(),true,'Destination must also be selectable as the source');
   await from.selectOption('hsbc');
   assert.deepEqual(await pair(),['hsbc','cib']);
   await save('12.34');
   const first=await t.snap();
   assert.equal(first.accountBalances.hsbc.balance,87.66);
   assert.equal(first.accountBalances.cib.balance,212.34);
   await transfer.click();
   assert.deepEqual(await pair(),['cib','hsbc']);
   await to.selectOption('cib');
   assert.deepEqual(await pair(),['hsbc','cib']);
   await to.selectOption('hsbc');
   assert.deepEqual(await pair(),['cib','hsbc']);
   await save('12.34');
   const last=await t.snap();
   assert.equal(last.accountBalances.hsbc.balance,100);
   assert.equal(last.accountBalances.cib.balance,200);
   const history=Object.values(last.accountBalances).flatMap(account=>account.transfers??[]);
   assert.deepEqual(history.map(({from,to,amount})=>[from,to,amount]).sort(),[
    ['cib','hsbc',12.34],['hsbc','cib',12.34],
   ]);
   await t.p.getByRole('button',{name:/^Sample HSBC/}).click();
   await transfer.click();
   assert.deepEqual(await pair(),['hsbc','cib'],'The selected bank is the initial source');
   await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
   await dialog.waitFor({state:'hidden'});
   console.log(`Transfer account pickers and both saved directions passed at ${width}px.`);
  } finally { await t.close(); }
 }
} finally { await browser.close(); }
