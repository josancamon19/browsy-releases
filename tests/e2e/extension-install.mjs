// Drive the local developer flow with this repository's own tiny test
// extension. No Web Store download, real browser profile or external hosts.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {copyFile,mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {executable} from '../../scripts/agent.mjs';
import {until} from '../../scripts/cdp.mjs';
import {picker} from './picker.mjs';
import {binary,clickElement,fixture,focus,log,visit,withProfile} from './session.mjs';

assert.match(binary,/\/\.build\/migration\.[A-Za-z0-9]+\/Browsy Migration Tests\.app\/Contents\/MacOS\/Browsy$/);
const site=createServer((req,res)=>res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'})
  .end('<!doctype html><title>Extension check</title>Temporary local page'));

await fixture(site,origin=>withProfile(async({start,directory,stop})=>{
  const folder=join(directory,'local-extension');
  await mkdir(folder,{mode:0o700});
  const src=new URL('../extension/',import.meta.url);
  const manifest=JSON.parse(await readFile(new URL('manifest.json',src),'utf8'));
  manifest.permissions=['storage'];
  assert.deepEqual(manifest.host_permissions,['http://127.0.0.1/*']);
  await writeFile(join(folder,'manifest.json'),JSON.stringify(manifest));
  for(const file of ['fixture.js','worker.js']) await copyFile(new URL(file,src),join(folder,file));

  const toolbar='document.querySelector("extensions-manager")?.shadowRoot.querySelector("extensions-toolbar")?.shadowRoot';
  const mode=toolbar+'?.querySelector("#devMode")';
  const load=toolbar+'?.querySelector("#loadUnpacked")';
  const listed='[...document.querySelector("extensions-manager").shadowRoot.querySelector("extensions-item-list").shadowRoot.querySelectorAll("extensions-item")].some(e=>e.shadowRoot.querySelector("#name").textContent.trim()==="Browsy compatibility fixture" && e.shadowRoot.querySelector("#enableToggle").checked)';
  await picker(start,'chrome://extensions/',async manager=>{
    await until(()=>manager.evaluate(mode+'?.checkVisibility()'),'developer mode control');
    if(!await manager.evaluate(mode+'.checked')) await clickElement(manager,mode,'Developer mode');
    await until(()=>manager.evaluate(load+'?.checkVisibility()'),'Load unpacked');
    await clickElement(manager,load,'Load unpacked');
    await until(()=>manager.evaluate(listed),'local fixture registered and enabled');
  });
  const app=await start({binary:executable,url:origin});
  const tab=await app.page(t=>t.url===origin+'/');
  await focus(tab);
  await until(()=>tab.evaluate('document.documentElement.dataset.fixture==="1"'),'extension ran after manager restart');
  log('Load unpacked registered the local fixture and its service worker reported the first visit');
  tab.close();
  await stop();

  // No --extension and no test-only file picker. Chromium must start the
  // extension from its saved registration and restore its own storage.
  const release=await start({binary:executable});
  const page=await release.page(t=>t.url===origin+'/');
  await until(()=>page.evaluate('document.documentElement.dataset.fixture==="2"'),'extension restarted with stored count');
  await visit(page,'chrome://extensions/');
  await until(()=>page.evaluate(listed),'enabled extension persisted');
  log('Restarted without an extension flag and verified registration, content script, badge, messaging and stored count');
  page.close();
}));
