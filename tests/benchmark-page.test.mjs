import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {prepareBenchmark,versionedIcons} from '../scripts/prepare-benchmark.mjs';
import {setup} from '../web/benchmark.js';

test('only the public page, exact worker, compiler and notices are staged',async t=>{
  const root=await mkdtemp(join(tmpdir(),'browsy-benchmark-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'benchmark');
  const load=async()=>({script:'compiler',license:'license',thirdParty:'notices',other:'private'});
  await assert.rejects(prepareBenchmark(root,async()=>({script:'incomplete'}),'1.2.3'),/LICENSE/);
  assert.deepEqual(await readdir(root),[]);
  await prepareBenchmark(root,load,'1.2.3');
  await assert.rejects(prepareBenchmark(root,load,'1.2.3'),{code:'EEXIST'});
  assert.deepEqual((await readdir(dir)).sort(),[
    'LICENSE.txt','ThirdPartyNoticeText.txt','benchmark.css','benchmark.js','index.html','typescript.js','worker.js'
  ]);
  const read=name=>readFile(join(dir,name),'utf8');
  assert.equal(await read('worker.js'),await readFile('tests/compare/worker.js','utf8'));
  assert.equal(await read('typescript.js'),'compiler');
  assert.equal(await read('LICENSE.txt'),'license');
  assert.equal(await read('ThirdPartyNoticeText.txt'),'notices');
  const html=await read('index.html');
  assert.equal(html.split('/browsy.png?v=1.2.3"').length,3);
  assert.throws(()=>versionedIcons(html,'1.2.3" onclick="oops'),/version/);
  assert.match(html,/href="\/performance\.html"/);
  assert.match(html,/<script type="module" src="\/benchmark\/benchmark.js"><\/script>/);
  assert.doesNotMatch(html+await read('benchmark.css')+await read('benchmark.js'),
    /https?:\/\/|<style| style=|fetch\(|sendBeacon|XMLHttpRequest|\.cookie|localStorage|innerHTML|tests\/compare|\/Users\//);
});

// Simulate the event order without running a compiler or opening a browser.
const reference=(await readFile('tests/compare/compiler.mjs','utf8')).match(/'([a-f0-9]{64})'/)[1];
const outputs=n=>Array.from({length:n},()=>({hash:'0'.repeat(64),ms:4}));
function fixture() {
  const ui={run:{disabled:true},activity:{hidden:true},status:{},result:{textContent:''},progress:{},count:{}};
  const listen=function(name,fn){this[name]=fn;};
  const page={
    document:{getElementById:id=>ui[id],addEventListener:listen},addEventListener:listen,
    now:0,performance:{now:()=>page.now},requestAnimationFrame:fn=>{page.tick=fn;},cancelAnimationFrame(){},
    setTimeout:fn=>{page.timeout=fn;},clearTimeout(){},
    checks:0,crypto:{subtle:{async digest(method,data) {
      assert.equal(method,'SHA-256');
      page.checks++;
      page.now+=100;
      if(new TextDecoder().decode(data)!=='0'.repeat(36*64))return new Uint8Array(32);
      return Buffer.from(reference,'hex');
    }}},
    Worker:class {
      constructor(url){assert.ok(url.endsWith('/worker.js'));page.worker=this;}
      postMessage(command){this.command=command;}
      send(data){return this.onmessage({data});}
      terminate(){this.stopped=true;}
    }
  };
  setup(page);
  async function start() {
    ui.run.onclick();
    const worker=page.worker;
    await worker.send({version:'5.9.3'});
    assert.deepEqual(worker.command,{count:4,start:-4});
    page.now=5000;
    await worker.send({outputs:outputs(4)});
    assert.deepEqual(worker.command,{count:180,start:0});
    return worker;
  }
  async function work(frames=22,updates=30) {
    const worker=await start();
    for(let i=0;i<frames;i++)page.tick(i*16);
    for(let i=1;i<=updates;i++)await worker.send({progress:i*6});
    page.now+=1250;
    return worker;
  }
  return {ui,page,start,work};
}

test('measures from the edit request to the final reply, excluding warm-up and verification',async()=>{
  const {ui,page,work}=fixture();
  assert.equal(page.worker,undefined);
  assert.equal(ui.run.disabled,false);
  const worker=await work();
  assert.equal(ui.progress.value,180);
  assert.equal(ui.result.textContent,'');
  await worker.send({outputs:outputs(180)});
  assert.ok(worker.stopped);
  assert.equal(page.checks,5);
  assert.equal(ui.result.textContent,'1.25 s');
  assert.equal(ui.run.textContent,'Run again');
  ui.run.onclick();
  assert.notEqual(page.worker,worker);
  assert.equal(ui.result.textContent,'');
  ui.run.onclick();
  assert.ok(page.worker.stopped);
});

test('rejects incorrect progress, missing frames, bad timings and a corrupt final pass',async()=>{
  for(const issue of ['progress','missing','frames','timing','digest']) {
    const {ui,work}=fixture();
    const worker=await work(issue==='frames'?21:22,issue==='missing'?29:30);
    if(issue==='progress')await worker.send({progress:180});
    const rows=outputs(180);
    if(issue==='timing')rows[3].ms=0;
    if(issue==='digest')rows[179].hash='1'.repeat(64);
    await worker.send({outputs:rows});
    assert.ok(worker.stopped);
    assert.equal(ui.result.textContent,'',issue);
    assert.match(ui.status.textContent,/verify/);
  }
});

test('hiding the page stops the worker and late replies cannot affect a new run',async()=>{
  const {ui,page,start}=fixture();
  const worker=await start();
  page.document.hidden=true;
  page.document.visibilitychange();
  assert.ok(worker.stopped);
  assert.match(ui.status.textContent,/hidden/);
  page.document.hidden=false;
  page.document.visibilitychange();
  assert.equal(page.worker,worker);
  ui.run.onclick();
  await worker.send({outputs:outputs(180)});
  assert.equal(ui.run.textContent,'Stop test');
  assert.equal(ui.result.textContent,'');
  await page.worker.send({version:'5.9.2'});
  assert.ok(page.worker.stopped);
});
