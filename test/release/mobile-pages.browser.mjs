import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const path=process.env.BUDGET_DIST || new URL('../../dist',import.meta.url).pathname.replace(/\/$/,'');
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
const fixture={app:'budget-control',version:'2.0',data:{
 accountBalances:{cib:{name:'QA Commercial International Bank',balance:245,maturityDay:15},hsbc:{name:'QA HSBC Current Operating Account',balance:480,maturityDay:30}},
 cashEntries:[
 {id:'home',date:'2026-11-04',type:'expense',category:'Home',account:'none',amount:400,actualAmount:200,actualDate:'2026-11-04'},
 {id:'utility',date:'2026-11-13',type:'expense',category:'QA utilities',account:'none',tag:'originaltag, secondtag',subcategory:'originaltag',amount:80,actualAmount:80,actualDate:'2026-11-13',draws:[{id:'tranche',date:'2026-11-13',amount:60,account:'cib',tag:'drawtag',note:'QA tranche note',instapayFeeAmount:1},{id:'tranche2',date:'2026-11-13',amount:20,account:'none',note:'QA second draw'}]},
 {id:'overdue',date:'2026-11-20',type:'expense',category:'QA overdue strict',loanId:'strict-qa',tag:'Loan Repayment',account:'cib',amount:100,actualAmount:60,actualDate:'2026-11-27',draws:[{id:'origdraw',date:'2026-11-27',amount:60,account:'cib',note:'Original payment'}]},
 {id:'bill',date:'2026-11-21',type:'expense',category:'QA overdue bill',account:'cib',amount:45},
 {id:'card-swipe',date:'2026-11-22',type:'expense',category:'QA card grocery',account:'cib-credit',amount:275,actualAmount:275,actualDate:'2026-11-22'},
 {id:'rent',date:'2026-12-04',type:'expense',category:'QA Rent',account:'cib',amount:160000.25,priority:'low'},
 {id:'income',date:'2026-12-12',type:'income',category:'QA Salary',account:'hsbc',amount:1800},
 {id:'jan-out',date:'2027-01-05',type:'expense',category:'QA January spending',account:'cib',amount:2000},
 {id:'jan-in',date:'2027-01-15',type:'income',category:'QA January income',account:'hsbc',amount:2000}
 ],
 entryActuals:{home:200,utility:80,overdue:60,'card-swipe':275},
 entryActualDates:{home:'2026-11-04',utility:'2026-11-13',overdue:'2026-11-27','card-swipe':'2026-11-22'},
 partTimeJobs:[{id:'qa-contract',title:'QA engineering inspection and assistance contract',type:'lumpsum',status:'ongoing',currency:'EGP',lumpSumAmount:20500,rateType:'fixed',rateAmount:20500,daysWorked:[],expenses:[],payments:[]}],
 installments:[{id:'qa-plan',name:'QA installment with a long descriptive name',account:'hsbc',amount:850,frequency:1,totalMonths:12,remainingMonths:12,day:29,startMonth:'2026-12'}],
 creditDues:{cib:{'2026-12':975.23},hsbc:{'2026-12':1500.66}},
 storageAssets:[
 {id:'qaasset',name:'QA US Dollar Emergency Reserve (Long Name)',category:'currency',quantity:100,unit:'USD',currency:'USD',buyPrice:50,rate:50,rateSource:'manual',locationType:'bank',location:'cib'},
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

const failures=[];
const record=(width,state,issues)=>{if(issues.length){failures.push({width,state,issues});console.log(width,state,JSON.stringify(issues));}};
const pages={
 dashboard:'Today',cashflow:'Cash flow plan',history:'Activity',cards:'Card cycles',accounts:'Accounts',
 storage:'Assets',jobs:'Projects',deficits:'Shortfalls',rates:'Rates',tools:'Workspace',
};

try{
 {
  const t=await setup(390);const {p,button,go,restore,snap}=t;
  const salaryId='salary-2026-12-20-0', installmentId='installment-clear-qa-2026-12', cardId='credit-settlement-cib-2026-12';
  await restore({app:'budget-control',version:'2.0',data:{
    accountBalances:{cib:{name:'QA CIB',balance:3000,maturityDay:5},hsbc:{name:'QA HSBC',balance:4000,maturityDay:30}},
    cashEntries:[{id:'control',date:'2026-12-08',type:'expense',category:'QA Control payment',account:'cib',amount:100}],
    salaryAnchorMonth:'2026-12',
    salaryPattern:[{monthOffset:0,day:20,amount:1000}],
    installments:[{id:'clear-qa',name:'QA Cleared installment',account:'hsbc',amount:200,frequency:1,totalMonths:1,remainingMonths:1,day:6,startMonth:'2026-12'}],
    creditDues:{cib:{'2026-12':300}},
    deletedForecasts:[salaryId,installmentId,cardId]
  }});
  const rows=()=>p.locator('#cashflow .cal-ledger li > time').evaluateAll(nodes=>nodes.map(node=>node.dateTime));
  await go('cashflow');await p.locator('#cashflow .cal-ledger li').first().waitFor();
  const baselineRows=await rows();
  assert.deepEqual(baselineRows.filter(date=>date.startsWith('2026-12-')),['2026-12-08'],'Dismissed salary, card and installment stay out of plan');
  await t.open();await button('View Dismissed Forecasts (3)',t.dlg).click();
  let inspector=p.getByRole('dialog',{name:'Dismissed Forecasts',exact:true});
  await inspector.waitFor();
  await button('Clear All (3)',inspector).click();
  const confirm=p.getByRole('dialog',{name:'Clear Dismissed Forecasts',exact:true});
  await confirm.waitFor();
  await button('Clear All',confirm).click();
  await inspector.getByText('No dismissed forecasts to review. Cleared forecasts remain excluded.').waitFor();
  await button('Back to Tools',inspector).click();await t.clickClose();
  assert.deepEqual(await rows(),baselineRows,'Clear must not restore generated forecasts');
  await p.reload();await p.locator('#cashflow .cal-ledger li').first().waitFor();
  assert.deepEqual(await rows(),baselineRows,'Clear must persist after reload');
  const exported=await snap();
  assert.deepEqual(exported.deletedForecasts,[salaryId,installmentId,cardId]);
  assert.deepEqual(exported.clearedForecasts,[salaryId,installmentId,cardId]);
  await restore({app:'budget-control',version:'2.0',data:exported});await go('cashflow');
  assert.deepEqual(await rows(),baselineRows,'Clear must survive backup restore');
  await t.open();await button('View Dismissed Forecasts (0)',t.dlg).click();
  inspector=p.getByRole('dialog',{name:'Dismissed Forecasts',exact:true});
  await inspector.getByRole('checkbox',{name:'Show cleared (3)'}).check();
  await inspector.getByRole('button',{name:'Restore',exact:true}).nth(1).click();
  await button('Back to Tools',inspector).click();await t.clickClose();
  assert.deepEqual(await rows(),['2026-12-06',...baselineRows],'Restore alone returns the selected installment');
  console.log('Dismissed forecast inspector: clear, reload, backup round-trip and selective restore passed.');
  await t.close();
 }
 {
  const t=await setup(390);const {p,go,restore}=t;
  const entry=(id,date,extras={})=>({id,date,type:'expense',category:id,account:'cib',amount:100,...extras});
  await restore({app:'budget-control',version:'2.0',data:{
   accountBalances:{cib:{name:'QA CIB',balance:3000,maturityDay:5},hsbc:{name:'QA HSBC',balance:3000,maturityDay:30}},
   cashEntries:[
    entry('Day-eight expense','2026-12-10'),
    entry('Day-seven expense','2026-12-09'),
    entry('Today expense','2026-12-02'),
    entry('Paid bill','2026-12-03',{actualAmount:100}),
    entry('Closed bill','2026-12-04',{isClosed:true}),
    entry('Salary income','2026-12-03',{type:'income'}),
    entry('Old partial bill','2026-11-28',{actualAmount:60}),
    entry('Individual card purchase','2026-12-01',{account:'cib-credit'})
   ],
   installments:[{id:'due-qa',name:'QA due installment',account:'hsbc',amount:200,frequency:1,totalMonths:2,remainingMonths:2,day:6,startMonth:'2026-12'}],
   creditDues:{cib:{'2026-12':300},hsbc:{'2026-12':500}}
  }});
  await go('dashboard');
  const comingDue=p.locator('.daily-inbox');
  await comingDue.getByRole('heading',{name:'Coming due',exact:true}).waitFor();
  const rows=comingDue.locator('.daily-due-row');
  assert.deepEqual(await rows.locator('time').evaluateAll(nodes=>nodes.map(node=>node.dateTime)),
   ['2026-11-28','2026-12-02','2026-12-05','2026-12-06','2026-12-09']);
  assert.match(await rows.first().innerText(),/Old partial bill[\s\S]*4d overdue[\s\S]*40/);
  assert.match(await rows.nth(2).innerText(),/CIB/i);
  assert.match(await rows.nth(3).innerText(),/QA due installment/);
  assert.equal(await comingDue.getByText(/Paid bill|Closed bill|Salary income|Day-eight expense|Individual card purchase|HSBC/).count(),0);
  await t.button('View cards and funding',comingDue).click();
  await p.locator('#cards').waitFor();
  assert.ok(await p.getByText(/QA HSBC|HSBC/i).first().isVisible());
  await t.close();
 }
 {
  const t=await setup(390);const {p,button,go,restore,snap}=t;
  await restore({app:'budget-control',version:'2.0',data:{
    accountBalances:{hsbc:{name:'QA HSBC',balance:200}},
    salaryAnchorMonth:'2026-12',
    salaryPattern:[{monthOffset:0,day:20,amount:10000},{monthOffset:0,day:25,amount:2500}],
    cashEntries:[
      {id:'qa-legacy-salary',type:'income',category:'Salary',source:'salary',account:'hsbc',date:'2026-12-20',amount:10000},
      {id:'qa-supplement',type:'income',category:'Salary',source:'salary',account:'hsbc',date:'2026-12-25',amount:2500}
    ]
  }});
  await go('dashboard');
  const openPlan=button('Open plan');
  assert.equal(await openPlan.count(),1,'Only one Open plan button is visible at a time');
  assert.ok(await openPlan.evaluate(el=>el.closest('.daily-cash .daily-actions')!==null));
  assert.equal(await button('Add expense',p.locator('.daily-cash')).count(),0);
  assert.ok(await button('Quick expense').isVisible(),'Bottom expense shortcut stays visible');
  await openPlan.tap();
  await p.locator('#cashflow').waitFor();
  const dates=()=>p.locator('.cal-ledger li > time').evaluateAll(rows=>rows.map(row=>row.dateTime));
  assert.deepEqual(await dates(),['2026-12-20','2026-12-25']);
  await p.locator('.cal-ledger li').filter({has:p.locator('time[datetime="2026-12-20"]')}).getByRole('button').first().tap();
  await button('Edit or record actual').tap();
  const form=p.locator('#entryForm');
  await form.locator('input[name=date]').fill('2026-12-22');
  await button('Update entry',form).tap();
  await form.waitFor({state:'hidden'});
  assert.deepEqual(await dates(),['2026-12-22','2026-12-25']);
  await p.reload();await p.locator('#cashflow .cal-ledger li').first().waitFor();
  assert.deepEqual(await dates(),['2026-12-22','2026-12-25'],'A refresh must not resurrect the original salary');
  const data=await snap();
  assert.equal(data.cashEntries.filter(e=>e.id==='qa-legacy-salary').length,1);
  assert.equal(data.accountBalances.hsbc.balance,200);
  await t.close();
 }
 {
  const t=await setup(390);const {p,button,go,restore,snap}=t;
  await restore({app:'budget-control',version:'2.0',data:{
   accountBalances:{cib:{name:'QA CIB',balance:3000}},
   cashEntries:[
    {id:'home-cap',date:'2026-12-01',type:'expense',category:'Home',account:'none',amount:15000,actualAmount:14500,actualDate:'2026-12-01'},
    {id:'fixed-bill',date:'2026-12-02',type:'expense',category:'QA fixed bill',account:'none',amount:500}
   ]
  }});
  const before=await snap();
  await go('cashflow');
  const add=button('Add partial payment for Home');
  const form=p.getByRole('form',{name:'Payment for Home',exact:true});
  await add.click();
  const amount=form.getByLabel('Payment amount (EGP)');
  await amount.fill('1000');
  assert.equal(await amount.evaluate(input=>input.validity.rangeOverflow),false,'Home budget should warn, not block, a real payment');
  await form.getByText(/500.*over the Home budget/).waitFor();
  await form.getByLabel('Funding').selectOption('cib');
  await amount.fill('3000');
  await form.getByLabel('Include InstaPay fee').check();
  await button('Save payment',form).click();
  await form.getByRole('alert').getByText(/does not have enough cash/).waitFor();
  await amount.fill('1000');
  await button('Save payment',form).click();
  await form.waitFor({state:'hidden'});
  await p.reload();
  const after=await snap(), home=after.cashEntries.find(e=>e.id==='home-cap');
  assert.equal(home.amount,15000);
  assert.equal(after.entryActuals['home-cap'],15500);
  assert.equal(home.isClosed,false);
  assert.deepEqual(home.draws.map(d=>d.amount),[14500,1000]);
  assert.equal(after.accountBalances.cib.balance,1999);
  await add.click();
  await form.getByLabel('Payment amount (EGP)').fill('250');
  await button('Save payment',form).click();
  await form.waitFor({state:'hidden'});
  const recordOnly=await snap();
  assert.equal(recordOnly.entryActuals['home-cap'],15750);
  assert.deepEqual(recordOnly.accountBalances,after.accountBalances);
  await button(/^Undo: Record payment: Home/).click();
  await p.getByText('Undo saved on this device.',{exact:true}).waitFor();
  assert.deepEqual(await snap(),after);
  await button(/^Undo: Record payment: Home/).click();
  await p.getByText('Undo saved on this device.',{exact:true}).waitFor();
  assert.deepEqual(await snap(),before);
  await button('Add partial payment for QA fixed bill').click();
  const fixed=p.getByRole('form',{name:'Payment for QA fixed bill'});
  const fixedAmount=fixed.getByLabel('Payment amount (EGP)');
  await fixedAmount.fill('501');
  assert.equal(await fixedAmount.evaluate(input=>input.validity.rangeOverflow),true);
  await button('Cancel',fixed).click();
  await t.close();
  console.log('Home partial payments: over-budget warning, real funding safeguards, record-only, reload, repeat, and undo verified.');
 }
 {
  const t=await setup(390); const {p,button,go,restore,snap}=t;
  await restore({app:'budget-control',version:'2.0',data:{
    accountBalances:{hsbc:{name:'QA HSBC',balance:11000,maturityDay:31},cib:{name:'QA CIB',balance:0,maturityDay:15}},
    cashEntries:[
     {id:'linked-card-plan',date:'2026-12-02',type:'expense',category:'Home',account:'hsbc',amount:15000},
     {id:'linked-card-income',date:'2026-12-20',type:'income',category:'QA upcoming income',account:'hsbc',amount:20000}
    ],
    salaryPattern:[],salaryAnchorMonth:'2026-12',installments:[],creditDues:{},creditSettlementOverrides:{}
  }});
  const before=await snap();
  assert.match(await p.locator('#fLineSafeToSpend').textContent(),/-4,000/);
  await go('cashflow');
  const add=button('Add partial payment for Home');
  const form=p.getByRole('form',{name:'Payment for Home',exact:true});
  await add.click();
  await form.getByLabel('Payment amount (EGP)').fill('6000');
  const comparison=form.getByRole('region',{name:'Compare payment options'});
  await comparison.waitFor();
  assert.match(await comparison.getByRole('button',{name:/QA HSBC cash/}).textContent(),/-4,000/);
  assert.match(await comparison.getByRole('button',{name:/CIB Credit/}).textContent(),/2,000/);
  assert.match(await comparison.getByRole('button',{name:/CIB Credit/}).textContent(),/Jan/);
  await button('Cancel',form).click();await form.waitFor({state:'hidden'});
  assert.deepEqual(await snap(),before,'Preview does not mutate persisted finances');
  await add.click();await form.getByLabel('Payment amount (EGP)').fill('5000');
  await form.getByLabel('Funding').selectOption('hsbc');
  await button('Save payment',form).click();await form.waitFor({state:'hidden'});
  await add.click();await form.getByLabel('Payment amount (EGP)').fill('6000');
  await form.getByLabel('Funding').selectOption('card:cib');
  assert.equal(await form.getByLabel('Include InstaPay fee').count(),0);
  await button('Save payment',form).click();await form.waitFor({state:'hidden'});
  await p.reload();
  const after=await snap(), entry=after.cashEntries.find(e=>e.id==='linked-card-plan');
  assert.equal(after.entryActuals[entry.id],11000);
  assert.equal(after.accountBalances.hsbc.balance,6000);
  assert.equal(after.cashEntries.filter(e=>e.category==='Home').length,1);
  assert.equal(entry.draws[1].creditCard,'cib');
  assert.equal(entry.draws[1].bankDebitRecorded,false);
  await go('dashboard');
  assert.match(await p.locator('#fLineSafeToSpend').textContent(),/2,000/);
  assert.match(await p.locator('.daily-recent').getByRole('button',{name:/^Home/}).textContent(),/HSBC \+ CIB CREDIT/);
  await go('cashflow');
  assert.match(await p.locator('#cashflow .cal-ledger').getByRole('button',{name:/^Home/}).first().textContent(),/Paid via HSBC \+ CIB CREDIT/);
  await go('history');
  const homeRow=p.locator('#history .cal-ledger').getByRole('button',{name:/^Home/}).first();
  assert.match(await homeRow.textContent(),/HSBC \+ CIB CREDIT.* · Credit swipes/);
  await homeRow.click();
  await p.getByText('Payment breakdown',{exact:true}).click();
  assert.match(await p.locator('.cal-inspector').textContent(),/CIB CREDIT/);
  await button('Filters').click();
  await p.getByLabel('Account',{exact:true}).selectOption('cib credit');
  assert.match(await homeRow.textContent(),/CIB CREDIT.* · Credit swipes/);
  assert.doesNotMatch(await homeRow.textContent(),/HSBC/);
  assert.deepEqual(await snap(),after,'Labels and filters must not change financial records');
  await t.close();
  console.log('Linked card payment: signed shortfall, bank/card preview, cancel, mixed payment, reload and History passed.');
 }
 {
  const t=await setup(390);const {p,button,go,restore,snap}=t;
  await restore({app:'budget-control',version:'2.0',data:{
    accountBalances:{cib:{name:'QA CIB',balance:5000,maturityDay:15},hsbc:{name:'QA HSBC',balance:5000,maturityDay:31}},
    cashEntries:[{id:'hsbc-paid',date:'2026-12-02',type:'expense',category:'QA bill paid by HSBC',account:'cib',amount:500}],
    salaryPattern:[],installments:[],creditDues:{},creditSettlementOverrides:{}
  }});
  await go('cashflow');await button('Add partial payment for QA bill paid by HSBC').click();
  const form=p.getByRole('form',{name:'Payment for QA bill paid by HSBC',exact:true});
  await form.getByLabel('Payment amount (EGP)').fill('500');
  await form.getByLabel('Funding').selectOption('card:hsbc');
  await button('Save payment',form).click();await form.waitFor({state:'hidden'});
  await p.reload();await go('dashboard');
  const recent=p.locator('.daily-recent').getByRole('button',{name:/^QA bill paid by HSBC/});
  assert.match(await recent.textContent(),/HSBC CREDIT/);
  await go('history');
  const row=p.locator('#history .cal-ledger').getByRole('button',{name:/^QA bill paid by HSBC/});
  assert.match(await row.textContent(),/HSBC CREDIT.* · Credit swipes/);
  assert.doesNotMatch(await row.textContent(),/CIB/);
  await row.click();assert.match(await p.locator('.cal-inspector').textContent(),/AccountHSBC CREDIT/);
  const after=await snap();
  assert.equal(after.cashEntries.find(e=>e.id==='hsbc-paid').account,'cib');
  assert.equal(after.accountBalances.cib.balance,5000);
  assert.equal(after.accountBalances.hsbc.balance,5000);
  await t.close();
  console.log('HSBC-only payment displays card source on Today and Activity; neither bank balance changed.');
 }
 for(const width of [320,390,430,768,1440]){
   const t=await setup(width),{p,button,go}=t;
   await t.restore(fixture);
   const base=await t.snap();
   const check=async(state,scope)=>{
     const issues=await p.evaluate(scope=>{
       const out=[],vw=document.documentElement.clientWidth,root=document.querySelector(scope),visible=e=>e.getClientRects().length&&e.getBoundingClientRect().width>0&&getComputedStyle(e).visibility!=='hidden';
       if(document.documentElement.scrollWidth>vw+1)out.push('document overflow: '+document.documentElement.scrollWidth+' / '+vw);
       if(!root)return ['scope not found '+scope];
       const d=/DIALOG/.test(root.tagName);
       const rb=root.getBoundingClientRect();
       if(d&&(rb.left<-.5||rb.right>vw+.5||rb.height>innerHeight+1))out.push('dialog outside viewport');
       for(const e of root.querySelectorAll('.cal-sheet,.cal-item,.cal-inline-payment,form,fieldset,button,input,select,textarea,.daily-row,.daily-forecast-readout,.cal-transfer-line,.cal-salary-line,.cal-filter-grid,.cal-ledger-controls,.cal-hero,.native-dialog')){
        if(!visible(e)||e.matches('input[type=file]'))continue;
        const b=e.getBoundingClientRect(), label=(e.getAttribute('aria-label')||e.getAttribute('name')||e.textContent.trim().replace(/\s+/g,' ')).slice(0,64)||e.tagName;
        if(b.left< -1||b.right>vw+1)out.push('viewport '+label+' '+Math.round(b.left)+'/'+Math.round(b.right));
        if(d&&(b.left<rb.left-2||b.right>rb.right+2))out.push('dialog x '+label);
        const panel=e.closest('.cal-sheet,.daily-position,.cal-inline-payment');
        if(panel&&panel!==e){const r=panel.getBoundingClientRect();if(b.left<r.left-2||b.right>r.right+2)out.push('panel '+label);}
        if(e.tagName==='BUTTON'&&e.scrollWidth>e.clientWidth+2){
          // Legacy .icon-button::after intentionally extends the hit area to 44px.
          // Check real visible content rather than the transparent pseudo-element.
          const icon=e.querySelector('svg');
          if(!e.classList.contains('icon-button')||e.textContent.trim()||!icon)out.push('clipped button '+label);
          else {const r=icon.getBoundingClientRect();if(r.left<b.left-1||r.right>b.right+1)out.push('clipped icon '+label);}
        }
       }
       for(const row of root.querySelectorAll('.cal-timeline>li')){
        if(!visible(row))continue;
        if(row.querySelector('.cal-inline-payment')&&getComputedStyle(row,'::after').display!=='none'&&getComputedStyle(row,'::after').content!=='none')
          out.push('timeline connector crosses expanded payment');
        const button=row.querySelector('.cal-item'), time=row.querySelector('time'), dot=row.querySelector(':scope>i');
        if(time&&dot&&button){
         const tb=time.getBoundingClientRect(),db=dot.getBoundingClientRect(),bb=button.getBoundingClientRect();
         if(tb.right>db.left+.5||db.right>bb.left+.5)out.push('timeline row columns collide');
        }
       }
       return [...new Set(out)].slice(0,24);
     },scope);
     record(width,state,issues);
   };
   if(width<=768){await go('tools');await p.getByLabel('Appearance').selectOption('dark');}
   for(const [id,name] of Object.entries(pages)){
     await go(id);
     await p.getByRole('heading',{name,exact:true}).first().waitFor();
     const header=p.locator('.daily-page-heading');
     assert.equal(await header.getByRole('heading',{level:1,name,exact:true}).count(),1);
     assert.ok(await button('Refresh app',p.locator('.cal-header-actions')).isVisible());
     for(const label of [/^Undo/,/^Redo/])assert.ok(await header.getByRole('button',{name:label}).isVisible());
     if(width<=680){
      const compact=await header.evaluate(e=>{
       const rect=e.getBoundingClientRect();
       const tools=e.querySelector('.daily-utilities');
       const children=[...tools.querySelectorAll('button.cal-button,.daily-sync')].map(x=>x.getBoundingClientRect());
       return rect.height<=98&&children.every(x=>Math.abs(x.top-children[0].top)<5&&x.left>=rect.left&&x.right<=rect.right+1);
      });
      assert.ok(compact,`${width}: ${name} should have a compact header and one utility row`);
     }
     await check(name,'#'+id);
     if(width<=820){
       const backup=button('Backup',p.locator('.cal-footer'));
       await backup.evaluate(e=>e.scrollIntoView({block:'end',behavior:'instant'}));
       await backup.click({trial:true});
     }
   }
   if(width<=820){
    for(const [tab,label] of [['dashboard','Forecast view'],['cashflow','Cash flow view'],['history','Journal view']]){
     await go(tab);
     const pair=p.getByRole('group',{name:label,exact:true});
     await pair.waitFor();
     const fit=await pair.getByRole('button').evaluateAll(buttons=>{
      const [a,b]=buttons.map(x=>x.getBoundingClientRect());
      return buttons.length===2&&Math.abs(a.top-b.top)<1&&a.right<=b.left&&a.height>=44&&b.height>=44&&
       buttons.every(x=>x.scrollWidth<=x.clientWidth+1&&x.scrollHeight<=x.clientHeight+1);
     });
     assert.ok(fit,`${width}: ${label} should have two side-by-side buttons without clipping`);
     if(tab==='cashflow')assert.ok(await p.locator('.daily-plan-ledger>.cal-sheet-title .cal-button').evaluateAll(([a,b])=>Math.abs(a.getBoundingClientRect().top-b.getBoundingClientRect().top)<1));
    }
   }
   await go('cards');
   for(const bank of ['CIB','HSBC']){
    const panel=p.locator(`.daily-credit-panel[data-card="${bank.toLowerCase()}"]`);
    await panel.getByRole('heading',{name:bank+' Credit Card',exact:true}).waitFor();
    assert.match(await panel.locator('.daily-credit-main').innerText(),/Next unpaid statement[\s\S]*EGP/);
    assert.match(await panel.locator('.daily-credit-status').innerText(),/Due|overdue/i);
    await button('View '+bank+' payment details',panel).click();
    await p.locator('#card-payment-details').getByRole('heading',{name:fixture.data.accountBalances[bank.toLowerCase()].name+' Credit Due',exact:true}).waitFor();
   }
   await check('Card faces and payment details','#cards');
   await go('cashflow');await button('Filters').click();await check('Plan filters','#cashflow');
   const payment=button('Add partial payment for QA overdue strict');
   await payment.click();
   const inline=p.getByRole('form',{name:'Payment for QA overdue strict'});
   await inline.waitFor();
   await inline.getByLabel('Funding').selectOption('cib');
   await check('Expanded partial payment','#cashflow');
   if(width===390){
    await button('Refresh app',p.locator('.cal-header-actions')).click();
    const prompt=p.getByRole('dialog',{name:'Refresh the app?'});
    await prompt.getByRole('button',{name:'Keep editing',exact:true}).click();
    await prompt.waitFor({state:'detached'});
    assert.ok(await inline.isVisible(),'Cancelling refresh must keep the payment draft');
   }
   await button('Cancel',inline).click();
   await p.getByRole('group',{name:'Cash flow view'}).getByRole('button',{name:'Salary & installments'}).click();
   await check('Salary and installments','#cashflow');
   const salary=p.locator('details.daily-salary-disclosure');
   const salaryToggle=salary.locator('summary');
   const editSalary=button('Edit salary schedule',salary);
   assert.equal(await salary.evaluate(e=>e.open),false);
   assert.equal(await editSalary.isVisible(),false);
   await salaryToggle.focus();await salaryToggle.press('Enter');
   await editSalary.click();await button('Add payroll date',salary).click();await check('Salary editor','#cashflow');
   const draftCount=await salary.getByLabel('Pay day').count();
   await salaryToggle.click();
   assert.equal(await salary.getByLabel('Pay day').first().isVisible(),false);
   await salaryToggle.click();
   assert.equal(await salary.getByLabel('Pay day').count(),draftCount);
   const noScrim=async(label)=>{
      assert.equal(await p.locator('dialog[open],.mobile-action-sheet-backdrop').count(),0,label);
      assert.equal(await p.evaluate(()=>getComputedStyle(document.body,'::after').content),'none',label);
      await button('Refresh app',p.locator('.cal-header-actions')).click({trial:true});
   };
   const assertNative=async(dlg,label)=>{
      assert.ok(await dlg.evaluate(e=>e.matches(':modal')),label);
      assert.deepEqual(await dlg.evaluate(e=>[
       getComputedStyle(e).backdropFilter,
       getComputedStyle(e,'::backdrop').backdropFilter,
      ]),['none','none'],label);
   };
   const dismissOutside=async(dlg,label)=>{
      // The test uses a real hit-tested point on the native scrim, not a scripted click.
      const pt=await dlg.evaluate(e=>{
       const r=e.getBoundingClientRect();
       return [[3,3],[innerWidth-4,3],[3,innerHeight-4],[innerWidth-4,innerHeight-4]].find(([x,y])=>
        (x<r.left||x>r.right||y<r.top||y>r.bottom)&&document.elementFromPoint(x,y)===e);
      });
      assert.ok(pt,'Expected visible outside area: '+label);
      if(width<851)await p.touchscreen.tap(...pt);else await p.mouse.click(...pt);
   };
   const modal=async(label,trigger,selector='dialog[open]')=>{
      await trigger.click();
      const dlg=p.locator(selector).last();
      await dlg.waitFor();await check(label,selector);
      await assertNative(dlg,label);
      const close=dlg.getByRole('button',{name:/^Close(?: dialog)?$/}).first();
      if(width<=820&&await close.count())await close.click({trial:true});
      if(width===390||width===1440)await dismissOutside(dlg,label);
      else if(width===430||!(await close.count()))await p.keyboard.press('Escape');
      else await close.click();
      await dlg.waitFor({state:'hidden'});
      await noScrim(label);
   };
   await modal('Installment editor',button(/^QA installment/),'dialog:has(#installmentForm)');
   await go('history');
   await button('Filters').click();await check('Activity filters','#history');
   const cashSummary=p.getByRole('region',{name:'Filtered cash summary in EGP'});
   await p.locator('#history').getByLabel('Month',{exact:true}).selectOption('2026-11');
   assert.match(await cashSummary.innerText(),/November 2026 ·/);
   const breakdownToggle=cashSummary.locator('summary');
   assert.match(await breakdownToggle.innerText(),/Show breakdown/);
   assert.equal(await cashSummary.getByText('Card purchases',{exact:true}).isVisible(),false);
   await breakdownToggle.click();
   assert.ok(await cashSummary.getByText('Not included in cash out',{exact:true}).isVisible());
   await check('Journal cash summary open','#history');
   await breakdownToggle.click();
   await button('Spending & monthly review').click();await check('Activity analytics','#history');
   const monthly=p.locator('.daily-monthly-review');
   assert.match(await monthly.innerText(),/Amounts in EGP/);
   const details=await monthly.locator('.daily-review-card').evaluateAll(cards=>cards.map(card=>{
    const metrics=[...card.querySelectorAll('.daily-review-metric')];
    const net=card.querySelector('.daily-review-net strong');
    const bound=card.getBoundingClientRect();
    return {metrics:metrics.map(m=>{const label=m.querySelector('span').getBoundingClientRect(),num=m.querySelector('strong'),box=num.getBoundingClientRect();return {row:label.right<=box.left+1&&label.top<box.bottom&&box.right<=bound.right&&getComputedStyle(num).whiteSpace==='nowrap',right:Math.round(box.right),text:num.textContent};}),netRight:Math.round(net.getBoundingClientRect().right)};
   }));
   assert.ok(details.length>=2);
   for(const card of details){
    assert.equal(card.metrics.length,6);
    assert.ok(card.metrics.every(m=>m.row));
    assert.equal(Math.max(...card.metrics.map(m=>m.right)),card.netRight);
    assert.ok(card.metrics.slice(0,-1).every(m=>/^-?[\d,]+\.\d{2}$/.test(m.text)));
   }
   const breakdown=p.locator('details.daily-spending-breakdown');
   const spendingGroup=p.getByLabel('Spending group');
   assert.equal(await breakdown.evaluate(e=>e.open),false);
   assert.equal(await spendingGroup.isVisible(),false);
   assert.equal(await monthly.evaluate(e=>e.nextElementSibling?.classList.contains('daily-spending-breakdown')),true);
   const disclosure=breakdown.locator('summary');
   await disclosure.focus();await disclosure.press('Enter');
   assert.equal(await breakdown.evaluate(e=>e.open),true);
   await spendingGroup.selectOption('tag');
   assert.equal(await spendingGroup.inputValue(),'tag');
   await check('Expanded spending breakdown','#history');
   await disclosure.click();
   assert.equal(await breakdown.evaluate(e=>e.open),false);
   await disclosure.click();
   assert.equal(await spendingGroup.inputValue(),'tag');
   await disclosure.click();
   await monthly.locator('.daily-review-month').first().click();
   await monthly.waitFor({state:'hidden'});
   assert.equal(await button('Transactions').getAttribute('aria-pressed'),'true');

   await go('accounts');
   await button('Edit balance').click();await check('Account balance editor','#accounts');await button('Cancel').click();
   await modal('Account transfer',button('Transfer',p.locator('#accounts')).first());
   await go('storage');
   await button(/^QA US Dollar Emergency Reserve/).click();
   await button('Edit holding').click();await check('Asset editor','#storage');await button('Cancel edit').click();
   await modal('Asset exchange',button('Exchange',p.locator('#storage')).first());
   await modal('Asset transfer',button('Transfer',p.locator('#storage')).first());
   await modal('Add asset',button('Add asset'));
   await go('jobs');await check('Project details','#jobs');
   await modal('New project',button(/New project|Add project/).first());
   await modal('Project payment',button('Record payment'));
   await modal('Project work log',button('Log work'));
   await modal('Project expense',button('Log expense'));
   await modal('Project cash forecast',button('Schedule income'));
   await go('deficits');
   await modal('Shortfall bridge',button('Bridge with loan'));
   await go('rates');await modal('Rate editor',button('Edit rates').first());
   await go('tools');await check('Workspace settings','#tools');
   await modal('Account preferences',button(/^Account setup/,p.locator('#tools')));
   const nav=p.getByRole('navigation',{name:'Primary navigation'});
   await button('More',nav).click();await check('More navigation','nav[aria-label="More views"]');
   await button('Plan',nav).click();await p.locator('#cashflow').waitFor();
   await go('tools');
   await t.open();await check('Backup and restore','#dataToolsDialog');
   await assertNative(t.dlg,'Backup and restore');
   if(width===390||width===1440){
    for(const [trigger,label] of [[/^View Dismissed Forecasts/,'Dismissed Forecasts'],[/^Scan Recurring Patterns/,'Recurring Series Scanner']]){
     await button(trigger,t.dlg).click();
     const nested=p.getByRole('dialog',{name:label,exact:true});
     await nested.waitFor();
     await assertNative(nested,label);
     await p.keyboard.press('Escape');
     await nested.waitFor({state:'detached'});
     await assertNative(t.dlg,'Closing nested dialog must leave Backup open');
    }
    await dismissOutside(t.dlg,'Backup and restore');
    await t.dlg.waitFor({state:'detached'});
   }else await t.clickClose();
   await noScrim('Backup and restore');
   await go('dashboard');await p.getByText('Test a purchase',{exact:true}).click();await check('Chart and what-if','#dashboard');
   const quick=width<=820?button('Quick expense'):button('Add expense').first();
   await modal('Expense editor',quick,'dialog.entry-dialog[open]');
   await quick.click();
   const entry=p.locator('dialog.entry-dialog[open]');
   await entry.waitFor();
   const rect=await entry.boundingBox();
   if(rect.y>15)await p.mouse.click(Math.floor(width/2),Math.floor(rect.y/2));else await p.keyboard.press('Escape');
   await entry.waitFor({state:'hidden'});
   assert.ok(await p.evaluate(()=>!document.querySelector('dialog[open]')&&!document.body.matches(':has(dialog[open])')));
   await button('Backup',p.locator('.cal-footer')).click({trial:true});
   assert.deepEqual(await t.snap(),base);
   if(width===390||width===1440){
    await Promise.all([
     p.waitForEvent('framenavigated',frame=>frame===p.mainFrame()),
     button('Refresh app',p.locator('.cal-header-actions')).click(),
    ]);
    await p.locator('#dashboard').waitFor();
    assert.deepEqual(await t.snap(),base,'Refresh must preserve the complete saved backup');
   }
   await t.close();
   console.log(width,'all ten screens and expanded workflows audited');
 }
 if(!process.env.REPORT_ONLY)assert.deepEqual(failures,[]);
}finally{await browser.close();}
