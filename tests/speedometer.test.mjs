import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assetType,checkSpeedometer,serveAsset,suites} from './compare/speedometer.mjs';

function fullRun() {
  const scores=Array.from({length:10},(_,i)=>{
    const ms=i%2===0?20:40;
    return {score:1000/ms,times:Object.fromEntries(suites.map(name=>[name,[ms,name.startsWith('Editor')?2:3]]))};
  });
  return {valid:true,completed:580,scores};
}

test('responsiveness requires the complete ten iterations and consistent suite scores',()=>{
  const good=fullRun();
  assert.deepEqual(checkSpeedometer(good),{score:37.5,editorMs:30});
  for(const change of [
    run=>{run.valid=false;},run=>{run.completed--;},run=>{run.scores.pop();},
    run=>{run.scores[1].score++;},run=>{run.scores[4].times['Editor-CodeMirror'][0]=0;},
    run=>{run.scores[3].times[suites[4]][1]--;},run=>{delete run.scores[1].times[suites[2]];},
    run=>{run.scores[7].times.replaced=run.scores[7].times[suites[0]];delete run.scores[7].times[suites[0]];},
  ]) {
    const invalid=fullRun();
    change(invalid);
    assert.throws(()=>checkSpeedometer(invalid));
  }
});

test('only serve files from the verified Speedometer archive',()=>{
  const index={type:'text/html',body:'home'};
  const bundle={type:'text/javascript',body:'app'};
  const files=new Map([['/index.html',index],['/resources/a/b.js',bundle],['/resources/site/index.html',index]]);
  assert.equal(serveAsset(files,'/'),index);
  assert.equal(serveAsset(files,'/resources/site/?view=graph'),index);
  assert.equal(serveAsset(files,'/resources/a/b.js?cache=1'),bundle);
  for(const missing of ['/outside','/../index.html','/resources/../index.html','/%2e%2e/index.html'])
    assert.equal(serveAsset(files,missing),undefined);
});

test('serve dashboard data even though its static API responses have no extension',()=>{
  const root='/resources/perf.webkit.org/public/';
  assert.equal(assetType(root+'api/analysis-tasks-platform=55-metric=1649'),'application/json');
  assert.equal(assetType(root+'data/measurement-set-55-1649.json'),'application/json');
  assert.equal(assetType(root+'v3/index.html'),'text/html;charset=utf-8');
  assert.equal(assetType('/resources/charts/datasets/README'),undefined);
});
