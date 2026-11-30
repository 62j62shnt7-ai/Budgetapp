// Run against a freshly built static bundle. BUDGET_PREVIEW_ROOT can point to a preview build.
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium,devices} from 'playwright';
const root=process.env.BUDGET_PREVIEW_ROOT ?? 'dist';
const mime={js:'text/javascript',html:'text/html',css:'text/css',svg:'image/svg+xml',json:'application/json',webmanifest:'application/manifest+json'};
const server=http.createServer(async (req,res)=>{
 const p=new URL(req.url,'http://localhost').pathname;
 const file=p==='/'?'index.html':p.replace(/^\//,'');
 try{
  if(!/^[\w./-]+$/.test(file)||file.includes('..'))throw Error('bad path');
  const bytes=await readFile(join(root,file));
  res.writeHead(200,{'Content-Type':mime[file.split('.').at(-1)]??'application/octet-stream'}).end(bytes);
 }catch{res.writeHead(404).end();}
});
await new Promise((ok,no)=>server.once('error',no).listen(0,'127.0.0.1',ok));
const url='http://127.0.0.1:'+server.address().port;
const fixture={app:'budget-control',version:'2.0',data:{cashEntries:[],accountBalances:{cib:{name:'Sample Checking',balance:100.35,maturityDay:15},hsbc:{name:'Sample Savings',balance:200.1,maturityDay:30}}}};
let browser,exported;
const failures=[];
async function scenario(name,opts,prior){
 const ctx=await browser.newContext({...opts,acceptDownloads:true});
 await ctx.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort());
 const p=await ctx.newPage();p.setDefaultTimeout(7000);
 p.on('pageerror',e=>failures.push(e.message));
 const openAccounts=async()=>{
   if (opts.isMobile) {
     await p.getByRole('button',{name:'More views',exact:true}).click();
     await p.getByRole('dialog').getByRole('button',{name:'Accounts',exact:true}).click();
   } else await p.locator('button[data-view=accounts]').click();
   await p.getByRole('heading',{name:'Quick Transfer'}).waitFor();
 };
 const openData=async()=>{
   if(await p.locator('#openDataToolsBtn').isVisible()) await p.locator('#openDataToolsBtn').click();
   else {
     await p.getByRole('button',{name:'More views'}).click();
     await p.getByRole('button',{name:/Manage Data & Backups/}).click();
   }
   await p.getByRole('heading',{name:'Data Backup & System Tools'}).waitFor();
 };
 const restore=async(value)=>{
   await openData();
   await p.locator('#dataToolsDialog input[type=file]').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});
   await p.getByRole('button',{name:'Restore backup',exact:true}).click();
   await p.locator('#dataToolsDialog').waitFor({state:'hidden'});
 };
 const check=async(a,b)=>{
   for(const [account,amount] of [['Checking',a],['Savings',b]]){
     const f=p.getByLabel('Sample '+ account+' balance in EGP',{exact:true});
     await f.waitFor();
     assert.equal(Math.round(Number(await f.inputValue())*100),Math.round(amount*100));
   }
 };
 const history=p.locator('details').filter({has:p.getByText('Transfer history',{exact:true})});
 const rows=history.locator('li');
 const reverse=history.getByRole('button',{name:'Reverse',exact:true});
 const showHistory=async()=>{
   if(!await history.getAttribute('open').then(x=>x!==null))await history.locator('summary').click();
 };
 await p.goto(url);
 await p.locator('#viewTitle').waitFor();
 await restore(prior??fixture);
 await openAccounts();
 await check(100.35,200.1);
 if(prior){
   await showHistory(); assert.equal(await rows.count(),2); assert.equal(await reverse.count(),0);
 }else{
   await p.getByLabel('From Account').selectOption('cib');
   await p.getByLabel('To Account').selectOption('hsbc');
   await p.getByLabel('Amount (EGP)').fill('1.23');
   await p.getByRole('button',{name:'Transfer EGP Funds'}).click();
   await p.getByText(/Successfully transferred/).waitFor();
   await check(99.12,201.33);
   await showHistory();
   assert.equal(await rows.count(),1);
   assert.match(await rows.first().innerText(),/Sample Checking.*Sample Savings.*1\.23 EGP/s);
   await p.reload();
   await openAccounts();
   await check(99.12,201.33);
   await showHistory();
   assert.equal(await rows.count(),1);
   await reverse.click();
   await p.getByRole('button',{name:'Record reversal',exact:true}).click();
   await p.getByText('Transfer reversal saved.',{exact:true}).waitFor();
   await check(100.35,200.1);
   assert.equal(await rows.count(),2);
   assert.equal(await reverse.count(),0);
   await p.reload();
   await openAccounts();
   await check(100.35,200.1);
   await showHistory();
   assert.equal(await rows.count(),2);
   assert.equal(await reverse.count(),0);
   assert.match(await history.innerText(),/\(reversal\)/);
   assert.match(await history.innerText(),/\(reversed\)/);
   await openData();
   const promise=p.waitForEvent('download');
   await p.getByRole('button',{name:'Export Backup (JSON)',exact:true}).click();
   const download=await promise;
   exported=JSON.parse(await readFile(await download.path(),'utf8'));
   const a=exported.data.accountBalances;
   assert.equal(a.cib.balance,100.35);
   assert.equal(a.hsbc.balance,200.1);
   assert.equal(a.cib.transfers[0].amount,1.23);
   assert.equal(a.hsbc.transfers[0].reversalOf,a.cib.transfers[0].id);
 }
 await ctx.close();
 console.log('PASS:',name);
}
try{
 browser=await chromium.launch({headless:true,...(process.env.BUDGET_CHROMIUM_PATH ? {executablePath:process.env.BUDGET_CHROMIUM_PATH} : {})});
 await scenario('Desktop Chromium: import, fractional transfer, reload, reversal, second reload and journal export',{viewport:{width:1440,height:900}});
 await scenario('Fresh desktop profile restores exported balances and journal',{viewport:{width:1440,height:900}},exported);
 await scenario('iPhone-size Chromium emulation: same transfer round trip and journal export',devices['iPhone 13']);
 assert.deepEqual(failures,[]);
}catch(e){console.error(e);process.exitCode=1;}finally{await browser?.close();server.close();}
