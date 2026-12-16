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
await fixture(server,origin=>withProfile(async({directory,start})=>{
  const entries=['Alpha','Beta','Gamma'].map((name,i)=>({id:i+2,parent:1,name,url:origin+'/'+name}));
  const file=join(directory,'Sidebar.json');
  await writeFile(file,JSON.stringify({next:5,entries}),{flag:'wx',mode:0o600});
  const app=await start({binary:join(contents,'MacOS/Browsy'),url:origin+'/editor'});
  const client=await DevTools.connect(app.debug.webSocketDebuggerUrl);
  try {
    const open=(page,browserContextId)=>client.send('Target.createTarget',{
      url:origin+'/'+page,newWindow:true,background:true,browserContextId,
    });
    await open('other');
    const {browserContextId}=await client.send('Target.createBrowserContext',{disposeOnDetach:true});
    await open('private',browserContextId);
    const result=await Promise.race([
      until(()=>readFile(join(directory,'number-result'),'utf8'),'native number shortcuts',30000),
      app.exit.then(()=>{throw Error('Native shortcut test exited. '+app.diagnostics());}),
    ]);
    assert.equal(result,'PASS');
    assert.deepEqual(JSON.parse(await readFile(file,'utf8')).entries.map(f=>f.name),['Gamma','Alpha','Beta']);
    assert.deepEqual(entries.map(f=>requests.get('/'+f.name)),[2,1,1],'A favorite loaded twice in the same window');
    console.log('✓ Command-1…9, keypad, reordered favorites, live tabs, collapsed sidebar and private window');
  } finally { client.close(); }
}));
