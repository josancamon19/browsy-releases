// Test-only comparison of native polling in two adjacent fresh profiles.
// Neither build is installed or uploaded to the release.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {mkdir,rm,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {temporaryProfile} from '../../scripts/agent.mjs';
import {startBrowser} from './process.mjs';
import {probe} from './refresh-probe.mjs';
import {order,median,validateCounters} from './results.mjs';
import {documentHTML,expectedHash,rowCount} from './navigation-page.mjs';

const {RUNNER_TEMP,GITHUB_ACTIONS,RUNNER_ENVIRONMENT,GITHUB_REPOSITORY,GITHUB_REF}=process.env;
assert.equal(GITHUB_ACTIONS,'true');
assert.equal(RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(GITHUB_REPOSITORY,'josancamon19/browsy-releases');
assert.equal(GITHUB_REF,'refs/heads/verify/refresh-013');
assert.equal(process.arch,'arm64');
assert.equal(process.platform,'darwin');
const work=join(RUNNER_TEMP,'navigation');
const rounds=8;
const modes=['Measured','Paused'];
const phases=['new origin','same origin','return to controller origin'];
const print=(bin,...args)=>execFileSync(bin,args,{encoding:'utf8'}).trim();
const command=await readFile(new URL('./page.js',import.meta.url),'utf8');
const bytes=Buffer.byteLength(documentHTML);
const bodyHash=createHash('sha256').update(documentHTML).digest('hex');
const metrics=['fetchStart','domainLookupStart','domainLookupEnd','connectStart','connectEnd','requestStart','responseStart','responseEnd','domInteractive',
  'domContentLoadedEventEnd','loadEventEnd'];
const versions=[];
const binaries=[];
for(const mode of modes) {
  const app=join(work,mode+'.app','Contents');
  const info=join(app,'Info.plist');
  const key=key=>print('plutil','-extract',key,'raw',info);
  const binary=join(app,'MacOS','Browsy');
  assert.equal(key('LSBackgroundOnly'),'true');
  const executable=await readFile(binary);
  for(const option of ['PartitionAllocAdjustSizeWhenInForeground','PartitionAllocLargeEmptySlotSpanRing',
    '--gc-memory-reducer-start-delay-ms=12000','RAIL_SAMPLE '])
    assert.ok(executable.includes(option));
  const version=key('CFBundleShortVersionString');
  assert.equal(version,'159.1.101.66');
  binaries.push({binary,name:mode,kind:'browsy',meter:join(work,'meter')});
  versions.push(version);
}
const results={configuration:{revision:print('git','rev-parse','HEAD'),chip:print('sysctl','-n','machdep.cpu.brand_string'),
  system:print('sw_vers','-productVersion'),logicalCpus:+print('sysctl','-n','hw.logicalcpu'),
  bytes,bodyHash,expectedHash,rowCount,rounds,modes,versions,phases,settleMs:20000,observeMs:3000},runs:[]};
console.log(results.configuration);

function validate(event) {
  const {nav,hash,contentHeight,rows,fcpMs,paintCount}=event;
  assert.equal(rows,rowCount);
  assert.equal(contentHeight,rowCount*20);
  assert.equal(hash,expectedHash);
  assert.equal(paintCount,1);
  assert.equal(nav.type,'navigate');
  assert.equal(nav.encodedBodySize,bytes);
  assert.equal(nav.decodedBodySize,bytes);
  assert.ok(nav.transferSize>=bytes);
  assert.ok(Number.isFinite(fcpMs) && fcpMs>0 && fcpMs<3000);
  assert.ok(metrics.every((k,i)=>Number.isFinite(nav[k]) && nav[k]>=0 &&
    (!i || nav[k]>=nav[metrics[i-1]]-0.2)), 'Invalid navigation sequence');
  // Some renderers quantize paint times differently from network times.
  assert.ok(nav.responseStart<=fcpMs+4 && nav.loadEventEnd<3000);
  return {fcpMs,afterResponseMs:fcpMs-nav.responseStart,nav};
}

async function measure(binary) {
  const profile=await temporaryProfile();
  const {promise,resolve,reject}=Promise.withResolvers();
  const controller=new AbortController(),{signal}=controller;
  const sleep=ms=>wait(ms,undefined,{signal});
  const root='/'+randomUUID()+'/';
  const visits=[];
  const {receive,readings}=probe();
  const samples=[];
  let phase='setup',arm,clock,deadline,app,port,poll,active=-1;
  const address=(i=-1)=>'http://'+(i===0||i===1?'localhost':'127.0.0.1')+':'+port+root+(i<0?'':i+'/page');
  const sample=()=>{
    const point=app.sample();
    assert.ok(point.count>=3 && point.renderer.count>=1 && point.bytes>0);
    samples.push(point);
  };
  function begin(res) {
    ++active;
    phase='page';
    samples.length=0;
    sample();
    poll=setInterval(()=>{try{sample();}catch(error){reject(error);}},250);
    clock=performance.now();
    res.end(address(active));
  }
  async function handle(req,res) {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    const expected=new URL(address(active));
    if(req.headers.host!==expected.host || !req.url.startsWith(root))return res.writeHead(404).end();
    const path=req.url.slice(root.length);
    if(req.method==='GET') {
      if(active<0 && path===''){
        assert.equal(phase,'setup');
        phase='ready';
        return res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end(
          '<!doctype html><link rel="icon" href="data:,"><title>Benchmark</title><p>Ready</p><script src="page.js"></script>');
      }
      if(active<0 && path==='page.js')
        return res.writeHead(200,{'Content-Type':'text/javascript'}).end(command);
      if(active>=0 && path===active+'/page') {
        assert.equal(phase,'page');
        phase='report';
        return res.writeHead(200,{'Content-Type':'text/html;charset=utf-8','Content-Length':bytes}).end(documentHTML);
      }
      return res.writeHead(404).end();
    }
    assert.equal(req.method,'POST');
    assert.equal(path,active<0?phase:active+'/report');
    assert.equal(req.headers.origin,expected.origin);
    let data='';
    for await (const chunk of req) {data+=chunk;assert.ok(data.length<=4096);}
    const event=JSON.parse(data);
    assert.equal(event.hidden,false);
    assert.deepEqual(event.viewport,[1195,859,1]);
    if(phase==='ready') {
      phase='settle';
      arm=performance.now();
      await sleep(20000);
      phase='begin';
      return res.end();
    }
    if(phase==='begin') {
      const elapsed=performance.now()-arm;
      assert.ok(elapsed>=19990 && elapsed<=21000);
      return begin(res);
    }
    assert.equal(phase,'report');
    phase='sampling';
    const timing=validate(event);
    const offset=event.startEpochMs-(clock+performance.timeOrigin);
    assert.ok(Number.isFinite(offset) && offset>-12 && offset<1500,'Clock disagreement');
    const remaining=clock+3000-performance.now();
    assert.ok(remaining>0,'Document was not ready during the fixed observation window');
    await sleep(remaining);
    clearInterval(poll);
    sample();
    validateCounters(samples);
    const start=samples[0],last=samples.at(-1);
    const values=samples.map(p=>p.bytes/1048576);
    const ms=last.ms-start.ms;
    assert.ok(ms>=2990 && ms<=3500 && samples.length>=10);
    const refresh=readings(event.startEpochMs);
    assert.ok(refresh.every(e=>e.paused===(binary.name==='Paused')),'Refresh variant inactive');
    visits.push({phase:phases[active],...timing,offset,refresh,ms,cpuMs:last.cpuMs-start.cpuMs,
      medianMiB:median(values),peakMiB:Math.max(...values),samples:samples.length});
    if(visits.length<phases.length)return begin(res);
    phase='complete';
    res.end();
    resolve(visits);
  }
  const server=createServer((req,res)=>void handle(req,res).catch(reject));
  try {
    await mkdir(join(profile,'user'),{mode:0o700});
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    port=server.address().port;
    deadline=setTimeout(()=>reject(Error('Timed out at '+active+' '+phase)),52000);
    app=startBrowser({...binary,profile,signal,first:address(),traceSite:false},reject);
    app.observe(receive);
    return await promise;
  } finally {
    clearTimeout(deadline);
    clearInterval(poll);
    controller.abort();
    server.close();
    server.closeAllConnections();
    try {await app?.close();}
    finally {await rm(profile,{recursive:true,force:true,maxRetries:3});}
  }
}

for(let round=0;round<rounds;round++) {
  for(const binary of order(binaries,round)) {
    const visits=await measure(binary);
    assert.equal(visits.length,phases.length);
    assert.ok(visits.some(v=>v.refresh.some(e=>e.atMs>=0 && e.visible)),'No visible sidebar updates');
    results.runs.push({round:round+1,name:binary.name,visits});
    console.log('Round',round+1,'of',rounds,binary.name,'request ms',visits.map(v=>v.nav.requestStart.toFixed(1)),
      'FCP ms',visits.map(v=>v.fcpMs.toFixed(1)),'calls',visits.map(v=>v.refresh.length));
  }
}
assert.equal(results.runs.length,rounds*modes.length);
await writeFile(join(RUNNER_TEMP,'navigation.json'),JSON.stringify(results,null,2)+'\n',{flag:'wx'});
