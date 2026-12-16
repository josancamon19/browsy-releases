// Opt-in check driven by Browsy's actual AppKit controls in one disposable
// window. At most two websites and the start page are open at the same time.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFile,writeFile,rename,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {DevTools,until} from '../../scripts/cdp.mjs';
import {sample,cpu,footprint} from '../processes.mjs';
import {binary,focus,home as toolsURL,log,withProfile} from './session.mjs';
import {publicTarget} from './public-host.mjs';

assert.match(binary,/\/\.build\/buttons\.[A-Za-z0-9]+\/Browsy Site Tests\.app\/Contents\/MacOS\/Browsy$/);

async function local(port,test) {
  const servers=[];
  try {
    // Reserve both loopback hosts. Never visit an existing development server.
    for (const host of ['127.0.0.1','::1']) {
      const server=createServer((req,res)=>res.writeHead(200,{'Content-Type':'text/html'}).end('<title>Test server '+port+'</title><h1>Test</h1>'));
      server.listen({host,port,exclusive:true,ipv6Only:true});
      try {await once(server,'listening');}
      catch(error) {
        if (error.code!=='EADDRINUSE') throw error;
        console.warn('SKIP localhost:'+port+' is already in use');
        return;
      }
      servers.push(server);
    }
    await test();
  } finally { for (const server of servers) {server.close();server.closeAllConnections();} }
}

await withProfile(async({start,directory})=>{
  let app=await start();
  let startPage=await app.page();
  let index=0;
  const press=async name=>{
    const file=join(directory,'button-'+index++);
    await writeFile(file+'.tmp',name,{flag:'wx'});
    await rename(file+'.tmp',file);
    const report=await until(async()=>JSON.parse(await readFile(file+'.json','utf8')),name+' AppKit click',6500)
      .catch(async error=>{
        const state=await readFile(file+'.status','utf8').catch(()=>'no button report');
        throw Error(error.message+' ('+state+')');
      });
    assert.ok(report.active>0 && report.tabs<=3,'Unexpected tab count for '+name);
    // A restored test process starts at button zero. Never replay old clicks.
    await rm(file);
    await rm(file+'.json');
    return report;
  };
  async function open(name,hosts,check) {
    const old=new Set((await app.pages()).map(p=>p.id));
    const when=performance.now();
    const report=await press(name);
    assert.equal(report.tabs,old.size+1,'Open one tab for '+name);
    const page=await app.page(t=>!old.has(t.id));
    await focus(page);
    const loaded=await until(async()=>{
      const state=await page.evaluate('({gate:/just a moment|verify you are human|security verification|checking your browser/i.test(document.title+" "+document.body?.innerText.slice(0,200)),host:location.host,ok:document.readyState!=="loading" && !!('+check+')})');
      if (state.gate || (hosts.includes(state.host)&&state.ok)) return state;
    },'load '+name+' from the sidebar',20000);
    if (loaded.gate) console.warn('SKIP',name,'requires a human check');
    else log(name+' opened '+loaded.host+' from the sidebar in '+Math.round(performance.now()-when)+' ms');
    return {name,page,active:report.active,loaded:!loaded.gate};
  }
  async function select(item) {
    const before=(await app.pages()).length;
    const report=await press(item.name);
    assert.equal(report.tabs,before,'Reused the open '+item.name+' tab');
    assert.equal(report.active,item.active,'Selected '+item.name);
  }
  async function openSite(name,hosts,check) {
    if (!await publicTarget(name,hosts[0])) return null;
    return open(name,hosts,check);
  }
  async function close(item) {
    if (!item) return;
    const before=(await app.pages()).length;
    await item.page.send('Page.close');
    item.page.close();
    await until(async()=>(await app.pages()).length===before-1,'close '+item.name);
  }
  await until(()=>startPage.evaluate('!!document.querySelector("form[role=search]")'),'start page');
  let home=await press('Start Page');
  assert.equal(home.tabs,1);
  for (const name of ['Downloads','History','Extensions']) {
    const route=name.toLowerCase();
    const item=await open(name,[route],'document.querySelector("'+route+'-manager,history-app")');
    await select(item);
    const query=name==='Extensions'?'?id='+new URL(toolsURL).hostname:'?q=fixture';
    await item.page.send('Page.navigate',{url:'chrome://'+route+'/'+query});
    await until(()=>item.page.evaluate('location.search==='+JSON.stringify(query)+' && document.readyState==="complete"'),name+' subpage');
    await select({name:'Start Page',active:home.active});
    await select(item);
    assert.equal(await item.page.evaluate('location.search'),query,name+' preserved the previous view');
    await close(item);
  }
  log('Footer buttons reused open manager pages and kept searches and extension details');
  for (const port of [3000,5173]) {
    await local(port,async()=>{
      const name='localhost:'+port;
      const item=await open(name,[name],'document.title==="Test server '+port+'"');
      await select(item);
      const path='/workspace/project?pane=editor#file';
      await item.page.evaluate('sessionStorage.draft="unsaved";history.pushState(null,"",'+JSON.stringify(path)+')');
      await select({name:'Start Page',active:home.active});
      await select(item);
      startPage.close();
      item.page.close();
      app=await start();
      index=0;
      const editor='http://'+name+path;
      item.page=await app.page(t=>t.url===editor);
      await until(()=>item.page.evaluate('document.readyState==="complete" && sessionStorage.draft==="unsaved"'),'restored editor');
      startPage=await app.page(t=>t.url.includes('newtab'));
      home=await press('Start Page');
      assert.equal(home.tabs,2);
      const selected=await press(name);
      assert.equal(selected.tabs,2,'The shortcut should reuse the restored editor on '+name);
      assert.notEqual(selected.active,home.active);
      assert.deepEqual(await item.page.evaluate('[location.href,sessionStorage.draft]'),[editor,'unsaved']);
      log(name+' returned to the same project and draft after a restart');
      await close(item);
    });
  }
  if (process.argv.includes('--local-only')) return;
  await close(await openSite('GitHub',['github.com'],'document.querySelector("main")'));
  const google=[];
  for(const [name,hosts,control] of [
    ['Gmail',['mail.google.com','accounts.google.com'],'document.querySelector("#identifierId,input[type=email]")'],
    ['Calendar',['calendar.google.com','accounts.google.com','workspace.google.com'],'document.querySelector("#identifierId,a[href^=\\"https://accounts.google.com/ServiceLogin\\"]")']
  ]) {
    const item=await openSite(name,hosts,control);
    if(!item?.loaded) {
      await close(item);
      continue;
    }
    await select({name:'Start Page',active:home.active});
    await select(item);
    log(name+' reused its redirected tab without creating a duplicate');
    google.push({...item,hosts,control});
  }
  if(google.length) {
    // Both services can finish at accounts.google.com. After a restart
    // each pin must reveal its own document, even when the host is shared.
    startPage.close();
    for(const item of google) item.page.close();
    app=await start();
    index=0;
    startPage=await app.page(t=>t.url.includes('newtab'));
    const count=1+google.length;
    await until(async()=>(await app.pages()).length===count,'restored Google pages');
    home=await press('Start Page');
    assert.equal(home.tabs,count);
    const seen=new Set([home.active]);
    for(const item of google) {
      const {name,hosts,control}=item;
      const selected=await press(name);
      assert.equal(selected.tabs,count,name+' opened a duplicate after restart');
      assert.ok(!seen.has(selected.active),name+' selected a different service');
      seen.add(selected.active);
      item.active=selected.active;
      item.page=await app.page(t=>{
        const target=new URL(t.url);
        return hosts.includes(target.hostname) && (target.hostname!=='accounts.google.com' ||
          target.searchParams.get('service')===(name==='Gmail'?'mail':'cl'));
      });
      await until(()=>item.page.evaluate('!document.hidden && document.readyState==="complete" && !!('+control+')'),
        'visible restored '+name+' sign-in');
      log('After restart, '+name+' selected its own sign-in page without adding a tab');
    }
    for(const item of google) await close(item);
  }
  const chat=await openSite('ChatGPT',['chatgpt.com'],'document.querySelector("textarea[name=prompt],#prompt-textarea,[contenteditable=true]")');
  const claude=await openSite('Claude',['claude.ai','www.claude.ai'],'document.querySelector("input[type=email],[contenteditable=true]")');
  if (chat?.loaded && claude?.loaded) {
    await select(chat);
    await select(claude);
    await select({name:'Start Page',active:home.active});
    log('Switched between both chat favorites and the start page without duplicating any tab');
    await chat.page.send('Emulation.setFocusEmulationEnabled',{enabled:false});
    await claude.page.send('Emulation.setFocusEmulationEnabled',{enabled:false});
    await select(chat);
    // Stop checking for native test inputs before measuring the idle window.
    await writeFile(join(directory,'button-'+index),'stop',{flag:'wx'});
    const browser=await DevTools.connect(app.debug.webSocketDebuggerUrl);
    try {
      await pause(15000);
      const before=await sample(browser);
      const start=performance.now();
      await pause(10000);
      const after=await sample(browser);
      console.log('Start page, ChatGPT and Claude signed out — '+footprint(after));
      cpu('Settled sample',before,after,(performance.now()-start)/1000);
      console.log('Foreground chat page visibility — '+await chat.page.evaluate('document.visibilityState'));
    } finally {browser.close();}
  }
  await close(claude);
  await close(chat);
  assert.equal((await app.pages()).length,1);
  startPage.close();
});
