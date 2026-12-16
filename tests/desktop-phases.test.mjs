import {test} from 'node:test';
import assert from 'node:assert/strict';
import {jobWorkload,timeTabSession} from '../scripts/desktop-benchmark.mjs';

test('only the compiler or the four-tab comparison can be selected',()=>{
  assert.equal(jobWorkload(undefined),'typescript');
  for(const id of ['typescript','tabs'])assert.equal(jobWorkload(id),id);
  for(const value of ['','tabs1',true,'./tabs','../apps',null])assert.throws(()=>jobWorkload(value));
});

function meterFixture() {
  let wall=0,stops=0,cancel;
  const periods=[];
  return {
    meter:abort=>{
      cancel=abort;
      return {
        stop(){stops++;},
        finish(duration,again=false) {
          periods.push([duration,again]);
          return {duration,part:periods.length};
        },
      };
    },
    clock:()=>wall,
    advance:n=>{wall+=n;},
    fail:()=>cancel(Error('meter interrupted')),
    periods,
    stopped:()=>stops,
  };
}

test('time only active, idle and resumed work with one shared meter and adjacent intervals',async()=>{
  const m=meterFixture();
  const result=await timeTabSession(async({begin,activeEnd,idleEnd,finish,signal})=>{
    assert.equal(signal.aborted,false);
    m.advance(23000);
    await begin();
    m.advance(15400);
    await activeEnd();
    m.advance(30000);
    await idleEnd();
    m.advance(5500);
    await finish();
    m.advance(990);
    return {verified:true};
  },m.meter,m.clock);
  assert.deepEqual(m.periods,[[15400,true],[30000,true],[5500,false]]);
  assert.equal(m.stopped(),1);
  assert.deepEqual(result,{
    verified:true,
    active:{elapsedMs:15400,resources:{duration:15400,part:1}},
    idle:{elapsedMs:30000,resources:{duration:30000,part:2}},
    resumed:{elapsedMs:5500,resources:{duration:5500,part:3}},
  });
});

test('a partial, interrupted or out-of-order tab comparison cannot generate results',async()=>{
  for(const action of ['no start','partial','out of order','repeat','interrupted','load failed']) {
    const m=meterFixture();
    await assert.rejects(timeTabSession(async({begin,activeEnd,idleEnd,finish,signal})=>{
      if(action==='no start')return {};
      await begin();
      m.advance(15000);
      if(action==='partial')return {};
      if(action==='out of order')await idleEnd();
      if(action==='repeat')await begin();
      if(action==='load failed')throw Error('unexpected exit');
      m.fail();
      assert.equal(signal.aborted,true);
      await activeEnd();m.advance(30000);await idleEnd();m.advance(6000);await finish();
      return {};
    },m.meter,m.clock));
    assert.equal(m.stopped(),action==='no start'?0:1);
  }
});
