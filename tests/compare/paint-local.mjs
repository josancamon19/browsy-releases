// Low-priority, offscreen-only local sample. No Launch Services or app activation.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {mkdir,mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {temporaryProfile} from '../../scripts/agent.mjs';
import {startBrowser} from './process.mjs';
import {order,median,validateCounters} from './results.mjs';
import {documentHTML} from './navigation-page.mjs';
import {config,validate} from './desktop-navigation.mjs';

assert.equal(process.arch,'arm64');
assert.equal(process.platform,'darwin');
const work=process.argv[2];
assert.equal(process.argv.length,3);
assert.ok(work.startsWith(join(process.cwd(),'.build/paint.')) && !work.includes('/../'));
await mkdir('.build/comparisons',{recursive:true});
const out=await mkdtemp('.build/comparisons/page.');
console.log('Temporary signed-out profiles. Results in '+out);
const rounds=6;
const modes=['Browsy','Chrome'];
const {phases,bytes}=config;
const print=(bin,...args)=>execFileSync(bin,args,{encoding:'utf8'}).trim();
const command=await readFile(new URL('./page.js',import.meta.url),'utf8');
const versions=[];
const binaries=[];
for(const mode of modes) {
  const chrome=mode==='Chrome';
  const app=join(work,chrome?'Google Chrome.app':mode+'.app','Contents');
  const info=join(app,'Info.plist');
  const key=key=>print('plutil','-extract',key,'raw',info);
  const binary=join(app,'MacOS',chrome?'Google Chrome':'Browsy');
  if(chrome) {
    assert.equal(key('CFBundleIdentifier'),'com.google.Chrome');
  } else {
    assert.equal(key('CFBundleIdentifier'),'com.browsy.desktop.agent');
    assert.equal(key('BrowsyReleaseVersion'),'0.1.13');
    assert.equal(key('LSBackgroundOnly'),'true');
    const executable=await readFile(binary);
    for(const option of ['PartitionAllocAdjustSizeWhenInForeground','PartitionAllocLargeEmptySlotSpanRing'])
      assert.equal(executable.includes(option),true,mode+' '+option);
    assert.equal(executable.includes('--gc-memory-reducer-start-delay-ms=12000'),true);
  }
  const version=key('CFBundleShortVersionString');
  if(chrome) assert.match(version,/^\d+\.\d+\.\d+\.\d+$/);
  else assert.equal(version,'159.1.101.66');
  binaries.push({binary,name:mode,kind:chrome?'chrome':'browsy',meter:join(work,'meter')});
  versions.push(version);
}
const results={configuration:{revision:print('git','rev-parse','HEAD'),chip:print('sysctl','-n','machdep.cpu.brand_string'),
  system:print('sw_vers','-productVersion'),logicalCpus:+print('sysctl','-n','hw.logicalcpu'),
  ...config,rounds,modes,versions,settleMs:20000},runs:[]};
console.log(results.configuration);

async function measure(binary) {
  const profile=await temporaryProfile();
  const {promise,resolve,reject}=Promise.withResolvers();
  const controller=new AbortController(),{signal}=controller;
  const sleep=ms=>wait(ms,undefined,{signal});
  const root='/'+randomUUID()+'/';
  const cancel=()=>reject(stop.signal.reason);
  stop.signal.addEventListener('abort',cancel,{once:true});
  const visits=[];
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
    const remaining=clock+config.observeMs-performance.now();
    assert.ok(remaining>0,'Document was not ready during the fixed observation window');
    await sleep(remaining);
    clearInterval(poll);
    sample();
    validateCounters(samples);
    const start=samples[0],last=samples.at(-1);
    const values=samples.map(p=>p.bytes/1048576);
    const ms=last.ms-start.ms;
    assert.ok(ms>=2990 && ms<=3500 && samples.length>=10);
    visits.push({phase:phases[active],...timing,viewport:event.viewport,ms,cpuMs:last.cpuMs-start.cpuMs,
      medianMiB:median(values),peakMiB:Math.max(...values),samples:samples.length});
    if(visits.length<phases.length)return begin(res);
    phase='complete';
    res.end();
    resolve(visits);
  }
  const server=createServer((req,res)=>void handle(req,res).catch(reject));
  try {
    await mkdir(join(profile,'user'),{mode:0o700});
    stop.signal.throwIfAborted();
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    port=server.address().port;
    deadline=setTimeout(()=>reject(Error('Timed out at '+active+' '+phase)),52000);
    app=startBrowser({...binary,profile,signal,first:address(),traceSite:false},reject);
    return await promise;
  } finally {
    stop.signal.removeEventListener('abort',cancel);
    clearTimeout(deadline);
    clearInterval(poll);
    controller.abort();
    server.close();
    server.closeAllConnections();
    try {await app?.close();}
    finally {await rm(profile,{recursive:true,force:true,maxRetries:3});}
  }
}

function health() {
  const pressure=Number(print('sysctl','-n','kern.memorystatus_vm_pressure_level'));
  const oneMinute=Number(print('sysctl','-n','vm.loadavg').split(/\s+/)[1]);
  const stats=print('vm_stat').match(/Swapouts:\s+(\d+)/);
  const swapouts=Number(stats[1]);
  assert.equal(pressure,1);
  assert.ok(Number.isFinite(oneMinute)&&oneMinute>0&&oneMinute<12,'Mac currently too busy');
  assert.ok(Number.isSafeInteger(swapouts));
  return {pressure,oneMinute,swapouts};
}
const stop=new AbortController();
for(const sign of ['SIGINT','SIGTERM']) process.once(sign,()=>stop.abort(Error('Stopped by '+sign)));
const before=health();
for(let round=0;round<rounds;round++) {
  for(const binary of order(binaries,round)) {
    stop.signal.throwIfAborted();
    const initial=health();
    assert.equal(initial.swapouts,before.swapouts,'Pausing on swap activity');
    const visits=await measure(binary);
    assert.equal(visits.length,phases.length);
    const final=health();
    const trial={round:round+1,name:binary.name,initial,final,visits};
    results.runs.push(trial);
    console.log('Round',trial.round,binary.name,'FCP ms',visits.map(v=>v.fcpMs.toFixed(1)),
      'request ms',visits.map(v=>v.nav.requestStart.toFixed(1)),'memory MiB',visits.map(v=>Math.round(v.medianMiB)));
    await writeFile(join(out,'trial-'+results.runs.length+'.json'),JSON.stringify(trial)+'\n',{flag:'wx'});
    assert.equal(final.swapouts,before.swapouts,'Stopping on swap activity');
  }
}
assert.equal(results.runs.length,rounds*modes.length);
await writeFile(join(out,'navigation.json'),JSON.stringify(results,null,2)+'\n',{flag:'wx'});
for(const [i,phase] of phases.entries()) {
  console.log(phase+' — medians of six fresh sessions');
  console.table(modes.map(name=>{
    const visits=results.runs.filter(r=>r.name===name).map(r=>r.visits[i]);
    const read=pick=>Number(median(visits.map(pick)).toFixed(2));
    return {name,MiB:read(v=>v.medianMiB),cpuMs:read(v=>v.cpuMs),
      requestStartMs:read(v=>v.nav.requestStart),firstContentMs:read(v=>v.fcpMs)};
  }));
}
