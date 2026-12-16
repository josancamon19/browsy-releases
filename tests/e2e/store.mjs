// Optional, attended check. The browser handles the Web Store install and
// permission prompts. No extension flags, button automation or personal data.
import assert from 'node:assert/strict';
import {access,readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {DevTools,until} from '../../scripts/cdp.mjs';
import {log,withProfile} from './session.mjs';

if(!process.argv.includes('--interactive')) throw Error('Run make e2e-store at the Mac.');
const id='ddkjiahejlhfcafbddmgiahcphecmpfh';
const listing='https://chromewebstore.google.com/detail/ublock-origin-lite/'+id;
const origin='chrome-extension://'+id+'/';
let profile;

async function inspect(app,url,check) {
  const control=await DevTools.connect(app.debug.webSocketDebuggerUrl);
  try {
    const {targetId}=await control.send('Target.createTarget',{url,background:true});
    const tab=await app.page(t=>t.id===targetId);
    try {
      await until(()=>tab.evaluate('location.href==='+JSON.stringify(url)+' && document.readyState==="complete"'),'browser page');
      return await check(tab);
    } finally {
      tab.close();
      await control.send('Target.closeTarget',{targetId});
    }
  } finally { control.close(); }
}

async function verify(app,manifest) {
  await inspect(app,'chrome://extensions/',async tab=>{
    const enabled='('+function enabled(id) {
      const list=document.querySelector('extensions-manager')?.shadowRoot.querySelector('extensions-item-list');
      return [...(list?.shadowRoot.querySelectorAll('extensions-item')??[])].some(e=>
        e.id===id && e.shadowRoot.querySelector('#name')?.textContent.trim()==='uBlock Origin Lite' &&
        e.shadowRoot.querySelector('#enableToggle')?.checked);
    }.toString()+')('+JSON.stringify(id)+')';
    await until(()=>tab.evaluate(enabled),'enabled uBlock Origin Lite in Extensions');
  });
  // An enabled switch alone doesn't tell us whether the engine loaded the
  // filters. Read the public Chrome API on the package's own options page.
  const options=new URL(manifest.options_ui?.page??manifest.options_page,origin).href;
  assert.ok(options.startsWith(origin));
  return inspect(app,options,async tab=>{
    assert.equal(await tab.evaluate('chrome.runtime.id'),id);
    assert.equal(await tab.evaluate('chrome.runtime.getManifest().version'),manifest.version);
    return until(()=>tab.evaluate('chrome.declarativeNetRequest.getEnabledRulesets().then(r=>r.length)'),'active extension filters');
  });
}

await withProfile(async({directory,start})=>{
  profile=directory;
  const folder=join(directory,'Default','Extensions',id);
  const app=await start({url:listing});
  await assert.rejects(access(folder),{code:'ENOENT'});
  const store=await app.page(t=>t.url.startsWith(listing));
  try {
    await until(()=>store.evaluate('document.title.includes("uBlock Origin Lite") && document.body.innerText.includes("Raymond Hill (gorhill)")'),'expected store listing',25000);
  } finally { store.close(); }
  console.log('In the Agent window, review uBlock Origin Lite by Raymond Hill (gorhill) and approve the Web Store install to continue. The temporary profile will be removed.');
  const manifest=await until(async()=>{
    const version=(await readdir(folder)).find(name=>/^\d[\d.]*_\d+$/.test(name));
    if (version) return JSON.parse(await readFile(join(folder,version,'manifest.json'),'utf8'));
  },'a manually approved Web Store install',240000);
  assert.equal(manifest.manifest_version,3);
  const count=await verify(app,manifest);
  log('Web Store installed and enabled uBlock Origin Lite '+manifest.version+' with '+count+' active rulesets');
  const restarted=await start();
  const restored=await verify(restarted,manifest);
  log('After restart the same Web Store extension was enabled with '+restored+' active rulesets');
});
await assert.rejects(access(profile),{code:'ENOENT'});
log('Removed the entire temporary Web Store test profile');
