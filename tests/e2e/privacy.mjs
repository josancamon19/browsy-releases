// One real subresource request per bundled tracker domain. A CDP interception
// layer replies locally to anything the browser permits, before network I/O.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {until} from '../../scripts/cdp.mjs';
import {binary,click,fixture,focus,home,log,visit,withProfile} from './session.mjs';

const bundle=join(binary,'..','..','Resources','Browsy');
const rules=JSON.parse(await readFile(join(bundle,'trackers.json'),'utf8'));
const domains=rules.find(r=>r.id===1).condition.requestDomains;
assert.ok(domains.length>=30 && domains.includes('google-analytics.com') && domains.includes('doubleclick.net'));
const targets=domains.map(d=>({id:1,url:'https://check.'+d+'/test.js',type:'script'}));
targets.push({id:2,url:'https://connect.facebook.net/en_US/fbevents.js',type:'script'},
             {id:3,url:'https://www.facebook.com/tr?test=1',type:'image'});
const controls=[
  'https://controls.invalid/allowed.js',
  'https://doubleclick.net.example.invalid/unrelated.js',
  'https://www.facebook.com/translate.js'
];

async function network(tab,origin) {
  await visit(tab,origin);
  await tab.send('Network.enable');
  const sent=new Map(),blocked=new Set(),permitted=new Set();
  const previous=tab.onEvent;
  let problem;
  tab.onEvent=packet=>{
    previous(packet);
    const {method,params}=packet;
    if (method==='Network.requestWillBeSent') sent.set(params.requestId,params.request.url);
    if (method==='Network.loadingFailed' && params.errorText==='net::ERR_BLOCKED_BY_CLIENT') {
      blocked.add(sent.get(params.requestId));
    }
    if (method==='Fetch.requestPaused') {
      permitted.add(params.request.url);
      tab.send('Fetch.fulfillRequest',{
        requestId:params.requestId,responseCode:200,
        responseHeaders:[{name:'Content-Type',value:'text/javascript'},{name:'Cache-Control',value:'no-store'}],
        body:Buffer.from('window.allowedScripts++;').toString('base64')
      }).catch(error=>{problem=error;});
    }
  };
  await tab.send('Fetch.enable',{patterns:[{urlPattern:'https://*',requestStage:'Request'}]});
  try {
    const load='('+async function load(requests) {
      window.allowedScripts=0;
      for (let i=0;i<requests.length;i+=6) {
        await Promise.all(requests.slice(i,i+6).map(({url,type})=>new Promise(resolve=>{
          const element=document.createElement(type==='script'?'script':'img');
          element.onload=element.onerror=resolve;
          element.referrerPolicy='no-referrer';
          element.src=url;
          document.body.append(element);
        })));
      }
      return window.allowedScripts;
    }.toString()+')';
    const attempts=targets.concat(controls.map(url=>({url,type:'script'})));
    const count=await tab.evaluate(load+'('+JSON.stringify(attempts)+')');
    if(problem) throw problem;
    assert.deepEqual(permitted,new Set(controls));
    assert.equal(count,controls.length);
    await until(()=>targets.every(t=>blocked.has(t.url)),'explicit network block results for all tracker cases');
  } finally {
    await tab.send('Fetch.disable');
    tab.onEvent=previous;
  }
}

async function rulesApplied(tab,enabled) {
  const run='('+async function check(requests) {
    const dnr=chrome.declarativeNetRequest;
    const results=[];
    for (const {url,type} of requests) {
      const note=async (initiator,kind)=>{
        const {matchedRules}=await dnr.testMatchOutcome({url,initiator,type:kind});
        return matchedRules.map(r=>r.ruleId);
      };
      results.push([await note('http://127.0.0.1/',type),await note(new URL(url).origin,type),await note('http://127.0.0.1/','main_frame')]);
    }
    return results;
  }.toString()+')';
  const matches=await tab.evaluate(run+'('+JSON.stringify(targets)+')');
  for (const [index,target] of targets.entries()) {
    assert.deepEqual(matches[index],[[enabled?target.id:1000+target.id],[],[]],target.url);
  }
}
async function settings(tab) {
  await visit(tab,home+'settings.html','document.querySelector("#trackers")?.disabled===false');
  await focus(tab);
}
async function change(tab,enabled) {
  await click(tab,'#trackers');
  await until(()=>tab.evaluate('!document.querySelector("#trackers").disabled && document.querySelector("#trackers").checked==='+enabled),'protection setting');
  await rulesApplied(tab,enabled);
}
const server=createServer((req,res)=>res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><title>Protection check</title><body>Local fixture</body>'));
await fixture(server,origin=>withProfile(async({start})=>{
  const app=await start();
  const tab=await app.page();
  await focus(tab);
  await network(tab,origin);
  log('Blocked '+targets.length+' third-party script and pixel requests before dispatch. Executed all '+controls.length+' benign controls');
  await settings(tab);
  await rulesApplied(tab,true);
  log('Chromium matched each bundled rule only on third-party subresources, leaving same-site and top-level visits alone');
  await change(tab,false);
  tab.close();
  const next=await start();
  const restored=await next.page();
  await settings(restored);
  assert.equal(await restored.evaluate('document.querySelector("#trackers").checked'),false);
  await rulesApplied(restored,false);
  await change(restored,true);
  await network(restored,origin);
  log('Paused only the extra list, restarted, checked the rule decisions, re-enabled it and repeated the network checks');
  restored.close();
}));
