import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkDocuments,projectMetrics} from './compare/project.mjs';
import {sites} from './compare/single.mjs';
import {tasks} from './compare/fixture.mjs';

function complete() {
  const samples=[];
  const marks={};
  const at=(name,ms,cpuMs,MiB,renderers)=>{
    const last=samples.at(-1);
    if(last) for(let p=last.ms+1000;p<ms;p+=1000) {
      const fraction=(p-last.ms)/(ms-last.ms);
      const tween=(a,b)=>a+fraction*(b-a);
      samples.push({ms:p,cpuMs:tween(last.cpuMs,cpuMs),bytes:tween(last.bytes,MiB*1048576),
        renderer:last.renderer});
    }
    const sample={ms,cpuMs,bytes:MiB*1048576,renderer:{count:renderers}};
    if(name) marks[name]=sample;
    samples.push(sample);
  };
  at('start',20000,900,200,2);
  for(let i=0;i<sites.length;i++)at('site'+i,20100+i*10000,1000+500*i,250+100*i,2+i);
  at('loaded',70600,3800,900,8);
  at('idle',90600,4000,800,8);
  at(null,120600,4050,750,8);
  at('edit',150600,4120,720,8);
  at(null,153000,5100,740,8);
  at(null,154000,5150,740,8);
  at('end',156400,5500,780,8);
  const editor=tasks.at(-1);
  const edit={hash:editor.hash,count:editor.steps,lag:Array(editor.steps).fill(17)};
  return {samples,marks,edit};
}

test('measure public loads, settled idle and an identical editor pass separately',()=>{
  const trial=complete();
  assert.deepEqual(projectMetrics(trial),{
    loadMs:50600,loadCpuMs:2900,peakMiB:900,settleCpuMs:200,idleMiB:750,idleCpuMs:120,
    idleCorePct:0.2,editCpuMs:1380,editMs:5800,editMiB:740,p95LagMs:17,wholeCpuMs:4600,
  });
  for(const change of [
    t=>{t.marks.site2.ms-=500;},t=>{t.marks.loaded.ms-=1000;},
    t=>{t.marks.idle.ms-=2000;},t=>{t.marks.edit.ms-=10000;},
    t=>{t.samples.at(-2).cpuMs=4000;},t=>{t.edit.count--;},
    t=>{t.edit.hash='wrong';},t=>{t.edit.lag.pop();},t=>{t.edit.lag[0]=NaN;},
    t=>{t.marks.end.ms-=500;},t=>{t.marks.idle.renderer.count=1;},
    t=>{t.samples.splice(110,6);},
  ]) {
    const run=complete();
    change(run);
    assert.throws(()=>projectMetrics(run));
  }
});

test('match each public document separately even if the total number of bytes is unchanged',()=>{
  const first=sites.map(({name})=>({name,bytes:1_000_000}));
  const second=structuredClone(first);
  second[0].bytes+=2000;
  checkDocuments(first,second);
  assert.throws(()=>checkDocuments(first,second.toReversed()));
  assert.throws(()=>checkDocuments(first,second.slice(1)));
  second[0].bytes+=20000;
  second[1].bytes-=22000;
  assert.throws(()=>checkDocuments(first,second));
});
