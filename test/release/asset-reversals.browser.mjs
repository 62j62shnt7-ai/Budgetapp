import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const path=process.env.BUDGET_DIST || new URL('../../dist',import.meta.url).pathname.replace(/\/$/,'');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH || '/tmp/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
const fixture={app:'budget-control',version:'2.3',data:{
 accountBalances:{cib:{name:'QA CIB',balance:245,maturityDay:15},hsbc:{name:'QA HSBC',balance:480,maturityDay:30}},
 cashEntries:[],storageAssets:[
 {id:'qa-cib-usd',name:'QA USD CIB',category:'Currency',currency:'EGP',unit:'USD',quantity:100,rate:50,buyPrice:50,rateSource:'manual',locationType:'bank',location:' CIB '},
 {id:'qa-hsbc-usd',name:'QA USD HSBC',category:'Currency',currency:'EGP',unit:'USD',quantity:70,rate:50,buyPrice:50,rateSource:'manual',locationType:'bank',location:'hsbc'},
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
 const t=await setup(390);const {p,button,go,restore,snap}=t;
 await restore(fixture);const base=await snap();
 const asset=async()=>{await go('storage');await button(/^QA USD CIB/).click();};
 const undo=async()=>{await button(/^Undo:/).click();await p.getByText('Undo saved on this device.',{exact:true}).waitFor();await p.reload();assert.deepEqual(await snap(),base);};
 const count=(exportData,id)=>exportData.storageAssets.find(a=>a.id===id).quantity;
 await asset();await button('Transfer',p.locator('#asset-holding-details')).click();
 const transfer=p.locator('dialog[open]').last();await transfer.waitFor();
 await transfer.getByLabel('To Holding (Destination)').selectOption('qa-hsbc-usd');
 await transfer.getByLabel(/Amount to Transfer/).fill('10');
 await button('Complete Transfer',transfer).click();await transfer.waitFor({state:'hidden'});await p.reload();
 const moved=await snap();
 assert.equal(count(moved,'qa-cib-usd'),90);assert.equal(count(moved,'qa-hsbc-usd'),80);
 assert.deepEqual(moved.accountBalances,base.accountBalances);
 await undo();await asset();
 await button('Exchange',p.locator('#asset-holding-details')).click();
 const sale=p.locator('dialog[open]').last();await sale.waitFor();
 await sale.getByLabel(/Amount to Sell/).fill('10');await sale.getByLabel(/Exchange Rate/).fill('50');
 await sale.getByLabel('Deposit EGP Proceeds To').selectOption('cib');
 await button('Confirm Exchange',sale).click();await sale.waitFor({state:'hidden'});await p.reload();
 const exchanged=await snap();
 assert.equal(count(exchanged,'qa-cib-usd'),90);assert.equal(exchanged.accountBalances.cib.balance,745);
 const row=exchanged.cashEntries.find(e=>e.conversionType==='fx-sale');assert.equal(row.storageAssetId,'qa-cib-usd');
 await go('history');await button(/^FX Conversion/).click();
 await p.getByLabel('Admin actions').check();await button('Delete entry').click();
 const confirm=p.getByRole('dialog',{name:'Delete budget entry'});
 const refund=confirm.getByText(/Bank Account: QA CIB/);await refund.click();
 await confirm.getByText(/Restore Foreign Storage Asset: QA USD CIB/).waitFor();
 await button(/Confirm & Delete/,confirm).click();await confirm.waitFor({state:'hidden'});await p.reload();
 const reversed=await snap();
 assert.equal(count(reversed,'qa-cib-usd'),100);assert.equal(count(reversed,'qa-hsbc-usd'),70);
 assert.deepEqual(reversed.accountBalances,base.accountBalances);assert.ok(!reversed.cashEntries.some(e=>e.conversionType==='fx-sale'));
 console.log('Same-currency holding transfer Undo and FX sale reversal restored the exact native holding and EGP bank balance, with reload.');
 await t.close();
}finally{await browser.close();}
