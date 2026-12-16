import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import {evidence,jobRound,requireHosted,rounds,verifyForeground} from '../scripts/desktop-benchmark.mjs';

test('the foreground job refuses local, self-hosted and non-arm64 execution',()=>{
  const env={GITHUB_ACTIONS:'true',RUNNER_ENVIRONMENT:'github-hosted',RUNNER_OS:'macOS',RUNNER_ARCH:'ARM64',
    RUNNER_TEMP:'/tmp/runner',GITHUB_JOB:'desktop',GITHUB_WORKFLOW_REF:'owner/repo/.github/workflows/desktop-benchmark.yml@main'};
  requireHosted(env,'darwin','arm64');
  for(const key of Object.keys(env))
    assert.throws(()=>requireHosted({...env,[key]:undefined},'darwin','arm64'),/GitHub-hosted/);
  assert.throws(()=>requireHosted({...env,RUNNER_ENVIRONMENT:'self-hosted'},'darwin','arm64'));
  assert.throws(()=>requireHosted(env,'darwin','x64'));
  assert.throws(()=>requireHosted(env,'linux','arm64'));
});

test('AppKit must identify the expected bundle and its exact executable before timing',async()=>{
  const canonical=async path=>{
    if(path.includes('missing')) throw Error('No such file: '+path);
    return path.replace(/^\/private\/tmp\//,'/tmp/');
  };
  for(const [name,binary,id] of [
    ['Browsy','Browsy','com.browsy.desktop'],['Chrome','Google Chrome','com.google.Chrome'],
    ['Safari','Safari','com.apple.Safari'],
  ]) {
    const path='/tmp/fixture/'+binary+'.app';
    const executable=path+'/Contents/MacOS/'+binary;
    const app={id,pid:42,path:'/private'+path,active:true,executable:'/private'+executable};
    const check=entry=>verifyForeground(name,path,[entry],canonical);
    assert.equal(await check(app),42);
    for(const wrong of [undefined,'relative',executable+' Helper','/other'+executable,'/missing'+executable])
      await assert.rejects(check({...app,executable:wrong}),{message:'Desktop executable did not match the installed app'});
    await assert.rejects(check({...app,path:'/other'+path}),/Different desktop app/);
    await assert.rejects(check({...app,pid:0}),/Different desktop app/);
    await assert.rejects(check({...app,active:false}),/running and active/);
  }
});

test('six rounds cover every desktop order with two turns per position',()=>{
  assert.equal(rounds.length,6);
  assert.equal(new Set(rounds.map(row=>row.join(','))).size,6);
  for(const row of rounds) assert.deepEqual(row.toSorted(),['Browsy','Chrome','Safari']);
  for(let i=0;i<3;i++) for(const name of rounds[0])
    assert.equal(rounds.filter(row=>row[i]===name).length,2);
});

test('each clean desktop runs exactly one complete permutation',()=>{
  for(let i=0;i<rounds.length;i++) assert.deepEqual(jobRound(String(i+1)),{round:i+1,names:rounds[i]});
  for(const value of [null,undefined,'',1,'0','7','01','3.0','3\n','1/2'])
    assert.throws(()=>jobRound(value));
});

// Exercise the actual progress page in a VM. Nothing starts a browser or
// makes a network request, even on a Mac with a signed-in Safari profile.
async function simulate(interrupt) {
  let worker,tick,clock=100,stopped=false,stoppedAtReport;
  const posts=[],requests=[],events={};
  const label={getBoundingClientRect:()=>({left:0,top:0,right:128,bottom:32,width:128,height:32})};
  const listen=(type,handler)=>events[type]=handler;
  const document={querySelector:()=>label,hidden:false,addEventListener:listen};
  const script=await readFile(new URL('compare/desktop.js',import.meta.url),'utf8');
  runInNewContext(script,{
    Worker:class {
      constructor(path) { assert.equal(path,'worker.js'); worker=this; }
      postMessage(job) { posts.push(structuredClone(job)); }
      terminate() { stopped=true; }
    },
    innerWidth:interrupt==='cropped'?100:310,innerHeight:160,devicePixelRatio:2,document,
    window:{addEventListener:listen},location:{replace(){}},
    requestAnimationFrame:fn=>tick=fn,performance:{now:()=>clock},
    fetch:async(phase,{body})=>{
      if(phase==='done') stoppedAtReport=stopped;
      requests.push([phase,JSON.parse(body)]);
      clock+=40;
      return {ok:true};
    },
  });
  await worker.onmessage({data:{version:'5.9.3'}});
  clock+=200;
  document.hidden=interrupt==='background';
  await worker.onmessage({data:{outputs:Array(4)}});
  if(document.hidden || interrupt==='cropped') {
    assert.deepEqual(posts,[{count:4,start:-4}]);
    assert.deepEqual(requests.map(([phase])=>phase),['ready','begin','failed']);
    return requests[1][1];
  }
  for(let i=1;i<=30;i++) {
    tick(clock+=16);
    await worker.onmessage({data:{progress:i*6}});
  }
  if(interrupt==='hidden') {
    document.hidden=true;
    events.visibilitychange();
    document.hidden=false;
  } else if(interrupt==='blur' || interrupt==='resize') events[interrupt]();
  const outputs=Array.from({length:180},()=>({ms:1,hash:'0'.repeat(64)}));
  await worker.onmessage({data:{outputs}});
  assert.deepEqual(posts,[{count:4,start:-4},{count:180,start:0}]);
  assert.deepEqual(requests.map(([phase])=>phase),['ready','begin','done']);
  assert.deepEqual(requests[1][1],{hidden:false,visible:true,warmups:4,viewport:[310,160,2]});
  assert.equal(stoppedAtReport,false,'Keep the compiler alive until the final resource snapshot');
  assert.equal(stopped,true,'Release the compiler after acknowledgement');
  assert.equal(label.textContent,'180 / 180');
  return requests[2][1];
}

test('a hidden tab and a cropped progress box stop before timing with distinct evidence',async()=>{
  assert.deepEqual(await simulate('background'),{hidden:true,visible:false,warmups:4,viewport:[310,160,2]});
  assert.deepEqual(await simulate('cropped'),{hidden:false,visible:false,warmups:4,viewport:[100,160,2]});
});

test('elapsed time excludes setup, warmup and transport, and all outputs must match',async()=>{
  const event=await simulate();
  assert.deepEqual(event.viewport,[310,160,2]);
  assert.equal(event.elapsedMs,480);
  assert.equal(event.visible,true);
  assert.equal(event.frames.length,29);
  assert.throws(()=>evidence(event,100),/clocks/);
  assert.throws(()=>evidence({...event,progress:event.progress.slice(1)},490),/progress/);
  assert.throws(()=>evidence(event,490),/Compiler output differs/);
  for(const interruption of ['hidden','blur','resize']) {
    const interrupted=await simulate(interruption);
    assert.throws(()=>evidence(interrupted,490),/hidden/);
  }
});
