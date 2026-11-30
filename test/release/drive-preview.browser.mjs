import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const dist=process.env.BUDGET_DIST||new URL('../../dist',import.meta.url).pathname.replace(/\/$/,'');
const origin='http://127.0.0.1:12783';
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
try{
 for(const width of [390,1440]){
  const mobile=width===390;
  const context=await browser.newContext({viewport:{width,height:780},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});
  const outbound=[];
  await context.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.origin!==origin){outbound.push(u.hostname);return route.abort();}
   const path=u.pathname==='/'?'/index.html':u.pathname;
   const types={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webmanifest:'application/manifest+json'};
   try{return await route.fulfill({body:await readFile(dist+path),contentType:types[path.split('.').at(-1)]||'application/octet-stream'});}
   catch{return route.fulfill({status:404,body:'Not found'});}
  });
  const p=await context.newPage();
  await p.goto(origin+'/#/tools');
  await p.locator('#tools').waitFor();
  const drive=p.getByRole('button',{name:/Google Drive Configure or reconnect sync/});
  if(process.env.EXPECT_DRIVE==='off'){
   await p.getByText('Off in this isolated preview.',{exact:true}).waitFor();
   assert.equal(await drive.count(),0);
  }else{
   const errors=[];
   p.on('pageerror',e=>errors.push(e.message));
   const dialog=p.getByRole('dialog',{name:'Google Drive Cloud Sync'});
   async function assertNoBackdrop(dismiss){
    await p.locator('.gist-sync-dialog').waitFor({state:'detached',timeout:4000});
    assert.equal(await p.locator('dialog[open]').count(),0);
    assert.equal(await p.evaluate(()=>getComputedStyle(document.body,'::after').content),'none');
    assert.equal(new URL(p.url()).hash,'#/tools',dismiss+' should not navigate');
    assert.equal(await drive.isEnabled({timeout:4000}),true,dismiss+' should leave the page interactive');
   }
   for(const dismiss of ['outside','escape','close']){
    await drive.click();
    await dialog.getByRole('button',{name:'Sign in with Google to Sync Drive'}).waitFor();
    await p.waitForFunction(()=>document.querySelector('.gist-sync-dialog')?.matches(':modal'));
    assert.equal(await dialog.evaluate(e=>getComputedStyle(e,'::backdrop').backdropFilter),'none');
    assert.notEqual(await dialog.evaluate(e=>getComputedStyle(e,'::backdrop').backgroundColor),'rgba(0, 0, 0, 0)');
    assert.equal(await p.evaluate(()=>getComputedStyle(document.body,'::after').content),'none');
    if(dismiss==='outside'){
     const box=await dialog.boundingBox();
     assert.ok(box&&box.y>12,'Must have a visible outside area.');
     if(mobile)await p.touchscreen.tap(width/2,8);
     else await p.mouse.click(width/2,8);
    }else if(dismiss==='escape')await p.keyboard.press('Escape');
    else await dialog.getByRole('button',{name:'Close',exact:true}).click();
    await assertNoBackdrop(dismiss);
   }
   assert.deepEqual(errors,[]);
  }
  assert.deepEqual(outbound,[],'Opening the page or disconnected Drive settings must not contact external services.');
  console.log(`Private preview at ${width}px [${process.env.EXPECT_DRIVE||'on'}]: expected Drive controls and clean dismissal, no external requests or sign-in.`);
  await context.close();
 }
}finally{await browser.close();}
