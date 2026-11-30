import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const path=process.env.BUDGET_DIST || new URL('../../dist',import.meta.url).pathname.replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH || '/tmp/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
const fixture={app:'budget-control',version:'2.3',data:{
 accountBalances:{cib:{name:'QA CIB',balance:245,maturityDay:15},hsbc:{name:'QA HSBC',balance:480,maturityDay:30}},
 cashEntries:[],storageAssets:[
 {id:'qa-cib-usd',name:'QA USD CIB',category:'Currency',currency:'EGP',unit:'USD ',quantity:100,rate:50,buyPrice:50,rateSource:'manual',locationType:'bank',location:' CIB '},
 {id:'qa-hsbc-usd',name:'QA USD HSBC',category:'Currency',currency:'EGP',unit:'Dollars',quantity:70,rate:50,buyPrice:50,rateSource:'manual',locationType:'bank',location:'hsbc'},
 {id:'qa-wallet-eur',name:'QA wallet EUR',category:'Currency',currency:'EGP',unit:'Euros',quantity:42,rate:55,buyPrice:55,rateSource:'manual',locationType:'cash',location:'cash'},
 {id:'qa-vault-gbp',name:'QA long name for GBP in a physical vault',category:'Currency',currency:'EGP',unit:'GBP',quantity:15,rate:60,buyPrice:60,rateSource:'manual',locationType:'vault',location:'vault'},
 {id:'qa-cash-gold',name:'QA cash-site gold',category:'Gold',currency:'USD',unit:'g',quantity:3,rate:3600,buyPrice:3600,rateSource:'manual',locationType:'cash',location:'cash'},
 {id:'qa-bank-egp',name:'QA EGP reserve',category:'Currency',currency:'EGP',unit:'EGP',quantity:2000,rate:1,buyPrice:1,rateSource:'manual',locationType:'bank',location:'cib'},
 {id:'qa-other',name:'QA noncurrency items',category:'Other',currency:'EGP',unit:'PCS',quantity:15,rate:60,buyPrice:60,rateSource:'manual',locationType:'cash',location:'cash'},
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


try{
 for(const width of [320,390,1440]){
  const t=await setup(width);const {p,go,restore,snap}=t;
  await restore(fixture);const before=await snap();
  await go('accounts');
  const currency=p.locator('#accounts .cal-account-reserves');
  assert.equal(await p.locator('#totalOpeningBalance').textContent(),'725 EGP');
  const cib=p.getByRole('region',{name:'QA CIB foreign currency'});
  const hsbc=p.getByRole('region',{name:'QA HSBC foreign currency'});
  const cash=p.getByRole('region',{name:'Physical cash · foreign currency'});
  const other=p.getByRole('region',{name:'Other foreign reserves'});
  assert.equal(await currency.getByRole('button').count(),4);
  const chosen=cib.getByRole('button',{name:/QA USD CIB.*USD.*5,000 EGP.*\$100.00/});
  await chosen.waitFor();
  await hsbc.getByRole('button',{name:/QA USD HSBC.*3,500 EGP.*\$70.00/}).waitFor();
  await cash.getByRole('button',{name:/QA wallet EUR.*2,310 EGP.*€42.00/}).waitFor();
  await other.getByRole('button',{name:/QA long name.*Physical Vault.*900 EGP.*£15.00/}).waitFor();
  assert.equal(await currency.getByText(/QA cash-site gold|QA EGP reserve|QA noncurrency items/).count(),0);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  await chosen.click();
  await p.locator('#storage').waitFor();
  const details=p.locator('#asset-holding-details');
  await details.getByRole('heading',{name:'QA USD CIB',exact:true}).waitFor();
  await details.getByText('$100.00',{exact:true}).waitFor();
  await go('accounts');
  await hsbc.getByRole('button',{name:/QA USD HSBC/}).click();
  await details.getByRole('heading',{name:'QA USD HSBC',exact:true}).waitFor();
  await details.getByText('$70.00',{exact:true}).waitFor();
  assert.deepEqual(await snap(),before);
  await t.close();
  console.log(width,'bank sub-accounts, cash and vault grouped; EGP total stays 725; exact holding links and whole export unchanged');
 }
}finally{await browser.close();}
