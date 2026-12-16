import assert from 'node:assert/strict';
import {cp,copyFile,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {until} from '../../scripts/cdp.mjs';
import {binary,click,enter,fixture,focus,log,visit,withProfile} from './session.mjs';

const interactive=process.argv.includes('--interactive');
const future=Math.floor(Date.now()/1000)+3600;
const files={
  'example.json':JSON.stringify([
    {domain:'127.0.0.1',path:'/private',httpOnly:true,name:'browsy_color',value:'teal',expirationDate:future},
    {domain:'localhost',name:'browsy_skip',value:'excluded',expirationDate:future},
    {domain:'127.0.0.1',name:'browsy_expired',value:'expired',expirationDate:1}
  ]),
  'example.txt':['# Netscape HTTP Cookie File',
    ['127.0.0.1','FALSE','/','FALSE',future,'browsy_style','compact'].join('\t'),
    ['localhost','FALSE','/','FALSE','','browsy_skip','excluded'].join('\t'),
    ['127.0.0.1','FALSE','/','FALSE',1,'browsy_expired','expired'].join('\t')].join('\r\n')
};

async function chooseFile(tab,path) {
  let chooser;
  const previous=tab.onEvent;
  tab.onEvent=packet=>{
    previous(packet);
    if (packet.method==='Page.fileChooserOpened') chooser=packet.params;
  };
  await tab.send('Page.enable');
  await tab.send('Page.setInterceptFileChooserDialog',{enabled:true});
  try {
    await click(tab,'#choose');
    await until(()=>chooser?.backendNodeId,'file picker');
    assert.equal(chooser.mode,'selectSingle');
    await tab.send('DOM.setFileInputFiles',{backendNodeId:chooser.backendNodeId,files:[path]});
  } finally {
    tab.onEvent=previous;
    await tab.send('Page.setInterceptFileChooserDialog',{enabled:false});
  }
  await until(()=>tab.evaluate('!document.querySelector("#review").hidden'),'site review');
}

async function keyboardPaging(tab,first,second) {
  async function space() {
    for (const type of ['rawKeyDown','keyUp']) {
      await tab.send('Input.dispatchKeyEvent',{type,key:' ',code:'Space',windowsVirtualKeyCode:32});
    }
  }
  const state=()=>tab.evaluate(`[
    document.activeElement===document.querySelector('#sites input'),
    document.querySelector('#sites input').value,
    [...document.querySelectorAll('#sites input:checked')].map(box=>box.value),
    document.querySelector('#count').textContent
  ]`);
  // Both pages have one cookie for their first site. Keep the site on the
  // other page selected while toggling only the newly focused checkbox.
  for (const [button,press,site,selected,count] of [
    ['next',enter,second,false,0],['previous',space,first,false,1],
    ['next',space,second,true,2],['previous',enter,first,true,1],
  ]) {
    await tab.evaluate(`document.getElementById('${button}').focus()`);
    await press(tab);
    assert.deepEqual(await state(),[true,site,selected?[site]:[],count+' of 2403 cookies'],
      button+' should focus the first site and keep prior selections');
    await space();
    assert.deepEqual(await state(),[true,site,selected?[]:[site],(count+(selected?-1:1))+' of 2403 cookies'],
      'Space should toggle only the focused site');
  }
  log('Paged both ways with Enter and Space, kept selections and toggled one site at a time');
}

async function reviewLargeExport(tab,directory) {
  const path=join(directory,'many-sites.json');
  const domains=Array.from({length:2400},(_,i)=>'repo-'+String(i).padStart(4,'0')+'.invalid');
  domains.push('mail.project.invalid','mail.project.invalid','docs.project.invalid');
  await writeFile(path,JSON.stringify(domains.map((domain,i)=>({
    domain,name:'sample'+i,value:'example-hidden-value',expirationDate:future
  }))),{mode:0o600,flag:'wx'});
  try {
    await chooseFile(tab,path);
    const rendered=await tab.evaluate('document.querySelectorAll("#sites input").length');
    assert.ok(rendered>0 && rendered<=100,'Created controls for '+rendered+' sites at once');
    assert.equal(await tab.evaluate('document.body.innerText.includes("example-hidden-value")'),false);
    const sorted=[...new Set(domains)].sort();
    await keyboardPaging(tab,sorted[0],sorted[rendered]);
    const top=await tab.evaluate('document.querySelector("#next").scrollIntoView({block:"center",behavior:"instant"});scrollY');
    await click(tab,'#next');
    assert.ok(await tab.evaluate('!document.querySelector("#sites").contains(document.activeElement)'));
    assert.ok(Math.abs(await tab.evaluate('scrollY')-top)<=1,'Clicking Next moved the page away from the pointer');
    const marked=await tab.evaluate('document.querySelector("#sites input").value');
    await click(tab,'#sites input');
    await click(tab,'#previous');
    await click(tab,'#next');
    assert.deepEqual(await tab.evaluate('[document.querySelector("#sites input").value,document.querySelector("#sites input").checked]'),[marked,true]);
    await click(tab,'#filter');
    await tab.send('Input.insertText',{text:'PROJECT.'});
    assert.deepEqual(await tab.evaluate('[...document.querySelectorAll("#sites input")].map(i=>i.value)'),
      ['docs.project.invalid','mail.project.invalid']);
    await click(tab,'#all');
    assert.deepEqual(await tab.evaluate(`[
      document.querySelector('#count').textContent,document.querySelector('#outside').innerText,
      document.querySelector('#next').getClientRects().length,document.querySelector('#all').checked]`),
      ['4 of 2403 cookies','1 selected site outside this filter',0,true]);
    await click(tab,'#all');
    await click(tab,'#filter');
    await tab.send('Input.insertText',{text:'nomatch'});
    assert.deepEqual(await tab.evaluate(`[document.querySelector('#all').disabled,
      document.querySelector('#count').textContent, document.querySelector('#sites').innerText]`),
      [true,'1 of 2403 cookies','No matching sites']);
    await click(tab,'#cancel');
    assert.ok(await tab.evaluate(`document.querySelector('#review').hidden && !document.querySelector('#filter').value &&
      !document.querySelector('#sites').childElementCount && !document.querySelector('#file').files.length`));
    assert.ok(await tab.evaluate('chrome.permissions.getAll().then(p=>!p.permissions.includes("cookies")&&!p.origins.length)'));
    log('Reviewed 2,402 generated sites with paging, filtered selection, hidden counts and cancel without access');
  } finally {await rm(path);}
}

async function choose(tab,path) {
  await chooseFile(tab,path);
  assert.equal(await tab.evaluate('document.querySelectorAll("#sites input").length'),2);
  assert.ok(await tab.evaluate('document.querySelector("#filter").hidden && document.querySelector("#next").getClientRects().length===0'));
  assert.deepEqual(await tab.evaluate('['+
    'document.querySelector("#count").textContent,document.querySelector("#status").textContent,'+
    'document.querySelector("#import").disabled,document.querySelector("#all").checked,'+
    '/teal|compact|excluded/.test(document.querySelector("#sites").innerText)]'),
    ['0 of 2 cookies','Skipped 1 expired or unsupported entry.',true,false,false]);
  await click(tab,'#sites input[value="127.0.0.1"]');
  assert.deepEqual(await tab.evaluate('[document.querySelector("#count").textContent,document.querySelector("#all").indeterminate,document.querySelector("#import").disabled]'),['1 of 2 cookies',true,false]);
}

async function transfer(tab,paths,bundled) {
  await until(()=>tab.evaluate('!!document.querySelector("#choose")?.onclick'),'import page initialization');
  const noAccess=()=>tab.evaluate('chrome.permissions.getAll().then(p=>!p.permissions.includes("cookies")&&!p.origins.length)');
  for (const path of paths) {
    if (bundled) assert.ok(await noAccess());
    await choose(tab,path);
    if (bundled && !interactive) {
      await click(tab,'#cancel');
      assert.ok(await noAccess());
      assert.ok(await tab.evaluate('document.querySelector("#review").hidden && !document.querySelector("#file").files.length'));
      continue;
    }
    if (!bundled) {
      await tab.evaluate('delete document.body.dataset.requested;delete document.body.dataset.released');
    } else {
      console.log('The temporary browser will ask to import a test cookie for 127.0.0.1. Respond in its permission dialog.');
    }
    await click(tab,'#import');
    const message=await until(()=>tab.evaluate('document.querySelector("#choose").disabled ? null : document.querySelector("#status").textContent'),'permission decision and cookie write',bundled?120000:8000);
    assert.equal(message,'Imported 1 cookie.');
    if (bundled) assert.ok(await noAccess());
    else assert.deepEqual(await tab.evaluate('[document.body.dataset.requested,document.body.dataset.released]'),['loopback','loopback']);
    assert.ok(await tab.evaluate('document.querySelector("#review").hidden && !document.querySelector("#file").files.length'));
  }
}

// A real HTTP request is the oracle. The page only receives booleans for
// our known test markers, never a raw cookie header.
const server=createServer((req,res)=>{
  const markers=new Set((req.headers.cookie||'').split('; '));
  const flags=['browsy_color=teal','browsy_style=compact','browsy_skip=excluded','browsy_expired=expired'].map(s=>markers.has(s));
  res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});
  res.end('<!doctype html><title>Local migration test</title><output>'+JSON.stringify(flags)+'</output>');
});
async function verify(tab,origin,expected=true) {
  for (const [url,color,style] of [[origin+'/private/page',expected,expected],[origin+'/outside',false,expected],[origin.replace('127.0.0.1','localhost')+'/',false,false]]) {
    await visit(tab,url);
    assert.deepEqual(await tab.evaluate('JSON.parse(document.querySelector("output").textContent)'),[color,style,false,false]);
    assert.equal(await tab.evaluate('document.cookie.includes("browsy_color")'),false);
  }
}

await fixture(server,origin=>withProfile(async({directory,start,stop})=>{
  const paths=[];
  for (const [name,contents] of Object.entries(files)) {
    const path=join(directory,name);
    await writeFile(path,contents,{mode:0o600,flag:'wx'});
    paths.push(path);
  }
  let extension;
  if (!interactive) {
    extension=join(directory,'loopback');
    await cp(new URL('../extension/',import.meta.url),extension,{recursive:true});
    const packaged=join(binary,'..','..','Resources','Browsy');
    for (const file of ['import.html','import.js','base.css','import.css','mark.svg']) {
      await copyFile(join(packaged,file),join(extension,file));
    }
    await copyFile(join(packaged,'cookies.js'),join(extension,'production-cookies.js'));
    await copyFile(new URL('loopback-permission.js',import.meta.url),join(extension,'cookies.js'));
  }
  const session=await start({extension});
  const tab=await session.page();
  await focus(tab);
  await click(tab,'a[href="import.html"]');
  if (!interactive) {
    await until(()=>tab.evaluate('!!document.querySelector("#choose")?.onclick'),'import page');
    await reviewLargeExport(tab,directory);
  }
  await transfer(tab,paths,true);
  if (!interactive) {
    await verify(tab,origin,false);
    log('Bundled importer reviewed real JSON and Netscape files, hid values and canceled without access or writes');
    await visit(tab,origin);
    const page=await until(()=>tab.evaluate('document.documentElement.dataset.testURL'),'loopback test extension');
    assert.match(page,/^chrome-extension:\/\/[a-p]{32}\/import-test.html$/);
    await visit(tab,page.replace('import-test.html','import.html'));
    await transfer(tab,paths,false);
    log('The same UI and writer imported both formats with a test permission adapter scoped to loopback');
    const sessionFile=join(directory,'session.txt');
    await writeFile(sessionFile,[
      ['127.0.0.1','FALSE','/','FALSE','','browsy_session','temporary'].join('\t'),
      ['localhost','FALSE','/','FALSE','','browsy_skip','excluded'].join('\t'),
      ['127.0.0.1','FALSE','/','FALSE',1,'browsy_expired','expired'].join('\t'),
    ].join('\n'),{mode:0o600,flag:'wx'});
    await transfer(tab,[sessionFile],false);
    assert.equal(await tab.evaluate('document.body.dataset.session'),'true');
    await rm(sessionFile);
    log('Chromium accepted a blank Netscape expiry as a session cookie');
  } else {
    log('Both imports completed via the native permission dialog and the actual optional grants were released');
  }
  await verify(tab,origin);
  log('Server received both selected cookies with the correct path and HttpOnly restrictions and no skipped entries');
  tab.close();
  await stop();
  for (const path of paths) await rm(path);
  if (extension) await rm(extension,{recursive:true});
  const restored=await start({url:origin});
  const next=await restored.page(t=>t.url.startsWith(origin));
  await verify(next,origin);
  log('Cookie behavior persisted after deleting the exports and restarting without the test extension');
  next.close();
}));
