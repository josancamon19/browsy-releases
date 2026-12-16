import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {DevTools,until} from '../scripts/cdp.mjs';
import {fixture,withProfile} from './e2e/session.mjs';

const contents=join(process.argv[2],'Contents');
const property=key=>execFileSync('plutil',['-extract',key,'raw',join(contents,'Info.plist')],{encoding:'utf8'}).trim();
assert.equal(property('LSBackgroundOnly'),'true');
assert.equal(property('CFBundleIdentifier'),'com.browsy.desktop.test.numbers');

const requests=new Map();
const server=createServer((req,res)=>{
  requests.set(req.url,(requests.get(req.url)??0)+1);
  res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});
  res.end('<!doctype html><title>Shortcut test</title><link rel="icon" href="data:">Local page');
});
await fixture(server,origin=>withProfile(async({directory,start,stop})=>{
  const favorites=['Alpha','Beta','Gamma'].map((name,i)=>({id:i+2,parent:1,name,url:origin+'/'+name}));
  const entries=[...favorites,{id:5,parent:0,name:'Notes',url:origin+'/notes'}];
  const file=join(directory,'Sidebar.json');
  await writeFile(file,JSON.stringify({next:6,entries}),{flag:'wx',mode:0o600});
  const binary=join(contents,'MacOS/Browsy');
  async function checkNumbers(app,output) {
    const result=await Promise.race([
      until(()=>readFile(join(directory,output),'utf8'),'native number shortcuts',30000),
      app.exit.then(()=>{throw Error('Native shortcut test exited. '+app.diagnostics());}),
    ]);
    assert.equal(result,'PASS');
  }
  const app=await start({binary,url:origin+'/editor'});
  const client=await DevTools.connect(app.debug.webSocketDebuggerUrl);
  try {
    const open=(page,browserContextId)=>client.send('Target.createTarget',{
      url:origin+'/'+page,newWindow:true,background:true,browserContextId,
    });
    await open('other');
    const {browserContextId}=await client.send('Target.createBrowserContext',{disposeOnDetach:true});
    await open('private',browserContextId);
    await checkNumbers(app,'number-result');
    assert.deepEqual(JSON.parse(await readFile(file,'utf8')).entries.map(f=>f.name),['Gamma','Alpha','Beta','Notes']);
    assert.deepEqual(favorites.map(f=>requests.get('/'+f.name)),[2,1,1],'A favorite loaded twice in the same window');
    assert.equal(requests.get('/notes'),1,'Switching away from Notes and back should reuse the loaded page');
    console.log('✓ Reopened the sidebar with the saved Notes row active after switching tabs while collapsed');
    console.log('✓ Command-1…9, keypad, reordered favorites, live tabs, collapsed sidebar and private window');
    // Keep the private context connected through Browser.close.
    await stop();
  } finally { client.close(); }

  requests.clear();
  // No startup URL or CDP-created tabs on this launch. Chromium must restore
  // both ordinary windows from the same disposable profile.
  const restored=await start({binary});
  await checkNumbers(restored,'number-restored-result');
  const paths=['/editor','/Alpha','/code','/docs','/notes','/last','/Beta','/Gamma','/other','/Alpha'];
  await until(()=>requests.get('/Alpha')>=2 && requests.has('/Gamma') && requests.has('/Beta'),
    'restored favorites to load');
  await until(async()=>{
    assert.deepEqual((await restored.pages()).map(t=>t.url).sort(),paths.map(path=>origin+path).sort());
    return true;
  },'only the original regular pages after restart');
  await stop();
  assert.equal(requests.has('/private'),false,'The private page reopened on restart');
  assert.deepEqual(favorites.map(f=>requests.get('/'+f.name)),[2,1,1],'A restored favorite loaded twice in one window');
  console.log('✓ After restart Command-1…9 reused the reordered favorites and live tabs in two regular windows');
}));
