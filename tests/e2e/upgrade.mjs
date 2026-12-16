// With no argument, exercise recovery from stale bundled pages. An earlier
// background build can also populate the profile for an actual upgrade.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {cp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join,resolve} from 'node:path';
import {DevTools,until} from '../../scripts/cdp.mjs';
import {binary,click,fixture,focus,home,log,visit,withProfile} from './session.mjs';

function backgroundBinary(app) {
  const bundle=resolve(app);
  const info=join(bundle,'Contents/Info.plist');
  assert.equal(execFileSync('plutil',['-extract','LSBackgroundOnly','raw',info],{encoding:'utf8'}).trim(),'true');
  execFileSync('codesign',['--verify','--strict','--deep','-R=identifier "com.browsy.desktop.agent"',bundle]);
  return join(bundle,'Contents/MacOS/Browsy');
}

// Query the fixture worker while it is awake after the project visit. The
// inactive Settings tab may not have a live document until the project closes.
async function checkTabOrder(app,page,project) {
  const script=new URL('worker.js',await page.evaluate('document.documentElement.dataset.testURL')).href;
  const target=await until(async()=>{
    const response=await fetch(app.debug.cdpURL+'/json/list',{redirect:'error',signal:AbortSignal.timeout(2500)});
    return (await response.json()).find(t=>t.type==='service_worker' && t.url===script);
  },'the local fixture worker');
  const worker=await DevTools.connect(target.webSocketDebuggerUrl);
  try {
    const tabs=await worker.evaluate('chrome.tabs.query({})');
    tabs.sort((a,b)=>a.index-b.index);
    assert.deepEqual(tabs.map(t=>[t.index,t.active]),[[0,false],[1,true]]);
    assert.equal(tabs[0].windowId,tabs[1].windowId);
    // The fixture has host permission only for the local project. Check the
    // other tab's identity on its own when it becomes active.
    assert.equal(tabs[1].url,project);
  } finally {worker.close();}
}

// The hosted install test uses the same absolute binary path before and
// after the swap, without editing the profile to simulate an older version.
export async function checkUpgrade({executable=binary,previous,beforeQuit,afterQuit}={}) {
  const simulate=previous===undefined;
  previous??=executable;
  const resources=resolve(executable,'../../Resources/Browsy');
  let upgraded=false,returnedCookie=false;
  const server=createServer((req,res)=>{
    res.setHeader('Content-Type','text/html');
    res.setHeader('Cache-Control','no-store');
    if (req.url==='/project') {
      if (!upgraded) res.setHeader('Set-Cookie','project=fixture; Max-Age=900; Path=/; HttpOnly; SameSite=Lax');
      else returnedCookie=req.headers.cookie==='project=fixture';
    }
    res.end('<!doctype html><title>Test project</title><main>Local project</main>');
  });
  await fixture(server,origin=>withProfile(async({directory,start,stop})=>{
    const settings=home+'settings.html',project=origin+'/project';
    // Load the same unpacked fixture from its own stable path on each side
    // of the upgrade. Its worker counts visits in chrome.storage.local.
    const extension=join(directory,'local-fixture');
    await cp(new URL('../extension/',import.meta.url),extension,{recursive:true});
    const before=await start({binary:previous,extension});
    const tab=await before.page();
    await visit(tab,settings,'document.querySelector("#trackers")?.disabled===false');
    await focus(tab);
    assert.ok(await tab.evaluate('document.querySelector("#trackers").checked'));
    await click(tab,'#trackers');
    await until(()=>tab.evaluate('!document.querySelector("#trackers").disabled && !document.querySelector("#trackers").checked'),'paused protection');
    const paused=await tab.evaluate('chrome.declarativeNetRequest.getDynamicRules()');
    assert.ok(paused.length>0);
    await tab.evaluate('chrome.tabs.create({active:true,url:'+JSON.stringify(project)+'}).then(t=>t.id)');
    const editor=await before.page(t=>t.url===project);
    await until(()=>editor.evaluate('document.title==="Test project"'),'project page');
    // The content script only reports a count once the worker has checked
    // the live tab and read back the matching badge.
    const visits=page=>until(()=>page.evaluate('document.documentElement.dataset.fixture'),'extension visit count and badge');
    assert.equal(await visits(editor),'1');
    await checkTabOrder(before,editor,project);
    await editor.evaluate('localStorage.project="alpha"; sessionStorage.draft="unsaved"');
    await beforeQuit?.(editor);
    editor.close();
    tab.close();
    await stop();
    const tools=join(directory,'Browsy Tools');
    const prefs=join(directory,'Default','Preferences');
    const beforePrefs=JSON.parse(await readFile(prefs,'utf8'));
    const manifest=join(tools,'manifest.json');
    const beforeTools=JSON.parse(await readFile(manifest,'utf8'));
    const earlier=simulate || /^0\.1\.[0-3]$/.test(beforeTools.version);
    if (simulate) {
      // Simulate a version that predates the migration marker.
      await rm(join(directory,'.browsy-notifications-v1'),{force:true});
      await writeFile(join(tools,'import.html'),'<title>Previous import page</title>');
      await writeFile(join(tools,'import.js'),'// Previous import script');
      await writeFile(manifest,JSON.stringify({...beforeTools,version:'0.1.3'}));
      delete beforePrefs.profile.default_content_setting_values.notifications;
      // A prior site-specific decision should survive a change of the fallback.
      const exceptions=beforePrefs.profile.content_settings.exceptions;
      exceptions.notifications={'https://calendar.example.invalid:443,*':{setting:1}};
      await writeFile(prefs,JSON.stringify(beforePrefs));
    }
    await afterQuit?.(beforeTools.version);
    upgraded=true;
    const after=await start({binary:executable,extension});
    const restored=await after.page(t=>t.url===project);
    await until(()=>restored.evaluate('document.title==="Test project"'),'restored project');
    assert.equal(await visits(restored),'2');
    await checkTabOrder(after,restored,project);
    log('An independent MV3 worker read its saved count and set the restored tab’s badge to 2');
    assert.ok(returnedCookie,'The server did not receive the persistent test cookie after restart');
    if(earlier)assert.equal(await restored.evaluate('Notification.permission'),'denied');
    assert.deepEqual(await restored.evaluate('[localStorage.project, sessionStorage.draft]'),['alpha','unsaved']);
    await restored.send('Page.close');
    restored.close();
    const options=await after.page(t=>t.url===settings);
    await until(()=>options.evaluate('document.querySelector("#trackers")?.disabled===false'),'restored settings');
    log('Restored Settings first and the active project second in one window, with a draft, site storage and an HTTP-only cookie intact');
    assert.equal(await options.evaluate('document.querySelector("#trackers").checked'),false);
    const ordered=rules=>rules.sort((a,b)=>a.id-b.id);
    assert.deepEqual(ordered(await options.evaluate('chrome.declarativeNetRequest.getDynamicRules()')),ordered(paused));
    assert.equal(await options.evaluate('chrome.permissions.contains({permissions:["cookies"]})'),false);
    for (const name of await readdir(resources)) {
      if (!name.startsWith('.')) assert.ok((await readFile(join(tools,name))).equals(await readFile(join(resources,name))),name);
    }
    await visit(options,home+'import.html','!!document.querySelector("#filter") && !!document.querySelector("#choose")?.onclick');
    log('Refreshed the bundled tools, loaded the current import page and preserved the protection and permission choices');
    options.close();
    if(simulate) {
      await stop();
      const current=JSON.parse(await readFile(prefs,'utf8'));
      assert.equal(current.profile.default_content_setting_values.notifications,2);
      assert.equal(current.profile.content_settings.exceptions.notifications['https://calendar.example.invalid:443,*'].setting,1);
      // Choosing Ask normally clears the key. A later startup must respect it.
      delete current.profile.default_content_setting_values.notifications;
      await writeFile(prefs,JSON.stringify(current));
      await writeFile(manifest,JSON.stringify({...beforeTools,version:'0.1.3'}));
      const restarted=await start();
      const again=await restarted.page();
      await visit(again,origin+'/ask');
      assert.equal(await again.evaluate('Notification.permission'),'default');
      again.close();
      log('Applied the default once, kept a site exception and respected Ask after reopening an older copy.');
    }
  }));
}

if(process.argv[1] && realpathSync(process.argv[1])===import.meta.filename) {
  const previous=process.argv[2]?backgroundBinary(process.argv[2]):undefined;
  await checkUpgrade({previous});
}
