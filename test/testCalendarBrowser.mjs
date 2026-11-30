import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
const [base, fixture]=process.argv.slice(2);
assert.equal(Boolean(base),Boolean(fixture),'Optional parity check requires BASELINE_DIST and BACKUP_JSON together.');
const root=process.env.BUDGET_PREVIEW_ROOT??'dist';
const mime={html:'text/html',js:'application/javascript',css:'text/css',svg:'image/svg+xml',webmanifest:'application/manifest+json'};
const server=createServer(async(req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 const baseline=path.startsWith('/baseline/');
 const relative=(baseline?path.slice('/baseline'.length):path).slice(1)||'index.html';
 if(!/^[\w./-]+$/.test(relative)||relative.includes('..'))return res.writeHead(404).end();
 try{const bytes=await readFile(join(baseline?base:root,relative));res.writeHead(200,{'content-type':mime[relative.split('.').at(-1)]??'application/octet-stream'}).end(bytes);}
 catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,...(process.env.BUDGET_CHROMIUM_PATH?{executablePath:process.env.BUDGET_CHROMIUM_PATH}:{})});
const errors=[];
const make=async(path='',opts={})=>{
 const c=await browser.newContext({viewport:{width:1440,height:900},acceptDownloads:true,...opts});
 await c.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort());
 const p=await c.newPage();p.on('pageerror',e=>errors.push(e.name));p.setDefaultTimeout(6500);await p.goto(url+'/'+path);return {p,c};
};
const ids=['#totalNetWorth','#actualCashToday','#cibCreditDue','#hsbcCreditDue','#fLineStartCash','#fLineEndCash','#fLineLowestPoint','#fLineSafeToSpend','#fLineEntryCount'];
const amounts=async p=>{await p.locator(ids[0]).waitFor();return p.evaluate(ids=>ids.map(id=>document.querySelector(id)?.textContent.trim()),ids)};
const exact=(a,b,msg)=>assert.ok(JSON.stringify(a)===JSON.stringify(b),msg);
const openTools=(p,baseline)=>baseline?p.locator('#openDataToolsBtn').click():p.getByRole('button',{name:'Backup',exact:true}).click();
const restore=async(p,src,baseline=false)=>{
 await openTools(p,baseline);
 await p.locator('#dataToolsDialog input[type=file]').first().setInputFiles(src);
 await p.getByRole('button',{name:'Restore backup',exact:true}).click();
 await p.locator('#dataToolsDialog').waitFor({state:'hidden'});
};
const download=async(p,baseline=false)=>{
 await openTools(p,baseline);const d=p.waitForEvent('download');
 await p.getByRole('button',{name:'Export Backup (JSON)',exact:true}).click();
 const data=JSON.parse(await readFile(await (await d).path(),'utf8')).data;
 await p.keyboard.press('Escape');
 return data;
};
const go=async(p,id)=>{
 const links=p.locator('.cal-nav [data-view="'+id+'"]');
 if(!await links.count())await p.getByRole('button',{name:'More',exact:true}).click();
 await links.click();await p.locator('#'+id).waitFor();
};
const fixtureSynthetic={app:'budget-control',version:'2.0',data:{cashEntries:[],accountBalances:{cib:{name:'Sample Checking',balance:100.35,maturityDay:15},hsbc:{name:'Sample Savings',balance:200.10,maturityDay:30}}}};
const bytes=data=>({name:'synthetic-budget.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
try{
 if(base&&fixture){
 const {p:baseline}=await make('baseline/');
 const {p:desk}=await make();
 await restore(baseline,fixture,true);
 await restore(desk,fixture);
 const existing=await amounts(baseline);
 assert.equal(existing.filter(x=>x!==undefined).length,ids.length);
 const observed=await amounts(desk); assert.ok(observed.every((v,i)=>v===existing[i]),'Mismatched measures: '+ids.filter((x,i)=>observed[i]!==existing[i]).join(','));
 await desk.reload();exact(await amounts(desk),existing,'Reload preserves amount parity');
 exact(await download(desk),await download(baseline,true),'Entire private JSON roundtrip matches baseline');
 await desk.getByRole('img',{name:/Projected cash balance/}).waitFor();
 const funding=desk.getByRole('heading',{name:'Check card funding'}).locator('..').locator('..').locator('..');
 const card=await funding.getByRole('button',{name:/HSBC card/}).count();
 assert.equal(card,1);
 // Safe simulation is a read-only operation and does not mutate the exact exported data.
 await desk.locator('#forecastSimAmount').fill('500');
 await desk.getByRole('button',{name:'Run simulation',exact:true}).click();
 await desk.locator('#forecastSimVerdict').waitFor();
 exact(await download(desk),await download(baseline,true),'Simulation must not write to the budget');
 await go(desk,'history');await desk.getByRole('searchbox',{name:'Search ledger'}).fill('synthetic-audit-no-match');
 await desk.getByText('No matching entries.',{exact:true}).waitFor();
 await desk.getByRole('button',{name:'Filters',exact:true}).click();
 await desk.getByLabel('Type',{exact:true}).selectOption('expense');
 await go(desk,'cashflow');
 await desk.getByRole('group',{name:'Cash flow view'}).getByRole('button',{name:'Salary & installments'}).click();
 await desk.getByRole('heading',{name:'Salary schedule',exact:true}).waitFor();
 await desk.getByRole('heading',{name:'Installment plans',exact:true}).waitFor();

 // Test a partial card settlement against an isolated browser copy. No changes leave this context.
 await go(desk,'dashboard');
 const prePay=await download(desk);
 await desk.getByRole('button',{name:/HSBC card/}).first().click();
 await desk.getByRole('button',{name:'Open settlement',exact:true}).click();
 const statement=desk.locator('#entryForm');
 const actual=statement.locator('[name=actualAmount]');
 const priorActual=Number(await actual.inputValue());
 await actual.fill(String(Math.round((priorActual+34.56)*100)/100));
 await statement.getByRole('button',{name:'Update entry',exact:true}).click();
 await desk.getByRole('button',{name:/Deduct from HSBC.*Save/i}).click();
 const paid=await download(desk);
 assert.equal(Math.round((prePay.accountBalances.hsbc.balance-paid.accountBalances.hsbc.balance)*100),3456);
 const changed=Object.keys(paid.entryActuals).filter(id=>id.startsWith('credit-settlement-hsbc-')&&paid.entryActuals[id]!==prePay.entryActuals[id]);
 assert.equal(changed.length,1);
 assert.equal(Math.round((paid.entryActuals[changed[0]]-(prePay.entryActuals[changed[0]]??0))*100),3456);
 await desk.reload();const persisted=await download(desk);exact(persisted.accountBalances,paid.accountBalances,'Settlement debit survives reload');
 }

 // Verify high-risk Calendar parity with non-private data and no external requests.
 {
  const {p,c}=await make('',{viewport:{width:390,height:850},hasTouch:true,isMobile:true});
  const today=new Date().toISOString().slice(0,10);
  const tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10);
  const entry={id:'tranche-parity',date:today,type:'expense',category:'Synthetic tranche payment',account:'cib',amount:90,actualAmount:30,actualDate:today,draws:[{id:'t1',date:today,amount:10,account:'cib',tag:'First installment'},{id:'t2',date:today,amount:20,account:'cib',tag:'Second installment'}]};
  const fx={id:'fx-parity',date:today,type:'income',category:'Synthetic completed FX',account:'hsbc',amount:50,actualAmount:50,actualDate:today,conversionType:'fx-sale',originalAmount:1,fxRateAtEntry:50};
  const holding={id:'holding-parity',name:'Synthetic reserve',category:'currency',quantity:4,unit:'USD',currency:'USD',buyPrice:50,rate:50,rateSource:'manual',locationType:'cash',location:'cash',locationLabel:'Physical cash'};
  const upcoming={id:'date-parity',date:tomorrow,type:'income',category:'Synthetic payday',account:'cib',amount:300};
  await restore(p,bytes({app:'budget-control',version:'2.0',data:{...fixtureSynthetic.data,cashEntries:[entry,fx,upcoming],storageAssets:[holding],entryActuals:{[entry.id]:30,[fx.id]:50},entryActualDates:{[entry.id]:today,[fx.id]:today}}}));
  const before=await download(p);
  await go(p,'dashboard');
  await p.getByRole('slider',{name:'Explore chart dates'}).focus();
  await p.keyboard.press('ArrowRight');
  await p.locator('.cal-chart-detail').getByText(/Synthetic payday/).waitFor();
  await p.locator('#forecastSimAmount').fill('5.05');
  await p.getByRole('button',{name:'Run simulation',exact:true}).click();
  await p.locator('.cal-chart-scenario').waitFor();
  exact(await download(p),before,'Interactive chart and what-if must never write data');
  await go(p,'history');
  await p.getByRole('button',{name:'Spending & monthly review',exact:true}).click();
  await p.getByLabel('Spending group').selectOption('tag');
  await p.locator('.cal-analysis-row').getByText('First installment',{exact:true}).waitFor();
  await p.locator('.cal-analysis-row').getByText('Second installment',{exact:true}).waitFor();
  await p.getByRole('button',{name:'Transactions',exact:true}).click();
  await p.getByRole('button',{name:/Synthetic completed FX/}).click();
  await p.getByLabel('Admin actions').check();
  await p.getByText(/Completed exchange. To undo it/).waitFor();
  assert.equal(await p.getByRole('button',{name:'Clear actual',exact:true}).count(),0,'A completed FX sale must not clear like an ordinary planned entry');
  await p.getByRole('button',{name:/Synthetic tranche payment/}).click();
  await p.getByRole('button',{name:'Clear actual',exact:true}).click();
  const dialog=p.locator('dialog[open]');
  await dialog.getByText('Recorded Tranches (2)',{exact:true}).click();
  await dialog.getByRole('button',{name:'Apply Changes',exact:true}).click();
  const after=await download(p);
  exact(after.accountBalances,before.accountBalances,'Keeping actual tranches must not refund bank balances');
  const retained=after.cashEntries.find(e=>e.id===entry.id);
  assert.equal(retained.draws.length,2);assert.equal(retained.actualAmount,30);assert.equal(retained.keepOngoing,true);
  await p.reload();
  assert.equal((await download(p)).cashEntries.find(e=>e.id===entry.id).draws.length,2);
  await go(p,'cards');await p.getByRole('heading',{name:'Funding queue',exact:true}).waitFor();
  await go(p,'accounts');
  assert.equal(await p.getByRole('button',{name:'Save fee rule',exact:true}).count(),0);
  await p.getByRole('button',{name:'Unlock fee admin',exact:true}).click();
  await p.getByLabel('Rate (%)',{exact:true}).fill('0.25');
  await p.getByRole('button',{name:'Save fee rule',exact:true}).click();
  await p.getByText('Fee rule saved and locked.',{exact:true}).waitFor();
  assert.equal((await download(p)).instapayFeeConfig.rate,0.0025);
  await p.reload();await go(p,'accounts');
  assert.equal(await p.getByRole('button',{name:'Save fee rule',exact:true}).count(),0);
  assert.equal((await download(p)).instapayFeeConfig.rate,0.0025);
  await go(p,'storage');
  await p.getByRole('button',{name:/Synthetic reserve/}).click();
  await p.getByRole('button',{name:'Edit holding',exact:true}).click();
  await p.locator('select[name=location]').selectOption('vault:vault');
  await p.getByRole('button',{name:'Save holding',exact:true}).click();
  const savedHolding=(await download(p)).storageAssets.find(a=>a.id===holding.id);
  assert.equal(savedHolding.locationType,'vault');assert.equal(savedHolding.quantity,4);assert.equal(savedHolding.rate,50);
  await c.close();
 }

 for(const [w,light] of [[320,false],[390,true],[1440,false]]){
  const {p,c}=await make('',{viewport:{width:w,height:850},hasTouch:w<800,isMobile:w<800});
  if(light){await go(p,'tools');await p.getByLabel('Appearance',{exact:true}).selectOption('light');}
  const fit=async()=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'No document overflow at '+w);
  for(const tab of ['dashboard','cashflow','history','cards','accounts','storage','jobs','deficits','rates','tools']){
    await go(p,tab);await fit();
  }
  await restore(p,bytes(fixtureSynthetic));await go(p,'dashboard');
  await p.locator('.cal-header-actions').getByRole('button',{name:'Add expense',exact:true}).click();
  const entry=p.locator('.cal-inline-entry');
  await entry.waitFor();await entry.locator('[name=amount]').fill('12.34');
  assert.ok(await p.evaluate(()=>document.activeElement?.getAttribute('name')==='amount'));
  await entry.locator('[name=category]').fill('Synthetic ledger test');
  await entry.getByRole('button',{name:'Save entry',exact:true}).click();
  await entry.waitFor({state:'hidden'});
  await go(p,'cashflow');
  await p.locator('.cal-ledger').getByRole('button',{name:/Synthetic ledger test/}).click();
  await p.getByRole('button',{name:'Edit or record actual',exact:true}).click();
  await p.locator('#entryForm [name=amount]').fill('23.45');
  await p.getByRole('button',{name:'Update entry',exact:true}).click();
  await p.locator('#entryForm').waitFor({state:'hidden'});
  assert.equal((await download(p)).cashEntries.find(e=>e.category==='Synthetic ledger test')?.amount,23.45);
  await go(p,'accounts');
  await p.getByRole('button',{name:'Transfer',exact:true}).click();
  const transfer=p.getByRole('dialog',{name:/Transfer Funds Between Accounts/});
  await transfer.getByLabel(/Transfer Amount/).fill('1.23');
  await transfer.getByRole('button',{name:'Transfer Funds',exact:true}).click();
  await transfer.waitFor({state:'hidden'});
  const data=(await download(p)).accountBalances;
  assert.equal(data.cib.balance,99.12);assert.equal(data.hsbc.balance,201.33);
  await p.reload();await go(p,'accounts');
  await p.getByRole('button',{name:'Reverse',exact:true}).click();
  await p.getByRole('button',{name:'Record reversal',exact:true}).click();
  await p.getByText('Transfer reversal saved.',{exact:true}).waitFor();
  await p.reload();await go(p,'accounts');await p.getByText(/ · reversal/).waitFor();
  const restored=(await download(p)).accountBalances;
  assert.equal(restored.cib.balance,100.35);assert.equal(restored.hsbc.balance,200.1);
  await go(p,'jobs');await p.getByRole('button',{name:'New project',exact:true}).click();await p.locator('dialog[open]').waitFor();await p.keyboard.press('Escape');
  await go(p,'storage');await p.getByRole('button',{name:'Add asset',exact:true}).click();await p.locator('dialog[open]').waitFor();await p.keyboard.press('Escape');
  await go(p,'rates');await p.getByRole('button',{name:'Edit rates',exact:true}).first().click();await p.locator('dialog[open]').waitFor();await p.keyboard.press('Escape');
  await fit();await c.close();
 }
 assert.deepEqual(errors,[]);
 console.log(base?'Calendar: all nine measures and the full backup match baseline. Card settlement, simulation, search, and planning passed.':'Calendar: synthetic workflow checks passed.');
 console.log('Calendar: navigation, inline add/edit, transfer and reversal reload, and editor launch passed at desktop and 320/390px.');
}finally{await browser.close();server.close();}
