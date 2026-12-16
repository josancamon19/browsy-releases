import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {tabMeasurements} from '../scripts/performance-site.mjs';

test('one four-tab trial uses the paused footprint and covers CPU in all three intervals',()=>{
  // The sampler measures CPU between readings. The controller records
  // the opening time and pause separately from this slightly longer interval.
  const phase=(cpuMs,memory,elapsedMs,sampled=elapsedMs)=>({elapsedMs,
    resources:{cpuMs,medianBytes:memory*2**20,samples:[[0,0,(memory+40)*2**20],[sampled,cpuMs,(memory-40)*2**20]]}});
  const metrics=tabMeasurements({active:phase(4024.5,422.4,15000,15030),idle:phase(120.4,367.5,30000,30100),resumed:phase(841.5,398.0,6000)});
  assert.deepEqual(metrics,{
    memory:367.5,endMemory:327.5,activeMemory:422.4,resumedMemory:398,activeElapsed:15000,
    activeCPU:4024.5,idleCPU:120.4,resumedCPU:841.5,cpu:4986.4,idleCore:0.4
  });
});
