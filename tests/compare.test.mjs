import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

import {validateLoad} from './compare/evidence.mjs';
import {singleMetrics} from './compare/single.mjs';
import {checkCompilation} from './compare/compiler.mjs';
import {memorySeries,timeline} from './compare/timeline.mjs';
import {validateStep,recordRetention} from './compare/trial.mjs';
import {fixture,tasks} from './compare/fixture.mjs';
import {order,median,metrics} from './compare/results.mjs';
import {startBrowser} from './compare/process.mjs';
import {comparisonBrowsers,engineSources,frameworkVersion} from './compare/browsers.mjs';

test('engine comparison measures a single Chrome and two distinct background hosts',()=>{
  const work='/work';
  const env={BROWSY_COMPARE_DIA:'/Volumes/Test/Dia.app',BROWSY_COMPARE_ARC:'1',
    BROWSY_COMPARE_CHROME:'/work/stable/Google Chrome.app'};
  const read=app=>app===env.BROWSY_COMPARE_DIA?engineSources.dia:app==='/Applications/Arc.app'?
    engineSources.arc:app.endsWith('Kit.app')?frameworkVersion:'159.0.1';
  const hash=host=>host==='/work/ArcKit.app'?engineSources.arcCDHash:engineSources.diaCDHash;
  const result=comparisonBrowsers(work,'engines',env,read,hash);
  assert.equal(result.mode,'compiler');
  assert.deepEqual(result.sources,engineSources);
  assert.deepEqual(result.browsers.map(({name,kind})=>[name,kind]),[
    ['Browsy','browsy'],['Chrome','chrome'],['ArcCore (engine only)','arc-core'],['Dia (engine only)','arc-core'],
  ]);
  assert.deepEqual(result.browsers.map(r=>r.binary),[
    '/work/Browsy Comparison.app/Contents/MacOS/Browsy',
    '/work/stable/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/work/ArcKit.app/Contents/MacOS/ArcKit','/work/DiaKit.app/Contents/MacOS/ArcKit',
  ]);
  // A version match alone cannot tell the frameworks apart.
  assert.throws(()=>comparisonBrowsers(work,'engines',env,read,()=>engineSources.arcCDHash),/identity/);
  assert.throws(()=>comparisonBrowsers(work,'engines',env,p=>p.endsWith('Dia.app')?'1.63.0':read(p),hash),/identity/);
  assert.throws(()=>comparisonBrowsers(work,'engines',env,p=>p.endsWith('DiaKit.app')?'0.0':read(p),hash),/host version/);
  for(const value of ['',undefined,'Dia.app'])
    assert.throws(()=>comparisonBrowsers(work,'engines',{BROWSY_COMPARE_DIA:value},read,hash),/absolute Dia/);
});

test('ordinary comparisons preserve both Chrome entries and ignore a Dia path',()=>{
  const env={BROWSY_COMPARE_CHROME:'/second/Google Chrome.app',BROWSY_COMPARE_ARC:'1',BROWSY_COMPARE_DIA:'/Dia.app'};
  const read=()=> '159.1';
  const result=comparisonBrowsers('/work','compiler',env,read,()=>assert.fail('unrequested engine'));
  assert.equal(result.mode,'compiler');
  assert.equal(result.sources,undefined);
  assert.deepEqual(result.browsers.map(b=>b.name),['Browsy','Chrome','Chrome additional','ArcCore (engine only)']);
  assert.equal(result.browsers[1].binary,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  const basic=comparisonBrowsers('/work','tabs',{},read);
  assert.equal(basic.mode,'tabs');
  assert.deepEqual(basic.browsers.map(b=>b.name),['Browsy','Chrome']);
});

test('comparison startup watches memory pressure before the first workload sample',async t=>{
  const profile=await mkdtemp(join(tmpdir(),'browsy-startup-'));
  const binary=join(profile,'sleeper'),meter=join(profile,'mock-meter');
  await writeFile(binary,'#!/bin/sh\nexec /bin/sleep 10\n',{mode:0o700});
  await writeFile(meter,'#!/bin/sh\necho \'{"pressure":2}\'\n',{mode:0o700});
  const failure=Promise.withResolvers();
  const child=startBrowser({name:'Test',kind:'browsy',binary,meter,profile,
    first:'http://127.0.0.1/',signal:new AbortController().signal},failure.reject);
  const deadline=setTimeout(()=>failure.reject(Error('No reading during setup')),3000);
  t.after(async()=>{
    clearTimeout(deadline);
    await child.close();
    await rm(profile,{recursive:true,force:true});
  });
  await assert.rejects(failure.promise,/memory pressure/);
});

test('macOS sampler measures children in milliseconds and retains CPU after exit',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'browsy-meter.'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const meter=join(dir,'meter');
  execFileSync('xcrun',['clang','-arch','arm64','-O2','-Wall','-Wextra','-Werror','tests/compare/meter.c','-o',meter]);
  // Keep the parent alive for the same three checkpoints as a browser with
  // a renderer. process.cpuUsage is independent of the sampler's Mach clock.
  const root=spawn(process.execPath,['-e',`
    const child=require('node:child_process').spawn(process.execPath,['-e',\`
      process.stdin.on('data',command=>{
        if(String(command).trim()==='stop') process.exit(0);
        const start=process.cpuUsage();
        let used=0;
        do {
          for(let i=0;i<50000;i++) Math.sqrt(i);
          const {user,system}=process.cpuUsage(start);
          used=user+system;
        } while(used<100000);
        console.log(used/1000);
      });
      console.log('ready');
    \`],{stdio:['pipe','inherit','inherit']});
    child.on('exit',()=>console.log('exited'));
    process.stdin.on('data',data=>child.stdin.write(data));
    process.stdin.on('end',()=>process.exit());
  `],{stdio:['pipe','pipe','inherit']});
  t.after(()=>root.stdin.end());
  const lines=createInterface({input:root.stdout})[Symbol.asyncIterator]();
  assert.equal((await lines.next()).value,'ready');
  const read=(...flags)=>JSON.parse(execFileSync(meter,[String(root.pid),...flags],{encoding:'utf8'}));
  const start=read();
  assert.equal('gpu' in start,false,'GPU and other services use the same helper name');
  assert.equal('renderers' in start,false);
  assert.deepEqual(read('--renderers').renderers,[]);
  assert.equal(start.count,2);
  assert.ok(start.bytes>1e6 && start.bytes===start.browser.bytes+start.other.bytes);
  root.stdin.write('work\n');
  const expected=Number((await lines.next()).value);
  const busy=read();
  assert.ok(Math.abs((busy.cpuMs-start.cpuMs)-expected)<10,JSON.stringify({start,busy,expected}));
  root.stdin.write('stop\n');
  assert.equal((await lines.next()).value,'exited');
  const end=read();
  assert.equal(end.count,1);
  assert.ok(end.cpuMs>=busy.cpuMs && end.cpuMs<busy.cpuMs+50);
  assert.ok(end.bytes<busy.bytes);
  const exit=once(root,'exit');
  root.stdin.end();
  await exit;
  assert.throws(read);
});

test('the public site controller rechecks the viewport and visibility just before navigation',async ()=>{
  const source=await readFile(new URL('compare/page.js',import.meta.url),'utf8');
  const reports=[];
  const page={
    requestAnimationFrame:callback=>callback(),location:{replace:url=>reports.push(url)},
    document:{hidden:false},innerWidth:1195,innerHeight:859,devicePixelRatio:1,
    fetch:async (phase,{body})=>{
      reports.push([phase,JSON.parse(body)]);
      // Simulate a resize while the server holds the first request.
      page.innerWidth=1190;
      page.document.hidden=true;
      return {text:async ()=>phase==='begin'?'https://example.test/':''};
    },
  };
  await runInNewContext(source,page);
  assert.deepEqual(reports,[
    ['ready',{viewport:[1195,859,1],hidden:false}],
    ['begin',{viewport:[1190,859,1],hidden:true}],
    'https://example.test/',
  ]);
});

test('comparisons require equivalent visible work, rendering and hardware acceleration',()=>{
  const task=tasks[0];
  const ready={event:'ready',hidden:false,viewport:[1195,859,1],paint:27,renderer:'ANGLE Metal Renderer: Apple M1 Max',accelerated:true};
  validateStep(task,ready);
  const masked={...ready,renderer:'Brave'};
  validateStep(task,masked,'browsy');
  assert.throws(()=>validateStep(task,masked,'chrome'));
  assert.throws(()=>validateStep(task,{...masked,accelerated:false},'browsy'));
  for(const changes of [{hidden:true},{viewport:[1440,813,1]},{paint:null},{renderer:'SwiftShader'}])
    assert.throws(()=>validateStep(task,{...ready,...changes}));
  const wrong={...ready,event:'done',elapsed:2500,values:Array(task.steps).fill(''),lag:Array(task.steps).fill(1)};
  assert.throws(()=>validateStep(task,wrong),/output/);
  assert.throws(()=>validateStep(task,{...wrong,values:[]}));
  assert.throws(()=>validateStep(task,{...wrong,elapsed:1}),/last action/);
});

test('a prepared profile reuses exactly one setup page and rejects duplicate restores',async t=>{
  const failures=[];
  const server=await fixture(new Map(),()=>{},error=>failures.push(error));
  t.after(server.close);
  const setup=await fetch(server.setup);
  assert.equal(setup.status,200);
  await setup.text();
  await server.primed;
  assert.equal(server.visits,1);
  const next=await fetch(server.setup,{redirect:'manual'});
  assert.equal(next.status,302);
  assert.equal(next.headers.get('location'),server.urls[0]);
  const inbox=await fetch(server.urls[0]);
  assert.match(await inbox.text(),/data-viewport="1195,859,1"/);
  assert.equal(server.visits,2);
  assert.equal((await fetch(server.setup,{redirect:'manual'})).status,400);
  assert.match(failures[0].message,/additional startup tab/);
});

test('all four original documents must survive idle with only the editor active',()=>{
  const seen=new Set();
  const record=(app,hidden=true,discarded=false,started=1001)=>
    recordRetention(seen,{app,hidden,discarded,started},1000);
  assert.throws(()=>record('inbox',true,false,999),/overlap/);
  assert.throws(()=>record('other'),/Unexpected/);
  assert.throws(()=>record('inbox',true,true),/discarded/);
  assert.throws(()=>record('editor'),/visibility/);
  assert.throws(()=>record('chat',false),/visibility/);
  assert.equal(record('calendar'),false);
  assert.throws(()=>record('calendar'),/Unexpected/);
  assert.equal(record('editor',false),false);
  assert.equal(record('inbox'),false);
  assert.equal(record('chat'),true);
});

test('the trial order balances position and every pair of neighbors',()=>{
  const names=['a','b','c','d'];
  const runs=Array.from({length:4},(_,i)=>order(names,i));
  const pairs=runs.flatMap(row=>row.slice(1).map((name,i)=>row[i]+name));
  assert.equal(new Set(pairs).size,12);
  for(const [i,row] of runs.entries()) {
    assert.deepEqual(row.toSorted(),names);
    assert.deepEqual(runs.map(run=>run[i]).toSorted(),names);
  }
  assert.deepEqual(order(names.slice(0,2),1),['b','a']);
});

test('site offsets rotate the first visitor without shifting mirrored rounds',()=>{
  for(const names of [['a','b'],['a','b','c'],['a','b','c','d']]) {
    for(let site=0;site<5;site++) {
      const first=site%names.length;
      const rotated=names.slice(first).concat(names.slice(0,first));
      assert.equal(order(names,0,site)[0],names[first]);
      for(let round=0;round<names.length;round++) {
        const row=order(rotated,round);
        assert.deepEqual(order(names,round,site),row);
        if(names.length%2)assert.deepEqual(order(names,round+names.length,site),row.reverse());
      }
    }
  }
});

test('CPU, footprint and timing metrics keep initialization, work and idle separate',()=>{
  const point=(ms,cpuMs,mib)=>({ms,cpuMs,bytes:mib*1048576,count:6});
  const marks={first:point(100,300,100),inbox:point(1100,1900,160),worked:point(3100,2400,280),
    idle:point(4100,2450,272),end:point(8100,2490,260)};
  const samples=[marks.inbox,point(2000,2000,320),marks.worked,marks.idle,point(6100,2470,266),marks.end];
  const result=metrics({marks,samples,
    steps:[{lag:[1.5,2,3],paint:50}]});
  const fixed=idle=>metrics({marks,samples,idle,steps:[{lag:[20],paint:50}]});
  assert.equal(fixed(4000).idleCpuMs,40);
  for(const ms of [1000,6000]) assert.throws(()=>fixed(ms),/idle duration/);
  assert.equal(result.startupCpuMs,1900);
  assert.equal(result.activeCpuMs,500);
  assert.equal(result.activeCorePct,25);
  assert.equal(result.activeMs,2000);
  assert.equal(result.activePeakMiB,320);
  assert.equal(result.idleMiB,266);
  assert.equal(result.finalMiB,260);
  assert.equal(result.idleCorePct,1);
  const resumed=point(13000,2590,262),finished=point(14000,2790,280);
  const continued=metrics({marks:{...marks,resumed,finished},
    samples:[marks.first,...samples,point(9600,2500,262),point(11500,2530,262),resumed,finished],
    steps:[{lag:[1.5,2,3],paint:50}],resume:{lag:[17,18,22]}});
  assert.equal(continued.idleMiB,266);
  assert.equal(continued.totalCpuMs,2490);
  assert.equal(continued.resumeMs,1000);
  assert.equal(continued.resumeMiB,271);
  assert.equal(continued.resumeCpuMs,200);
  assert.equal(continued.resumeFirstLagMs,17);
  assert.equal(continued.resumeP95LagMs,22);
  assert.equal(continued.finishedCpuMs,2790);
  assert.equal(median([3,1,6,2]),2.5);
  assert.throws(()=>metrics({marks:{...marks,worked:point(3100,100,300)},samples:[],steps:[]}));
});

test('public pages require a matching successful document, decoded size and paint in the same navigation',()=>{
  const site={url:'https://example.org/test',minBytes:100000};
  const data={navigationId:'abcd',requestId:'42',url:site.url};
  const event=(name,data,ts=1000,pid=8)=>({pid,name,ts,args:{data}});
  const entries=[
    event('navigationStart',{navigationId:data.navigationId,documentLoaderURL:site.url}),
    event('ResourceSendRequest',data),
    event('ResourceReceiveResponse',{...data,statusCode:200,mimeType:'text/html'}),
    event('ResourceFinish',{...data,decodedBodyLength:234567}),
    event('firstContentfulPaint',data,151000),
    event('largestContentfulPaint::Candidate',{...data,size:100000},181000),
  ];
  assert.deepEqual(validateLoad(site,entries),{bytes:234567,paintMs:150,largestMs:180,area:100000,requests:1});
  // Extra processes (spares, iframe and extension renderers) cannot stand in
  // for a renderer that exited between navigation and the last edit.
  validateLoad(site,entries,new Set([7,8,9]));
  assert.throws(()=>validateLoad(site,entries,new Set([7,9,10,11])),/renderer/);
  for(const [i,extra] of [[0,{documentLoaderURL:'https://example.org/challenge'}],[1,{url:'https://example.org/other'}],
    [2,{statusCode:403}],[2,{requestId:'wrong'}],[3,{decodedBodyLength:5000}],[4,{navigationId:'wrong'}],
    [5,{size:0}]]) {
    const copy=structuredClone(entries);
    Object.assign(copy[i].args.data,extra);
    assert.throws(()=>validateLoad(site,copy));
  }
  const other=structuredClone(entries);
  other[4].pid=1234;
  assert.throws(()=>validateLoad(site,other));
  assert.throws(()=>validateLoad(site,entries.slice(0,4)));
  // A JavaScript application can paint an empty shell even if its bundles fail.
  const app={...site,scriptRoot:'https://example.org/assets/'};
  assert.throws(()=>validateLoad(app,entries),/scripts/);
  const script=id=>[
    event('ResourceSendRequest',{url:app.scriptRoot+id+'.js',requestId:id}),
    event('ResourceReceiveResponse',{statusCode:200,mimeType:'application/javascript',requestId:id}),
    event('ResourceFinish',{decodedBodyLength:128,requestId:id}),
  ];
  assert.throws(()=>validateLoad(app,[...entries,...script('a'),...script('a')]),/scripts/);
  assert.throws(()=>validateLoad(app,[...entries,...script('a'),...script('b').slice(0,2)]),/scripts/);
  validateLoad(app,[...entries,...script('a'),...script('b')]);
});

test('public page CPU starts immediately before navigation and keeps memory for the whole tree',()=>{
  const point=(ms,cpuMs,mib)=>({ms,cpuMs,bytes:mib*1048576});
  const trial={name:'example',samples:[point(21000,3200,250),point(21400,3500,450),
    ...[23000,25000,27000,29000].map(ms=>point(ms,3900,300)),point(31000,4000,300)],
    evidence:{paintMs:170,bytes:200000}};
  assert.deepEqual(singleMetrics(trial),{
    ms:10000,cpuMs:800,medianMiB:300,peakMiB:450,finalMiB:300,paintMs:170,bytes:200000,
  });
  assert.throws(()=>singleMetrics({...trial,samples:trial.samples.toReversed()}));
  assert.throws(()=>singleMetrics({...trial,samples:trial.samples.filter(s=>s.ms!==25000)}),/gap/);
  assert.throws(()=>singleMetrics({...trial,samples:trial.samples.slice(0,-1)}),/duration/);
  assert.throws(()=>singleMetrics({...trial,samples:[...trial.samples,point(32500,4400,300)]}),/duration/);
});

test('compiler results require identical progress updates, correct output and a responsive page',()=>{
  const outputs=Array.from({length:180},()=>({ms:15,hash:'not the reference'}));
  const frames=Array(210).fill(16);
  assert.throws(()=>checkCompilation({outputs:outputs.slice(1),frames}));
  const progress=Array.from({length:30},(_,i)=>(i+1)*6);
  assert.throws(()=>checkCompilation({outputs,frames:[],progress}),/animation/);
  assert.throws(()=>checkCompilation({outputs,frames,progress:progress.slice(1)}),/progress/);
  assert.throws(()=>checkCompilation({outputs,frames,progress:progress.toReversed()}),/progress/);
  assert.throws(()=>checkCompilation({outputs,frames,progress}),/Compiler output/);
});

test('memory timeline aligns on the start of work, excludes setup and uses medians at equal elapsed time',()=>{
  const trial=(name,start,value)=>({
    name,version:'159.0',warm:true,marks:{inbox:{ms:start},idle:{ms:start+500},end:{ms:start+1000}},
    samples:[[-100,900],[0,value],[490,value+40],[1000,value+2]].map(([ms,mib])=>
      ({ms:start+ms,bytes:mib*1048576})),
  });
  const runs=[trial('Browsy',90,100),trial('Browsy',30,300),trial('Browsy',250,110),
    trial('Chrome',220,150),trial('Chrome',42,200),trial('Chrome',800,400)];
  const series=memorySeries(runs);
  assert.deepEqual(series.seconds,[0,.5,1]);
  assert.deepEqual(series.lines[0].values,[110,150,112]);
  assert.deepEqual(series.lines[1].values,[200,240,202]);
  assert.equal(series.idleAt,.5);
  const svg=timeline(runs);
  assert.match(svg,/Chrome 159/);
  assert.doesNotMatch(svg,/NaN|undefined/);
});

test('the timeline groups both Chrome versions together regardless of launch order',()=>{
  const trial=(name,version)=>({
    name,version,marks:{inbox:{ms:1},idle:{ms:501},end:{ms:1001}},
    samples:[{ms:1,bytes:1048576},{ms:1001,bytes:2097152}],
  });
  const rows=[trial('Browsy'),trial('Chrome','144.0'),trial('ArcCore (engine only)'),trial('Chrome additional','159.0')];
  assert.deepEqual(memorySeries(rows).lines.map(l=>l.label),
    ['Browsy','Chrome 144','Chrome 159','ArcCore (engine only)']);
  rows[1].version='159.1';
  assert.deepEqual(memorySeries(rows).lines.map(l=>l.label),
    ['Browsy','Chrome 159.1','Chrome 159.0','ArcCore (engine only)']);
});

test('tab and single-page metrics reject counter reversals hidden between valid endpoints',()=>{
  const point=(ms,cpuMs)=>({ms,cpuMs,bytes:1048576,count:3});
  const marks={first:point(100,10),inbox:point(200,20),worked:point(400,40),
    idle:point(500,50),end:point(600,50)};
  const run=middle=>({marks,steps:[{lag:[1],paint:20}],
    samples:[marks.first,marks.inbox,middle,marks.worked,marks.idle,marks.end]});
  for(const measure of [metrics,singleMetrics]) {
    // An idle browser can use no CPU between samples. Its elapsed clock must advance.
    assert.doesNotThrow(()=>measure(run(point(300,20))));
    for(const ms of [190,200,NaN]) {
      assert.throws(()=>measure(run(point(ms,30))),/elapsed time/);
    }
    for(const cpuMs of [19.999999,41,NaN]) {
      assert.throws(()=>measure(run(point(300,cpuMs))),/CPU counter/);
    }
  }
});

function publicTrace() {
  const site={url:'https://example.invalid/',minBytes:100,scriptRoot:'https://example.invalid/assets/'};
  const events=[];
  const add=(name,data,frame,ts=1000)=>events.push({name,pid:7,ts,args:{data,frame}});
  const navigationId='target';
  add('navigationStart',{navigationId,documentLoaderURL:site.url,isOutermostMainFrame:true},'main');
  for(const requestId of ['doc','one','two']) {
    const doc=requestId==='doc';
    add('ResourceSendRequest',{requestId,frame:'main',url:doc?site.url:site.scriptRoot+requestId+'.js'});
    add('ResourceReceiveResponse',{requestId,statusCode:200,mimeType:doc?'text/html':'application/javascript'});
    add('ResourceFinish',{requestId,didFail:false,decodedBodyLength:512});
  }
  add('firstContentfulPaint',{navigationId},'main',51000);
  add('largestContentfulPaint::Candidate',{navigationId,size:360},'main',101000);
  const event=(name,id)=>events.find(e=>e.name===name && e.args.data.requestId===id);
  return {events,event,load:()=>validateLoad(site,events)};
}

test('partial transfers with decoded bytes cannot prove a successful load',()=>{
  for(const id of ['doc','one']) {
    const {event,load}=publicTrace();
    event('ResourceFinish',id).args.data.didFail=true;
    assert.throws(load,id==='doc'?/document/:/scripts/);
  }
});

test('documents and application scripts must finish within ten seconds of navigation',()=>{
  for(const id of ['doc','two']) {
    const {event,load}=publicTrace();
    const finish=event('ResourceFinish',id);
    finish.ts=10_001_000;
    assert.equal(load().requests,3);
    finish.ts++;
    assert.throws(load,id==='doc'?/document/:/scripts/);
  }
});

test('use the latest in-window paint even when trace records arrive out of order',()=>{
  const {events,event,load}=publicTrace();
  const name='largestContentfulPaint::Candidate';
  const candidate=event(name);
  events.push({...candidate,ts:21000},{...candidate,ts:10_001_001});
  assert.equal(load().largestMs,100);
  candidate.ts=10_001_000;
  assert.equal(load().largestMs,10000);
  event('firstContentfulPaint').ts=10_001_001;
  assert.throws(load,/paint/);
});

test('another frame in the same process cannot supply a document or application script',()=>{
  const {event,load}=publicTrace();
  event('ResourceSendRequest','doc').args.data.frame='child';
  assert.throws(load,/document/);
  event('ResourceSendRequest','doc').args.data.frame='main';
  event('ResourceSendRequest','one').args.data.frame='child';
  assert.throws(load,/scripts/);
  delete event('navigationStart').args.frame;
  assert.throws(load,/scripts/);
  delete event('ResourceSendRequest','one').args.data.frame;
  assert.equal(load().requests,3);
});

test('a same-address child frame leaves valid main-frame evidence intact',()=>{
  const {events,load}=publicTrace();
  const [navigation,request]=structuredClone(events.slice(0,2));
  navigation.args.data.isOutermostMainFrame=false;
  navigation.args.frame=request.args.data.frame='child';
  request.args.data.requestId='other';
  events.unshift(navigation,request);
  assert.equal(load().requests,3);
});
