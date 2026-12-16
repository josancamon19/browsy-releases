// Exercise the engine's own per-site permission controls. No OS prompts,
// mocks, extension overrides or notifications are needed.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {until} from '../../scripts/cdp.mjs';
import {click,clickElement,fixture,focus,home,log,visit,withProfile} from './session.mjs';

const site=()=>createServer((_req,res)=>res.writeHead(200,{'Content-Type':'text/html'}).end(`<!doctype html>
  <button id="check">Request site notifications</button>
  <script>
    window.initial=Notification.permission;
    document.querySelector('#check').onclick=async()=>{window.reply=await Notification.requestPermission()};
  </script>`));

async function permission(tab,origin,blocked) {
  await visit(tab,origin,'!!window.initial');
  await focus(tab);
  const values=await tab.evaluate(`(async()=>[window.initial,Notification.permission,
    (await navigator.permissions.query({name:'notifications'})).state])()`);
  assert.deepEqual(values,blocked?['denied','denied','denied']:['default','default','prompt']);
  if(blocked) {
    await click(tab,'#check');
    const reply=await until(()=>tab.evaluate('window.reply'),'blocked notification request',3000);
    assert.equal(reply,'denied');
  }
}

async function settings(app,tab,change) {
  await visit(tab,home+'settings.html','!!document.querySelector("#notifications")?.onclick');
  await focus(tab);
  await click(tab,'#notifications');
  const page=await app.page(t=>new URL(t.url).pathname==='/content/notifications');
  await focus(page);
  await change(page);
  await page.send('Page.close');
  page.close();
  await focus(tab);
}

const controls='('+function walk(root) {
  if(root.getElementById('notificationDefaultRadioGroup'))return root;
  for(const node of root.querySelectorAll('*')) {
    const result=node.shadowRoot && walk(node.shadowRoot);
    if(result)return result;
  }
}.toString()+')(document)';

async function choose(page,block) {
  const find=id=>controls+'?.getElementById("notificationDefaultRadioGroup")?.shadowRoot?.getElementById("'+id+'RadioOption")';
  const before=find(block?'ask':'block'),after=find(block?'block':'ask');
  await until(()=>page.evaluate(before+'?.checked===true'),'current permission selection');
  await clickElement(page,after,'notification permission');
  await until(()=>page.evaluate(after+'?.checked===true'),'updated permission selection');
}

async function exception(page,origin,add) {
  const list=controls+'?.querySelector("category-setting-exceptions")?.shadowRoot?.querySelector("site-list[category-subtype=block]")';
  const root=list+'?.shadowRoot';
  const match='site=>site.origin==='+JSON.stringify(origin);
  if(add) {
    await clickElement(page,root+'?.getElementById("addSite")','add a blocked site');
    const dialog=root+'?.querySelector("add-site-dialog")?.shadowRoot';
    await clickElement(page,dialog+'?.getElementById("site")?.shadowRoot?.querySelector("input")','exception address');
    await page.send('Input.insertText',{text:origin});
    await clickElement(page,dialog+'?.getElementById("add")','confirm the exception');
  } else {
    const entry='Array.from('+root+'?.querySelectorAll("site-list-entry")??[]).find(row=>row.model?.origin==='+JSON.stringify(origin)+')';
    const button=entry+'?.shadowRoot?.querySelector("#actionMenuButton,#resetSite")';
    const id=await until(()=>page.evaluate(button+'?.id'),'restored exception controls');
    await clickElement(page,button,'blocked site actions');
    if(id==='actionMenuButton') await clickElement(page,root+'?.getElementById("reset")','remove the exception');
  }
  await until(()=>page.evaluate(list+'?.sites?.some('+match+')==='+add),'updated notification block list');
}

// Two ports on the same loopback host must have independent permissions.
await fixture(site(),origin=>fixture(site(),other=>withProfile(async({start})=>{
  let app=await start(),tab=await app.page();
  await permission(tab,origin,true);
  log('A new origin saw notifications blocked on its first script and a real request was denied.');
  for(const block of [false,true]) {
    await settings(app,tab,page=>choose(page,block));
    if(!block) {
      await permission(tab,other,false);
      await settings(app,tab,page=>exception(page,other,true));
      await permission(tab,other,true);
    }
    await permission(tab,origin,block);
    tab.close();
    app=await start();
    tab=await app.page();
    await permission(tab,origin,block);
    if(!block) {
      await permission(tab,other,true);
      await settings(app,tab,page=>exception(page,other,false));
      await permission(tab,other,false);
      log('A site block survived restart, affected only the selected origin and returned to Ask after removal.');
    }
    log('Site notification setting survived restart: '+(block?'Block':'Ask'));
  }
  tab.close();
})));
