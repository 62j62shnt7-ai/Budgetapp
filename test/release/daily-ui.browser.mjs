import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const path=process.env.BUDGET_DIST || new URL('../../dist',import.meta.url).pathname.replace(/\/$/,'');
const baselineDist=process.env.BUDGET_BASELINE || new URL('../../../budget-daily-working/dist',import.meta.url).pathname.replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH || '/tmp/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
const fixture={app:'budget-control',version:'2.0',data:{
 accountBalances:{cib:{name:'QA CIB',balance:245,maturityDay:15},hsbc:{name:'QA HSBC',balance:480,maturityDay:30}},
 cashEntries:[
 {id:'home',date:'2026-11-04',type:'expense',category:'Home',account:'none',amount:400,actualAmount:200,actualDate:'2026-11-04'},
 {id:'utility',date:'2026-11-13',type:'expense',category:'QA utilities',account:'none',tag:'originaltag, secondtag',subcategory:'originaltag',amount:80,actualAmount:80,actualDate:'2026-11-13',draws:[{id:'tranche',date:'2026-11-13',amount:60,account:'cib',tag:'drawtag',note:'QA tranche note',instapayFeeAmount:1},{id:'tranche2',date:'2026-11-13',amount:20,account:'none',note:'QA second draw'}]},
 {id:'overdue',date:'2026-11-20',type:'expense',category:'QA overdue strict',loanId:'strict-qa',tag:'Loan Repayment',account:'cib',amount:100,actualAmount:60,actualDate:'2026-11-27',draws:[{id:'origdraw',date:'2026-11-27',amount:60,account:'cib',note:'Original payment'}]},
 {id:'bill',date:'2026-11-21',type:'expense',category:'QA overdue bill',account:'cib',amount:45},
 {id:'card-swipe',date:'2026-11-22',type:'expense',category:'QA card grocery',account:'cib-credit',amount:275,actualAmount:275,actualDate:'2026-11-22'},
 {id:'rent',date:'2026-12-04',type:'expense',category:'QA Rent',account:'cib',amount:1600.25,priority:'low'},
 {id:'income',date:'2026-12-12',type:'income',category:'QA Salary',account:'hsbc',amount:1800},
 {id:'jan-out',date:'2027-01-05',type:'expense',category:'QA January spending',account:'cib',amount:2000},
 {id:'jan-in',date:'2027-01-15',type:'income',category:'QA January income',account:'hsbc',amount:2000}
 ],
 entryActuals:{home:200,utility:80,overdue:60,'card-swipe':275},
 entryActualDates:{home:'2026-11-04',utility:'2026-11-13',overdue:'2026-11-27','card-swipe':'2026-11-22'},
 storageAssets:[
 {id:'qaasset',name:'QA USD',category:'currency',quantity:100,unit:'USD',currency:'USD',buyPrice:50,rate:50,rateSource:'manual',locationType:'bank',location:'cib'},
 {id:'qagold',name:'QA Gold',category:'gold',quantity:2,unit:'g',buyPrice:350,rate:350,rateSource:'manual',locationType:'vault'}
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
 const open=async()=>{const backup=button('Backup');await backup.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'})); await backup.click();await dlg.waitFor();};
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
 // A first crossing differs from both the deepest point and a positive month end.
 for(const width of [390,1440]){
  const t=await setup(width);const {p,button,go,restore}=t;
  await restore({app:'budget-control',version:'2.0',data:{
   accountBalances:{cib:{name:'QA CIB',balance:1000}},
   cashEntries:[
    {id:'first',date:'2026-12-05',type:'expense',category:'QA First crossing',account:'cib',amount:1200},
    {id:'partial-recovery',date:'2026-12-06',type:'income',category:'QA Partial recovery',account:'cib',amount:100},
    {id:'deep',date:'2026-12-08',type:'expense',category:'QA Deepest crossing',account:'cib',amount:1900},
    {id:'recovery',date:'2026-12-20',type:'income',category:'QA Recovery',account:'cib',amount:3000},
    {id:'normal',date:'2026-12-21',type:'expense',category:'QA Normal expense',account:'cib',amount:100}
   ],salaryPattern:[],installments:[],creditDues:{},creditSettlementOverrides:{}
  }});
  await go('dashboard');
  assert.match(await p.locator('#fLineSafeToSpend').textContent(),/-2,000/);
  assert.match(await p.locator('.daily-balance-note').textContent(),/Shortfall starts Dec 5.*-200 EGP.*Lowest projected balance on Dec 8/);
  const marker=p.locator('[data-first-shortfall-date]');
  assert.equal(await marker.getAttribute('data-first-shortfall-date'),'2026-12-05');
  assert.equal(await marker.getAttribute('data-first-shortfall-balance'),'-200');
  assert.ok(await marker.locator('circle').first().isVisible());
  assert.match(await p.locator('.daily-first-shortfall').textContent(),/Dec 5.*-200 EGP/);
  await button('Monthly',p.getByRole('group',{name:'Forecast view'})).click();
  assert.equal(await marker.getAttribute('data-first-shortfall-date'),'2026-12-05');
  assert.equal(await marker.getAttribute('data-first-shortfall-balance'),'-200');
  await p.getByRole('slider',{name:'Explore months'}).press('Home');
  assert.match(await p.locator('.daily-forecast-readout').textContent(),/First shortfall from hereDec 5.*Lowest balance onDec 8/);
  assert.ok(await button('Open plan',p.locator('.daily-cash')).isVisible());
  assert.ok(await button('See accounts',p.locator('.daily-cash')).isVisible());
  assert.equal(await button('Open plan').count(),1);
  const checkRisk=async scope=>{
    const row=name=>scope.locator('li').filter({has:p.getByRole('button',{name:new RegExp('^QA '+name)})});
    for(const name of ['First crossing','Partial recovery','Deepest crossing']){
      assert.equal(await row(name).getAttribute('data-forecast-risk'),'shortfall');
      assert.match(await row(name).textContent(),/Shortfall/);
    }
    assert.equal(await row('Recovery').getAttribute('data-forecast-risk'),'recovery');
    assert.match(await row('Recovery').textContent(),/Recovery/);
    assert.equal(await row('Normal expense').getAttribute('data-forecast-risk'),null);
    const background=name=>row(name).locator('.cal-item').evaluate(e=>getComputedStyle(e).backgroundColor);
    assert.notEqual(await background('First crossing'),await background('Recovery'));
    assert.notEqual(await background('Normal expense'),await background('Recovery'));
  };
  await checkRisk(p.locator('#dashboard .cal-timeline'));
  await button('Open plan',p.locator('.daily-cash')).click();await p.locator('#cashflow').waitFor();
  const ledger=p.locator('#cashflow .cal-ledger');await checkRisk(ledger);
  await p.getByRole('searchbox',{name:'Search ledger'}).fill('QA Recovery');
  assert.equal(await ledger.locator('li[data-forecast-risk=recovery]').count(),1,'Recovery remains green under filters');
  await p.getByRole('searchbox',{name:'Search ledger'}).clear();
  await go('deficits');
  assert.equal(await p.locator('.cal-inspector .cal-item[data-forecast-risk=shortfall]').count(),3);
  assert.equal(await p.locator('.cal-inspector .cal-item[data-forecast-risk=recovery]').count(),1);
  await t.close();
 }
 console.log('First crossing and deepest negative remain distinct; red dot, shortfall/recovery highlighting and Open plan verified in entry/monthly views, mobile/desktop.');
 const metrics=['#fLineSafeToSpend','#actualCashToday','#totalNetWorth','#fLineLowestPoint','#fLineEndCash','#fLineStartCash','#fLineEntryCount','#cibCreditDue','#hsbcCreditDue'];
 const headline=async p=>{const out=[];for(const m of metrics)out.push((await p.locator(m).textContent()).replace(/\s*EGP\s*$/,'').trim());return out;};
 const before=await setup(1440,baselineDist);
 await before.restore(fixture);
 const head=await headline(before.p);const exp=await before.snap();await before.close();
 for(const width of [320,390,768,1440]){
   const t=await setup(width),{p,button,go}=t;
   await p.getByRole('heading',{name:'Today',exact:true}).waitFor();
   assert.equal(await p.locator('html').getAttribute('data-theme'),'light');
   await t.restore(fixture);
   await p.getByRole('heading',{name:'Coming due',exact:true}).waitFor();
   await p.locator('.daily-recent').getByRole('button',{name:/QA utilities/}).waitFor();
   const metricsNow=await headline(p);
   // The signed shortfall is the actual lowest cash value (not the old zero-clamped room).
   const signedLow=Number(metricsNow[3].replaceAll(',',''));
   assert.equal(Number(metricsNow[0].replaceAll(',','')),signedLow<0?signedLow:Math.round(signedLow));
   if(signedLow<0){
     assert.ok(await p.locator('.daily-balance-shortfall').count());
     assert.match(await p.locator('.daily-balance-note').textContent(),/Shortfall starts/);
   }
   // Signed room intentionally differs from the baseline.
   metricsNow[0]=head[0];
   // Older summary rounded these three amounts to whole pounds; the new cards retain cents.
   const comparableHead=[...head];
   for(const i of [3,4,5]){
     const format=v=>new Intl.NumberFormat('en-US').format(Math.round(Number(v.replaceAll(',',''))));
     metricsNow[i]=format(metricsNow[i]);comparableHead[i]=format(head[i]);
   }
   assert.deepEqual(metricsNow,comparableHead);
   const chart=p.getByRole('img',{name:'Projected cash balance'});
   await p.waitForFunction(()=>{const s=document.querySelector('.daily-forecast-widget svg');return Math.abs(s.viewBox.baseVal.width-s.getBoundingClientRect().width)<2;});
   const summary=p.locator('.daily-forecast-kpis .cal-fact');
   assert.equal(await summary.count(),5);
   assert.deepEqual(await summary.locator(':scope>span').allTextContents(),['Starting cash','Ending cash','Lowest balance','Room to spend','Upcoming entries']);
   const range=p.getByRole('slider',{name:'Explore entries'});
   await range.focus();await range.press('End');
   assert.notEqual(await range.inputValue(),'0');
   const readout=p.locator('.daily-forecast-readout');
   await readout.getByText('Projected balance',{exact:true}).waitFor();
   await readout.getByText('Opening balance',{exact:true}).waitFor();
   await readout.getByText('Room to spend from here',{exact:true}).waitFor();
   await readout.getByText('Net from start',{exact:true}).waitFor();
   const metrics=await readout.locator('dl>div').evaluateAll(rows=>Object.fromEntries(rows.map(r=>[r.querySelector('dt').textContent,r.querySelector('dd').textContent])));
   const num=s=>Number(s.split(' EGP')[0].replaceAll(',',''));
   assert.equal(Math.round((num(metrics['Opening balance'])+num(metrics.Income??metrics.Expense))*100)/100,Number(await readout.getAttribute('data-selected-balance')));
   assert.ok(/\([-+]?\d+(?:\.\d+)?%\)/.test(metrics['Net from start']));
   const overlay=chart.locator('[data-forecast-scrub]');
   const nearStart={position:{x:2,y:45}};
   if(width<=820)await overlay.tap(nearStart);else await overlay.click(nearStart);
   assert.equal(await range.inputValue(),'0');
   await readout.getByText('Room to spend today',{exact:true}).waitFor();
   if(width===390){
     const cdp=await t.context.newCDPSession(p);
     const box=await overlay.boundingBox();
     const touch=(type,x)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y:box.y+45}]});
     await touch('touchStart',box.x+2);
     for(const r of [.35,.6,.85])await touch('touchMove',box.x+box.width*r);
     await touch('touchEnd',box.x+box.width*.85);
     assert.notEqual(await range.inputValue(),'0','horizontal touch drag inspects and pins a later entry');
     await cdp.detach();
     await range.press('Home');
   }
   const parseMoney=s=>Number(s.replace(/[^0-9.-]/g,''));
   const closing=parseMoney(await p.locator('#fLineEndCash').textContent());
   const view=p.getByRole('group',{name:'Forecast view'});
   assert.equal(await p.getByLabel('Horizon').locator('option').count(),36);
   await button('Monthly',view).click();
   const monthly=p.getByRole('slider',{name:'Explore months'});
   if(width===390){
    await monthly.press('Home');await monthly.press('ArrowRight');
    assert.ok(Number(await readout.getAttribute('data-selected-balance'))>0);
    assert.ok(parseMoney(await readout.locator('dl>div').filter({hasText:'Room to spend at month end'}).locator('dd').textContent())<0,'later intramonth deficit is shown as a signed shortfall despite positive month-end balances');
    await readout.getByText('First shortfall from here',{exact:true}).waitFor();
   }
   await monthly.press('End');
   await readout.getByText('Closing balance',{exact:true}).waitFor();
   await readout.getByText(/^Income \(\d+\)$/).waitFor();
   await readout.getByText(/^Expenses \(\d+\)$/).waitFor();
   await readout.getByText('Net this month',{exact:true}).waitFor();
   await readout.getByText('Room to spend at month end',{exact:true}).waitFor();
   assert.equal(Number(await readout.getAttribute('data-selected-balance')),closing,'month end matches forecast KPI');
   await button('Entry points',view).click();
   if(width===390){
    await p.getByText('Test a purchase',{exact:true}).click();
    await p.locator('#forecastSimAmount').fill('50');
    await p.locator('.daily-forecast-simulation input[type=date]').fill('2026-12-08');
    await button('Run simulation').click();
    await p.getByText(/Lowest balance .* on/).waitFor();
    await range.press('Home');
    for(let i=0;i<Number(await range.getAttribute('max'));i++){
      await range.press('ArrowRight');
      if(await readout.getByText('Test purchase',{exact:true}).count())break;
    }
    await readout.getByText('Test purchase',{exact:true}).waitFor();
    await readout.getByText('With test purchase',{exact:true}).waitFor();
    await readout.getByText('Test purchase amount',{exact:true}).waitFor();
    await button('Clear simulation').click();
    await p.getByText('Test a purchase',{exact:true}).click();
   }
   if(width===1440){
     await overlay.hover({position:{x:15,y:45}});
     const tooltip=p.locator('.daily-forecast-tooltip');
     await tooltip.waitFor();
     assert.ok(await tooltip.evaluate(node=>{const r=node.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight;}));
     await p.mouse.move(5,5);
   }
   assert.deepEqual(await t.snap(),exp);
   const tools=p.getByRole('group',{name:'History and sync'});
   const counts=async()=>Promise.all(['undo','redo'].map(which=>tools.locator(`[data-history-count="${which}"]`).textContent()));
   assert.deepEqual(await counts(),['1','0']);
   await tools.getByText('Drive off · local only',{exact:true}).waitFor();
   if(width===390){
    await button(/^Undo: Data Import/,tools).click();
    await p.getByText('Undo saved on this device.',{exact:true}).waitFor();
    assert.deepEqual(await counts(),['0','1']);
    await button(/^Redo: Data Import/,tools).click();
    await p.getByText('Redo saved on this device.',{exact:true}).waitFor();
    assert.deepEqual(await counts(),['1','0']);
    await p.reload();
    await tools.getByText('Drive off · local only',{exact:true}).waitFor();
    assert.deepEqual(await counts(),['1','0']);
    await t.context.setOffline(true);
    await tools.getByText('Offline',{exact:true}).waitFor();
    await t.context.setOffline(false);
    await tools.getByText('Offline',{exact:true}).waitFor({state:'hidden'});
    assert.deepEqual(await t.snap(),exp);
   }
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
   await p.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));

   const nav=p.getByRole('navigation',{name:'Primary navigation'});
   if(width<=820){
     assert.equal(await nav.evaluate(n=>Math.round(n.getBoundingClientRect().bottom)),780);
     const navLayout=()=>nav.evaluate(n=>{
       const rootWidth=document.documentElement.clientWidth;
       const buttons=[...n.querySelectorAll(':scope>.cal-nav-link,:scope>.cal-more>.cal-nav-link')];
       return buttons.map((button,i)=>{
         const label=button.querySelector('.cal-nav-label'), box=label.getBoundingClientRect(), cell=button.getBoundingClientRect();
         const next=buttons[i+1]?.getBoundingClientRect();
         return {name:label.textContent, contained:box.left>=cell.left&&box.right<=cell.right&&box.right<=rootWidth,
           gap:next?next.left-cell.right:null, clipped:label.scrollWidth>label.clientWidth, dims:[label.scrollWidth,label.clientWidth,getComputedStyle(label).fontSize,getComputedStyle(button).fontSize]};
       });
     });
     const baseline=await navLayout();
     assert.deepEqual(baseline.map(b=>b.name),['Today','Activity','Expense','Cards','Accounts','More']);
     assert.ok(baseline.every(b=>b.contained&&(b.gap===null||b.gap>=1)&&!b.clipped),`Labels fully visible at ${width}px: ${JSON.stringify(baseline)}`);
     if(width===390){
       const resize=await p.addStyleTag({content:'.daily-app .cal-nav-label{font-size:17px!important}'});
       assert.ok((await navLayout()).every(b=>b.contained&&(b.gap===null||b.gap>=1)),'Enlarged labels cannot cross into neighboring tabs');
       await resize.evaluate(e=>e.remove());
     }
     await button('Quick expense',nav).tap();
   } else {
     await button('Add expense',p.locator('.daily-cash')).click();
   }
   const form=p.locator('#entryForm');
   await form.waitFor();
   assert.equal(await form.evaluate(f=>!!f.closest('dialog[open]')),true);
   if(width<=640){
     await p.waitForFunction(()=>Math.abs(document.querySelector('dialog.entry-dialog[open]').getBoundingClientRect().bottom-innerHeight)<2);
   }
   await button('Close dialog',form).click();await form.waitFor({state:'hidden'});
   await p.locator('.daily-recent').getByRole('button',{name:/QA utilities/}).click();
   await p.locator('#history').waitFor();
   await p.getByRole('heading',{name:'QA utilities',exact:true}).waitFor();
   await button('Cards',nav).click();await p.locator('#cards').waitFor();
   await button('Accounts',nav).click();await p.locator('#accounts').waitFor();
   await button('Today',nav).click();await p.locator('.daily-cash').waitFor();
   assert.ok(await button('See accounts',p.locator('.daily-cash')).isVisible());
   assert.ok(await button('Open plan',p.locator('.daily-cash')).isVisible());
   await button('Open plan',p.locator('.daily-cash')).click();await p.locator('#cashflow').waitFor();
   const colors=async()=>p.locator('#dashboard').evaluate(()=>{
    const style=(selector,property)=>getComputedStyle(document.querySelector(selector))[property];
    return [style('.daily-balance-card','backgroundImage'),style('.daily-cash .cal-primary','backgroundColor'),style('[data-daily-trajectory]','stroke')];
   });
   await button('Today',nav).click();
   const defaultColors=await colors();
   if(width===390)for(const accent of ['teal','amber','rose','purple']){
    await go('tools');await p.getByLabel('Accent').selectOption(accent);
    await go('dashboard');
    assert.equal(await p.locator('html').getAttribute('data-accent'),accent);
    const current=await colors();
    assert.equal(current[0],defaultColors[0],'A negative Safe to Spend card keeps its warning color');
    assert.ok(current.slice(1).every((c,i)=>c!==defaultColors[i+1]),accent+' changes action and line');
   }
   if(width===390){
    const purple=await colors();
    await p.reload();await p.locator('.daily-balance-card').waitFor();
    assert.deepEqual(await colors(),purple);
   }
   await go('tools');await p.getByLabel('Appearance').selectOption('dark');
   await p.reload();assert.equal(await p.locator('html').getAttribute('data-theme'),'dark');
   await p.getByLabel('Appearance').selectOption('light');
   await t.close();
   console.log('Daily',width,'matched all 9 figures and the complete export; touch/keyboard chart, legible labels, summary cards, counters, Drive-off status, Quick Expense, Activity, Cards, Accounts, Plan and theme');
 }
} finally {await browser.close();}
