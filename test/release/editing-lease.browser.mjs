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


try {
 const t=await setup(390);const {p,context,go,restore}=t;
 await restore(fixture);
 await go('accounts');
 const second=await context.newPage();
 await second.goto(new URL('/#/accounts',p.url()).href);
 await second.getByRole('heading',{name:'Budget is open in another tab'}).waitFor();
 assert.equal(await second.getByRole('button',{name:'Edit balance'}).count(),0);
 const update=async(page,account,value)=>{
  await page.getByRole('button',{name:new RegExp('^QA '+account.toUpperCase()+' (?:Operating|Primary|Secondary)')}).click();
  await page.getByRole('button',{name:'Edit balance',exact:true}).click();
  await page.getByLabel('Balance (EGP)').fill(String(value));
  await page.getByRole('button',{name:'Save balance',exact:true}).click();
  await page.getByText('Balance saved.',{exact:true}).waitFor();
 };
 await update(p,'cib',246);await p.close();
 await second.locator('#accounts').waitFor();
 assert.equal(await second.locator('#totalOpeningBalance').textContent(),'726 EGP');
 await update(second,'hsbc',481);
 await second.reload();await second.locator('#accounts').waitFor();
 assert.equal(await second.locator('#totalOpeningBalance').textContent(),'727 EGP');
 await t.close();
 console.log('One editing tab only: the second tab had no writable UI until close, then opened from durable storage and both changes survived reload.');
}finally{await browser.close();}
