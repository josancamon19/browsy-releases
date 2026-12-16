// Opt-in live compatibility check with Google's unmodified Reading Time sample.
// The exact sources are verified before launch and removed with the profile.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {until} from '../../scripts/cdp.mjs';
import {clickElement,focus,log,visit,withProfile} from './session.mjs';
import {publicTarget} from './public-host.mjs';

const commit='66dd459c998dada5c1b58766825042bb72db5a98';
const base='https://raw.githubusercontent.com/GoogleChrome/chrome-extensions-samples/'+commit+'/functional-samples/tutorial.reading-time/';
const hashes={
  'manifest.json':'d997a918388970e23d57850fb414540a6cf78520b97a8385a267ee1da6e3e222',
  'scripts/content.js':'63f22f422cc803215530a35d729983aa2b0feff005c58088adc31e3739e664eb',
  'images/icon-16.png':'57c2e0a95f3f98fe8c5ab1beae0147a89b4bebbd0816b519f9aa721fdc254ca2',
  'images/icon-32.png':'2165186ed47217c570c6d48b72310fb13ac72c2d85a847380a2046a2bbcf9edd',
  'images/icon-48.png':'c32764e0d059360ddfa4f27d181ca12b66c7aa093c877859d6e02b2fcc0c962a',
  'images/icon-128.png':'5c856279beb01888b2d4a1d7ff2cad753990cac245beebf443c7d39f1a0dd246'
};
const article='https://developer.chrome.com/docs/extensions/get-started/tutorial/scripts-on-every-tab';
const injected='[...document.querySelectorAll("article p.color-secondary-text.type--caption")].some(p=>p.checkVisibility() && /⏱.*[0-9]+ min read/.test(p.textContent))';
const toggle='('+function find(root) {
  for (const item of root.querySelectorAll('*')) {
    const shadow=item.shadowRoot;
    if(!shadow) continue;
    if (item.localName==='extensions-item' && shadow.querySelector('#name')?.textContent.trim()==='Reading time estimate') {
      return shadow.querySelector('#enableToggle');
    }
    const result=find(shadow);
    if (result) return result;
  }
}.toString()+')(document)';

async function load(tab,expected) {
  await visit(tab,article,'document.readyState==="complete" && !!document.querySelector("article h1")');
  if (expected) await until(()=>tab.evaluate(injected),'the extension badge');
  assert.equal(await tab.evaluate(injected),expected);
}

async function setEnabled(tab,enabled) {
  await visit(tab,'chrome://extensions/');
  await until(()=>tab.evaluate(toggle+'?.checkVisibility()'),'extension switch');
  assert.equal(await tab.evaluate(toggle+'.checked'),!enabled);
  await clickElement(tab,toggle,'the sample extension switch');
  await until(()=>tab.evaluate(toggle+'?.checked==='+enabled),'extension activation');
}

await withProfile(async({directory,start})=>{
  for (const url of [base,article]) {
    if (!await publicTarget('Reading Time',new URL(url).hostname)) return;
  }
  const extension=join(directory,'reading-time');
  for (const [path,hash] of Object.entries(hashes)) {
    const response=await fetch(base+path,{redirect:'error',signal:AbortSignal.timeout(18000)});
    assert.equal(response.status,200,'Download '+path);
    const data=Buffer.from(await response.arrayBuffer());
    assert.equal(createHash('sha256').update(data).digest('hex'),hash,'Unexpected source '+path);
    const local=join(extension,path);
    await mkdir(dirname(local),{recursive:true});
    await writeFile(local,data,{flag:'wx'});
  }
  const app=await start({extension});
  const tab=await app.page();
  await focus(tab);
  await load(tab,true);
  log('The hash-verified Google MV3 sample modified a live developer.chrome.com article');
  await setEnabled(tab,false);
  await load(tab,false);
  log('Disabling the sample in Extensions removed the reading time on a fresh navigation');
  await setEnabled(tab,true);
  await load(tab,true);
  log('Re-enabling the sample in Extensions restored its badge on the page');
  tab.close();
  const restart=await start({extension});
  const next=await restart.page(t=>t.url===article);
  await focus(next);
  await until(()=>next.evaluate(injected),'extension badge after relaunch');
  log('Restored tab ran the same unpacked sample after quitting and reopening the browser');
  next.close();
});
