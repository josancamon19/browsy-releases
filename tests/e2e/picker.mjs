import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {DevTools,until} from '../../scripts/cdp.mjs';
import {binary,focus} from './session.mjs';

// Headless Chromium cancels file dialogs before they reach NSOpenPanel.
// The background-only migration harness instead starts without any windows.
// A document with no website access gives DevTools an initial frame, so it
// can host the browser's own manager in a hidden target with no desktop tab.
export async function picker(start,url,check) {
  assert.match(binary,/\/\.build\/migration\.[A-Za-z0-9]+\/Browsy Migration Tests\.app\/Contents\/MacOS\/Browsy$/);
  assert.ok(['chrome://password-manager/settings','chrome://extensions/'].includes(url));
  const app=await start({extension:fileURLToPath(new URL('../offscreen/',import.meta.url))});
  const control=await DevTools.connect(app.debug.webSocketDebuggerUrl);
  try {
    await until(async()=>(await control.send('Target.getTargets')).targetInfos.some(t=>
      t.type==='background_page' && t.title==='Browsy picker fixture'),'offscreen fixture');
    assert.equal((await app.pages()).length,0);
    const {targetId}=await control.send('Target.createTarget',{url,hidden:true,background:true});
    const page=await DevTools.connect(app.debug.cdpURL.replace('http:','ws:')+'/devtools/page/'+targetId);
    try {
      await until(()=>page.evaluate('location.href==='+JSON.stringify(url)+' && document.readyState==="complete"'),'hidden manager');
      await page.send('Emulation.setDeviceMetricsOverride',{width:1024,height:768,deviceScaleFactor:1,mobile:false});
      await focus(page);
      await check(page);
      assert.equal((await app.pages()).length,0);
    } finally {
      page.close();
      await control.send('Target.closeTarget',{targetId});
    }
  } finally { control.close(); }
}
