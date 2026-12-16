// Real Chromium in a disposable profile. All test pages and account data are local.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {cp,copyFile,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {launch,temporaryProfile} from '../scripts/agent.mjs';
import {binary} from './e2e/session.mjs';
import {DevTools,until} from '../scripts/cdp.mjs';
import {checkProtection,checkThirdParty,serveCookieFixture} from './protection.mjs';

const testSource = fileURLToPath(new URL('extension/', import.meta.url));
const fixture = createServer((req,res) => {
  res.setHeader('Cache-Control','no-store');
  if(serveCookieFixture(req,res)) return;
  if (req.url === '/file') {
    res.writeHead(200,{'Content-Type':'text/plain','Content-Disposition':'attachment; filename="local.txt"'}).end('downloaded');
    return;
  }
  if (req.url === '/count') {
    res.writeHead(200,{'Content-Type':'application/json'}).end('{"count":42}');
    return;
  }
  if (req.url === '/worker.js') {
    res.writeHead(200,{'Content-Type':'application/javascript'}).end('postMessage(6 * 7)');
    return;
  }
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
  res.end(`<!doctype html><title>Browsy fixture</title>
    <style>body{display:grid}#card{width:190px;height:33px;display:flex}</style>
    <button id="card">Run</button><a href="/second">Next</a><canvas width="8" height="8"></canvas>
    <script>
      const card = document.getElementById('card');
      card.onclick = async () => card.textContent = (await (await fetch('/count')).json()).count;
      new Worker('/worker.js').onmessage = event => window.answer = event.data;
      const ctx = document.querySelector('canvas').getContext('2d');
      ctx.fillStyle='#227733';ctx.fillRect(0,0,8,8);
      console.log('fixture ready');
    </script>`);
});
fixture.listen(0,'127.0.0.1');
await once(fixture,'listening');
const origin='http://127.0.0.1:'+fixture.address().port;
const directory=await temporaryProfile();
const extension=join(directory,'local-fixture');
let instance;
const log = message => console.log('✓ '+message);

async function navigate(page,url,check='document.readyState==="complete"') {
  const nav=await page.send('Page.navigate',{url});
  assert.equal(nav.errorText,undefined);
  await until(()=>page.evaluate('location.href === '+JSON.stringify(url)+' && ('+check+')'),url);
}

async function submitAddress(page,text) {
  await page.evaluate(`(()=>{
    const form=document.forms[0], input=form.elements.query;
    input.value=${JSON.stringify(text)};
    input.dispatchEvent(new Event("input"));
    if (form.querySelector("button").disabled) throw Error("Go is disabled");
    form.requestSubmit();
  })()`);
}

// Capture the actual destination before Chromium sends anything. Responding
// with 204 keeps the current new tab in place for the next navigation.
async function captureAddress(page,query,submit=submitAddress) {
  const previous=page.onEvent;
  const result=Promise.withResolvers();
  page.onEvent=packet=>{
    previous(packet);
    if(packet.method!=='Fetch.requestPaused') return;
    const {request,requestId}=packet.params;
    page.send('Fetch.fulfillRequest',{requestId,responseCode:204})
      .then(()=>result.resolve(request),result.reject);
  };
  try {
    await page.send('Fetch.enable',{patterns:[{urlPattern:'*',resourceType:'Document',requestStage:'Request'}]});
    await submit(page,query);
    const timeout=once(AbortSignal.timeout(5000),'abort').then(()=>{throw Error('No navigation request')});
    const req=await Promise.race([result.promise,timeout]);
    assert.equal(req.method,'GET');
    return new URL(req.url);
  } finally {
    page.onEvent=previous;
    await page.send('Fetch.disable');
  }
}

async function checkSearch(page,submit=submitAddress,query='Rust & C++ 日本語') {
  const target=await captureAddress(page,query,submit);
  assert.equal(target.origin+target.pathname,'https://www.google.com/search');
  assert.equal(target.searchParams.get('q'),query);
}

async function stop() {
  const active=instance;
  instance=null;
  assert.equal(await active.stop(),0,active.diagnostics());
  assert.doesNotMatch(active.diagnostics(),/Teardown watchdog|FATAL:|Uncaught exception/);
}

try {
  await cp(testSource,extension,{recursive:true});
  await copyFile(join(binary,'../../Resources/Browsy/cookies.js'),join(extension,'cookies.js'));
  const start=performance.now();
  instance=await launch({directory,extension,binary});
  const first=await instance.page();
  const home='chrome-extension://jnhchmlbkdhkogiogllhdbfhndmpjked/';
  await until(()=>first.evaluate('location.href === "'+home+'newtab.html" && document.readyState === "complete"'),'new tab extension');
  log('Local new tab ready in '+Math.round(performance.now()-start)+' ms (includes process and debugger startup)');
  const size='[innerWidth,innerHeight,devicePixelRatio]';
  const viewport=await first.evaluate(size);
  if(process.env.BROWSY_E2E_APP) {
    const {bounds}=await first.send('Browser.getWindowForTarget');
    const [width,height,scale]=viewport;
    assert.ok(width>0 && height>0 && scale>=1);
    assert.ok(bounds.width-width>130 && bounds.height>height,'Missing desktop sidebar or toolbar');
  } else {
    assert.deepEqual(viewport,[1195,859,1],'Unexpected page insets beside the sidebar');
  }
  log('Browser content area measures '+viewport[0]+' × '+viewport[1]+' CSS pixels');
  assert.equal(await first.evaluate('performance.getEntriesByType("resource").some(r=>/^https?:/.test(r.name))'), false);
  assert.equal(await first.evaluate('typeof chrome.tabs.create'), 'function');
  assert.equal(await first.evaluate('typeof chrome.windows.create'),'function');
  log('No external new-tab resources and Manifest V3 tab APIs available');
  await assert.rejects(()=>launch({directory,binary}),/already using/);
  assert.equal((await instance.pages()).length,1);
  log('A second agent cannot take over a live session');
  await first.evaluate('chrome.windows.create({focused:false, width:860, height:650}).then(w=>w.id)');
  await until(async ()=>(await instance.pages()).length===2,'second window');
  const windowIDs=await first.evaluate('chrome.windows.getAll({windowTypes:["normal"]}).then(ws=>ws.map(w=>w.id))');
  assert.equal(windowIDs.length,2);
  const own=await first.evaluate('chrome.windows.getCurrent().then(w=>w.id)');
  await first.evaluate('chrome.windows.remove('+windowIDs.find(id=>id!==own)+')');
  await until(async ()=>(await instance.pages()).length===1,'second window close');
  log('Independent browser windows');
  await first.evaluate(`document.querySelector('a[href="import.html"]').click()`);
  await until(()=>first.evaluate('document.readyState==="complete" && !!document.getElementById("file")?.onchange'),'import panel');
  assert.equal(await first.evaluate('chrome.permissions.contains({permissions:["cookies"]})'),false);
  assert.equal(await first.evaluate('chrome.permissions.getAll().then(p=>p.origins.length)'),0);
  await first.evaluate(`(() => {
    const data=new DataTransfer();
    data.items.add(new File([JSON.stringify([{name:"demo",value:"never-display-this",domain:"127.0.0.1"}])],"example.json"));
    const input=document.getElementById("file"); input.files=data.files;
    input.dispatchEvent(new Event("change")); })()`);
  await until(()=>first.evaluate('document.querySelectorAll("#sites label").length===1'),'cookie file review');
  assert.equal(await first.evaluate('document.body.innerText.includes("never-display-this")'),false);
  assert.equal(await first.evaluate('document.getElementById("import").disabled'),true);
  await first.evaluate('document.getElementById("all").click()');
  assert.equal(await first.evaluate('document.getElementById("import").disabled'),false);
  await first.evaluate('document.getElementById("cancel").click()');
  assert.equal(await first.evaluate('document.getElementById("review").hidden'),true);
  await first.evaluate('document.getElementById("passwords").click()');
  const manager=await instance.page(p=>p.url.endsWith('://password-manager/settings'));
  await until(()=>manager.evaluate('!!document.querySelector("password-manager-app")'),'password manager');
  await until(()=>manager.evaluate(`(() => {
    function enabledImport(root) {
      for (const node of root.querySelectorAll('*')) {
        if (node.tagName==='PASSWORDS-IMPORTER') {
          const button=node.shadowRoot?.querySelector('[id^=selectFileButton]');
          return !!button && button.getBoundingClientRect().width>0 && !button.disabled;
        }
        if(node.shadowRoot && enabledImport(node.shadowRoot)) return true;
      }
      return false;
    }
    return enabledImport(document);
  })()`),'enabled native CSV file picker');
  await manager.send('Page.close');
  manager.close();
  log('Local file preview, no default cookie access, explicit site selection and password manager handoff');
  await navigate(first,home+'settings.html#shortcuts','document.querySelector("#trackers")?.disabled===false');
  const release=await first.evaluate('chrome.runtime.getManifest().version');
  assert.deepEqual(await first.evaluate('[document.querySelector("#trackers").checked,document.querySelector("#shortcuts").open]'),[true,true]);
  assert.deepEqual(await first.evaluate(`(() => {
    const link=document.querySelector('footer a');
    return [document.getElementById('version')?.textContent===chrome.runtime.getManifest().version,
      link?.href,link?.relList.contains('noreferrer'),link?.target];
  })()`),[true,'https://getbrowsy.web.app/',true,'_blank']);
  assert.equal(await first.evaluate('getComputedStyle(document.body).fontSize'),'14px');
  const toggleProtection=async (tab,expected)=>{
    await tab.evaluate('document.querySelector("#trackers").click()');
    await until(()=>tab.evaluate('!document.querySelector("#trackers").disabled'),'tracker setting');
    assert.equal(await tab.evaluate('document.querySelector("#trackers").checked'),expected);
    const overrides=await tab.evaluate('chrome.declarativeNetRequest.getDynamicRules()');
    assert.equal(overrides.length,expected?0:3);
    assert.ok(overrides.every(r=>r.action.type==='allow' && r.condition.domainType==='thirdParty'));
  };
  await toggleProtection(first,false);
  await toggleProtection(first,true);
  log('Local Settings switch changes the actual tracker rules');
  await first.evaluate(`document.querySelector('a[href="import.html"]').click()`);
  await until(()=>first.evaluate('!!document.querySelector("#file")'),'return to import');
  const browser=await DevTools.connect(instance.debug.webSocketDebuggerUrl);
  const {gpu}=await browser.send('SystemInfo.getInfo');
  console.log('  Graphics:', gpu.devices[0]?.deviceString, gpu.featureStatus?.gpu_compositing);
  browser.close();

  const messages = [];
  first.onEvent=({method,params})=>{
    if(method==='Runtime.consoleAPICalled') messages.push(params.args[0]?.value);
  };
  await first.send('Runtime.enable');
  await first.send('Network.enable');
  await first.evaluate(`document.querySelector('a[href="newtab.html"]').click()`);
  await until(()=>first.evaluate('document.readyState==="complete" && !!document.forms[0]?.elements.query'),'return to new tab');
  await checkSearch(first);
  log('Google search destination and query encoding verified before network dispatch');
  const local=await captureAddress(first,origin.slice('http://'.length)+'/my project?file=two words');
  assert.equal(local.href,origin+'/my%20project?file=two%20words');
  await checkSearch(first,submitAddress,'2026');
  log('Start page keeps spaced development paths local and handles numeric searches');
  // Capture the first attempted navigation, including any errant search.
  // An invalid submission must stay editable until the address is corrected.
  for (const invalid of ['localhost:30OO/test-only?q=fixture','http:/localhost:3000/preview?draft=fixture',
    'localhost :3000/preview','demo:example@dev.localhost:3000/preview']) {
    const corrected=await captureAddress(first,invalid,async page=>{
      await submitAddress(page,invalid);
      const blocked=await page.evaluate('document.forms[0].elements.query.validity.customError');
      if (blocked) {
        assert.equal(await page.evaluate('document.forms[0].elements.query.value'),invalid);
        await submitAddress(page,origin+'/corrected');
      }
    });
    assert.equal(corrected.href,origin+'/corrected');
  }
  log('Mistyped development addresses stayed editable and only corrected addresses produced requests');
  await submitAddress(first,origin.replace('http://',''));
  await until(()=>first.evaluate('window.answer===42 && !!document.documentElement.dataset.fixture'),'open localhost using new-tab address field');
  log('New-tab address submission to a local development server');
  const render=await first.evaluate(`[
    document.title,document.documentElement.dataset.fixture,
    document.querySelector('#card').getBoundingClientRect().width,
    [...document.querySelector('canvas').getContext('2d').getImageData(0,0,1,1).data],
    window.answer, !!document.createElement("canvas").getContext("webgl2")
  ]`);
  assert.deepEqual(render.slice(0,3), ['Browsy fixture','1',190]);
  // Shields may perturb the low bits on canvas readback to limit fingerprinting.
  assert.ok([34,119,51,255].every((v,i)=> Math.abs(v-render[3][i])<=2));
  assert.equal(render[4],42);
  assert.ok(messages.includes('fixture ready'));
  log('CSS layout, canvas, workers and DevTools console');
  log('Independent MV3 extension with content scripts, service worker, messaging, tabs, action and storage');
  console.log('  WebGL 2 available:',render[5]);
  await checkProtection(first);
  log('Tracker requests blocked before network dispatch, control allowed');
  await first.evaluate('document.querySelector("#card").click()');
  await until(()=>first.evaluate('document.querySelector("#card").textContent==="42"'),'live fetch');
  await first.evaluate('localStorage.setItem("fixture","hello")');
  const testURL=await first.evaluate('document.documentElement.dataset.testURL');
  assert.match(testURL,/^chrome-extension:\/\/[a-p]{32}\/import-test.html$/);
  const testBrowser=await DevTools.connect(instance.debug.webSocketDebuggerUrl);
  const {targetId}=await testBrowser.send('Target.createTarget',{url:testURL,background:true});
  await until(async ()=>(await instance.pages()).some(t=>t.id===targetId&&t.title==='Saved test cookie'),'local extension cookie write');
  assert.equal(await first.evaluate('document.cookie.includes("smoke=yes")'),true);
  const helper=await instance.page(t=>t.id===targetId);
  await checkSearch(helper,(page,query)=>page.evaluate(
    'chrome.tabs.getCurrent().then(tab=>chrome.search.query({tabId:tab.id,text:'+JSON.stringify(query)+'}))'));
  helper.close();
  log('Chromium default search provider generated the expected Google request from a separate Chrome extension');
  await testBrowser.send('Target.closeTarget',{targetId});
  const downloadPath=join(directory,'fixture-downloads');
  await testBrowser.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath});
  await first.evaluate(`(()=>{const a=document.createElement("a"); a.href="/file"; a.download="local.txt";a.click();})()`);
  await until(async()=>await readFile(join(downloadPath,'local.txt'),'utf8')==='downloaded','local download');
  await testBrowser.send('Browser.setDownloadBehavior',{behavior:'default'});
  log('A local download in the isolated profile');
  testBrowser.close();
  log('Production cookie writer with a synthetic loopback-only export');
  await first.evaluate('document.querySelector("a").click()');
  await until(()=>first.evaluate('location.pathname==="/second" && document.documentElement.dataset.fixture==="2"'),'page navigation');
  await first.evaluate('history.back()');
  await until(()=>first.evaluate('location.pathname==="/"'),'back navigation');
  log('Live network requests, link navigation, and history');
  await checkThirdParty(first,origin);
  log('Same-site cookie control allowed and cross-site cookie access blocked');

  await navigate(first,'chrome://settings/search','!!chrome.settingsPrivate');
  assert.doesNotMatch(await first.evaluate('document.title'),/\bBrave\b/i);
  const defaults=await first.evaluate(`(async()=>{
    const {sendWithPromise}=await import('chrome://resources/js/cr.js');
    const engines=await sendWithPromise("getSearchEnginesList");
    const privateEngines=await sendWithPromise("getPrivateSearchEnginesList");
    const prefs=await new Promise(resolve=>chrome.settingsPrivate.getAllPrefs(resolve));
    const pref=name=>prefs.find(p=>p.key===name)?.value;
    return {search:engines.defaults.find(engine=>engine.default)?.name,
        privateSearch:privateEngines.find(engine=>engine.default)?.name,
        restore:pref('session.restore_on_startup'),
        memory:pref('performance_tuning.high_efficiency_mode.state'),
        vertical:pref('brave.tabs.vertical_tabs_enabled'),
        cookies:pref('profile.cookie_controls_mode'),ai:pref('brave.ai_chat.show_toolbar_button')===true};
  })()`);
  assert.deepEqual(defaults,{search:'Google',privateSearch:'Google',restore:1,memory:2,vertical:true,cookies:1,ai:false});
  log('Google in regular and private windows, session restore, Memory Saver, left tabs and cookie controls');
  await until(()=>first.evaluate('window.loadTimeData?.valueExists("isShowBraveShieldsInPageInfoEnabled")'),
    'Settings to load the Page Info feature flag');
  assert.equal(await first.evaluate('window.loadTimeData.getBoolean("isShowBraveShieldsInPageInfoEnabled")'),true);
  await navigate(first,'chrome://settings/help','document.title.includes("Browsy")');
  const about=await until(async()=>{
    const tree=await first.send('Accessibility.getFullAXTree');
    const links=tree.nodes.filter(n=>n.role.value==='link').map(n=>[
      n.name?.value,n.properties?.find(p=>p.name==='url')?.value.value]);
    return links.some(([text,url])=>text==='Browsy '+release && url==='https://getbrowsy.web.app/') && links;
  },'About link with the current Browsy release');
  assert.equal(about.filter(([,url])=>url==='https://getbrowsy.web.app/').length,1);
  assert.ok(about.some(([text,url])=>text==='Browsy source code' && url==='https://github.com/josancamon19/browsy-releases'));
  assert.ok(await first.evaluate(`(()=>{
    function credits(root) {
      const details=root.getElementById('engineCredits');
      if(details)return details;
      for(const node of root.querySelectorAll('*')) {
        const result=node.shadowRoot && credits(node.shadowRoot);
        if(result)return result;
      }
    }
    const details=credits(document);
    if(!details || details.open)return false;
    details.querySelector('summary').click();
    return details.open && details.textContent.includes('Brave') &&
      !!details.querySelector('a[href^="chrome://credits"]');
  })()`));
  log('Protection in Page Info and the correct Browsy release and download link in About');
  await navigate(first,'chrome://extensions/','!!document.querySelector("extensions-manager")');
  assert.doesNotMatch(await first.evaluate('document.title'),/\bBrave\b/i);
  log('Built-in extension manager');
  await navigate(first,'chrome://password-manager/settings','!!document.querySelector("password-manager-app")');
  assert.doesNotMatch(await first.evaluate('document.title'),/\bBrave\b/i);
  log('Native password settings and CSV import page');
  await navigate(first,home+'settings.html','document.querySelector("#trackers")?.disabled===false');
  await toggleProtection(first,false);
  await navigate(first,origin+'/','!!document.documentElement.dataset.fixture');
  first.close();
  await stop();
  instance=await launch({directory,extension,binary});
  const restored=await instance.page(p=>p.url===origin+'/');
  // The target can advertise its restored URL while the renderer still has
  // a completed about:blank document. Wait for the site's own worker before
  // reading origin-scoped state. A missing cookie or storage value must fail.
  await until(()=>restored.evaluate('location.href==='+JSON.stringify(origin+'/')+
    ' && document.readyState==="complete" && window.answer===42'),'restored page and its worker');
  assert.deepEqual(await restored.evaluate(size),viewport,'Page insets changed after restart');
  assert.equal(await restored.evaluate('localStorage.getItem("fixture")'), 'hello');
  assert.equal(await restored.evaluate('document.cookie.includes("smoke=yes")'),true);
  log('Restored tab, local storage, and synthetic persistent cookie after a real quit and relaunch');
  await navigate(restored,home+'settings.html','document.querySelector("#trackers")?.disabled===false');
  assert.equal(await restored.evaluate('document.querySelector("#trackers").checked'),false);
  await toggleProtection(restored,true);
  log('Tracker setting persisted across the unpacked extension reload');
  restored.close();
  await stop();
  log('Clean shutdown');
} finally {
  try { if (instance) await instance.stop(); }
  finally {
    fixture.close();
    fixture.closeAllConnections();
    await rm(directory,{recursive:true,force:true});
  }
}
