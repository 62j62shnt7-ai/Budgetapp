import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium} from 'playwright';

const prior=process.env.PRIOR_DIST;
assert.ok(prior,'Set PRIOR_DIST to the preceding approved build');
let source=prior;
const types={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webmanifest:'application/manifest+json'};
const server=createServer(async(req,res)=>{
 const pathname=new URL(req.url,'http://localhost').pathname;
 const path=pathname==='/'?'/index.html':pathname;
 if(!/^\/[a-zA-Z0-9_./-]+$/.test(path)||path.includes('..'))return res.writeHead(404).end();
 try{res.writeHead(200,{'content-type':types[path.split('.').at(-1)]??'application/octet-stream','cache-control':'no-store'}).end(await readFile(source+path));}
 catch{if(!res.headersSent)res.writeHead(404);res.end();}
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/tmp/chromium'});
try{
 const context=await browser.newContext({viewport:{width:390,height:844},acceptDownloads:true});
 await context.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 const p=await context.newPage();
 await p.goto(origin+'/#/accounts');
 await p.locator('#accounts').waitFor();
 const backup=p.getByRole('button',{name:'Backup',exact:true});
 const dialog=p.locator('#dataToolsDialog');
 const open=async()=>{
  for(const b of await p.getByRole('button',{name:'Dismiss notification'}).all())if(await b.isVisible())await b.click();
  await backup.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await backup.click();await dialog.waitFor();
 };
 await open();
 const data={app:'budget-control',version:'2.3',data:{accountBalances:{cib:{name:'Offline QA CIB',balance:245.22,maturityDay:15}},cashEntries:[]}};
 await dialog.locator('input[type=file]').first().setInputFiles({name:'offline-qa.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
 await p.getByRole('button',{name:'Restore backup',exact:true}).click();
 await dialog.waitFor({state:'hidden'});
 const exportState=async()=>{
  await open();const d=p.waitForEvent('download');await dialog.getByRole('button',{name:'Export Backup (JSON)',exact:true}).click();
  const out=JSON.parse(await readFile(await(await d).path(),'utf8')).data;
  await dialog.getByRole('button',{name:'Close',exact:true}).first().click();await dialog.waitFor({state:'hidden'});return out;
 };
 const initial=await exportState();
 await p.waitForFunction(()=>navigator.serviceWorker.controller);
 const before=await p.evaluate(()=>caches.keys());
 source=resolve('dist');
 await p.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();await r.update();});
 await p.waitForFunction(async old=>{const keys=await caches.keys();return keys.some(k=>!old.includes(k))&&old.every(k=>!keys.includes(k));},before);
 await p.reload();
 await p.locator('#accounts').waitFor();
 assert.deepEqual(await exportState(),initial);
 await context.setOffline(true);
 await p.reload();
 assert.equal(await p.locator('#totalOpeningBalance').textContent(),'245.22 EGP');
 assert.deepEqual(await exportState(),initial);
 await context.close();
 console.log('Online update from prior Daily, cached reload offline, same balances and complete export.');
}finally{await browser.close();server.close();}
