// Exercise the engine's own per-site permission controls. No OS prompts,
// mocks, extension overrides or notifications are needed.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {until} from '../../scripts/cdp.mjs';
import {click,clickElement,fixture,focus,home,log,visit,withProfile} from './session.mjs';

const server=createServer((_req,res)=>res.writeHead(200,{'Content-Type':'text/html'}).end(`<!doctype html>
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

async function choose(app,tab,block) {
  await visit(tab,home+'settings.html','!!document.querySelector("#notifications")?.onclick');
  await focus(tab);
  await click(tab,'#notifications');
  const page=await app.page(t=>new URL(t.url).pathname==='/content/notifications');
  await focus(page);
  const find=id=>'('+function radio(id) {
    function walk(root) {
      const group=root.getElementById('notificationDefaultRadioGroup');
      if(group)return group.shadowRoot?.getElementById(id);
      for(const node of root.querySelectorAll('*')) {
        const result=node.shadowRoot && walk(node.shadowRoot);
        if(result)return result;
      }
    }
    return walk(document);
  }.toString()+')('+JSON.stringify(id+'RadioOption')+')';
  const before=find(block?'ask':'block'),after=find(block?'block':'ask');
  await until(()=>page.evaluate(before+'?.checked===true'),'current permission selection');
  await clickElement(page,after,'notification permission');
  await until(()=>page.evaluate(after+'?.checked===true'),'updated permission selection');
  await page.send('Page.close');
  page.close();
  await focus(tab);
}

await fixture(server,origin=>withProfile(async({start})=>{
  let app=await start(),tab=await app.page();
  await permission(tab,origin,true);
  log('A new origin saw notifications blocked on its first script and a real request was denied.');
  for(const block of [false,true]) {
    await choose(app,tab,block);
    await permission(tab,origin,block);
    tab.close();
    app=await start();
    tab=await app.page();
    await permission(tab,origin,block);
    log('Site notification setting survived restart: '+(block?'Block':'Ask'));
  }
  tab.close();
}));
