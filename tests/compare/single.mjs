import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdir,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {temporaryProfile} from '../../scripts/agent.mjs';
import {hasLocalMapping} from '../e2e/public-host.mjs';
import {startBrowser} from './process.mjs';
import {validateLoad} from './evidence.mjs';
import {checkCompilation} from './compiler.mjs';
import {checkSpeedometer,serveAsset} from './speedometer.mjs';
import {median,validateCounters} from './results.mjs';

export const sites=[
  {name:'Rust Vec',url:'https://doc.rust-lang.org/1.86.0/std/vec/struct.Vec.html',minBytes:900000},
  {name:'React Learn',url:'https://react.dev/learn',minBytes:230000},
  {name:'GitHub source',url:'https://github.com/rust-lang/rust/blob/1.86.0/library/std/src/lib.rs',minBytes:500000},
  {name:'Rust Playground',url:'https://play.rust-lang.org/',minBytes:880,scriptRoot:'https://play.rust-lang.org/assets/'},
  {name:'MDN Array.map',url:'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map',
    minBytes:160000},
];

async function readEvidence(profile,site,signal) {
  const file=join(profile,'load.json');
  for(let i=0;i<56;i++) {
    await delay(400,undefined,{signal});
    let data;
    try {data=JSON.parse(await readFile(file,'utf8'));}
    catch(e) {
      // The browser may still be writing the trace. Never log raw contents.
      if(e.code==='ENOENT' || e instanceof SyntaxError) continue;
      throw e;
    }
    const evidence=validateLoad(site,data.traceEvents??data);
    assert.ok(evidence.largestMs<=10000,'Page did not finish painting during measurement');
    return evidence;
  }
  throw Error('Browser did not produce a readable trace');
}

export async function single({site,files,signal,...engine}) {
  signal.throwIfAborted();
  if(site.url && await hasLocalMapping(new URL(site.url).hostname))
    throw Error('Cannot measure '+site.name+' because macOS maps the site to a local address.');
  const local=!site.url;
  const speedometer=site.name==='Speedometer 3.1';
  const profile=await temporaryProfile();
  const {promise,resolve,reject}=Promise.withResolvers();
  const abort=()=>reject(signal.reason);
  const stop=new AbortController();
  const sleep=ms=>delay(ms,undefined,{signal:stop.signal});
  const path='/'+randomUUID();
  const samples=[];
  let browser,base,interval,deadline,phase='ready';
  function sample() {
    const point=browser.sample();
    assert.ok(point.count>=3 && point.renderer.count>=1,'Incomplete process tree');
    samples.push(point);
  }
  async function handle(req,res) {
    res.setHeader('Cache-Control','no-store');
    if(req.headers.host!==base || !req.url.startsWith(path+'/')) return res.writeHead(404).end();
    const key=req.url.slice(path.length);
    if(req.method==='GET') {
      if(speedometer) {
        const asset=serveAsset(files,key);
        if(key.startsWith('/resources/')) assert.ok(asset,'Missing Speedometer asset '+key);
        if(!asset) return res.writeHead(404).end();
        res.writeHead(200,{'Content-Type':asset.type,'Cache-Control':'max-age=600'}).end(asset.body);
      } else if(key==='/') {
        const script='<script src="page.js"></script>';
        res.writeHead(200,{'Content-Type':'text/html'}).end(
          '<!doctype html><link rel="icon" href="data:,"><title>Benchmark</title><p>Ready</p>'+script);
      } else if(files.has(key)) {
        res.writeHead(200,{'Content-Type':'application/javascript'}).end(files.get(key));
      } else res.writeHead(404).end();
      return;
    }
    assert.equal(req.method,'POST');
    let body='';
    for await(const chunk of req) {
      body+=chunk;
      assert.ok(body.length<=65536,'Invalid response');
    }
    const event=JSON.parse(body);
    assert.equal(key,'/'+phase,'Out-of-order test page');
    assert.deepEqual(event.viewport,[1195,859,1]);
    assert.equal(event.hidden,false);
    if(phase==='ready') {
      if(local) assert.equal(event.version,speedometer?site.name:'5.9.3');
      phase='waiting';
      await sleep(20000);
      // A second request checks the viewport again after startup has settled.
      phase='begin';
      return res.end();
    }
    if(phase==='begin') {
      phase=local?'done':'running';
      sample();
      interval=setInterval(()=>{try {sample();} catch(e) {reject(e);}},250);
      res.end(site.url);
      if(local) return;
      await sleep(10000);
    } else {
      assert.ok(local && phase==='done');
      res.end();
    }
    sample();
    clearInterval(interval);
    phase='complete';
    const evidence=speedometer?checkSpeedometer(event):local?checkCompilation(event):
      await readEvidence(profile,site,stop.signal);
    resolve({name:engine.name,site:site.name,samples,evidence});
  }
  const server=createServer((req,res)=>void handle(req,res).catch(reject));
  try {
    await mkdir(join(profile,'user'),{mode:0o700});
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    base='127.0.0.1:'+server.address().port;
    signal.addEventListener('abort',abort,{once:true});
    deadline=setTimeout(()=>reject(Error(engine.name+' timed out during '+phase)),speedometer?180000:65000);
    browser=startBrowser({...engine,signal,profile,first:'http://'+base+path+'/',traceSite:!local},reject);
    return await promise;
  } finally {
    clearTimeout(deadline);
    clearInterval(interval);
    stop.abort();
    signal.removeEventListener('abort',abort);
    server.close();
    server.closeAllConnections();
    await browser?.close();
    await rm(profile,{recursive:true,force:true,maxRetries:3});
  }
}

export function singleMetrics({samples,evidence}) {
  validateCounters(samples);
  const first=samples[0],last=samples.at(-1);
  if(evidence?.paintMs!==undefined)
    assert.ok(last.ms-first.ms>=9990 && last.ms-first.ms<=11000,'Unexpected public load duration');
  const sizes=samples.map(p=>p.bytes/1048576);
  return {ms:last.ms-first.ms,cpuMs:last.cpuMs-first.cpuMs,
    medianMiB:median(sizes),peakMiB:Math.max(...sizes),finalMiB:sizes.at(-1),...evidence};
}
