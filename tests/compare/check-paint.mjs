// Recheck a completed offscreen sample without launching either browser.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {config} from './desktop-navigation.mjs';
import {order} from './results.mjs';

assert.equal(process.argv.length,3,'Expected one navigation.json file');
const {configuration:c,runs}=JSON.parse(await readFile(process.argv[2],'utf8'));
for(const [key,value] of Object.entries(config))assert.deepEqual(c[key],value);
assert.match(c.revision,/^[0-9a-f]{40}$/);
assert.deepEqual(c.modes,['Browsy','Chrome']);
assert.equal(c.versions.length,2);
assert.equal(c.versions[0],'159.1.101.66');
assert.match(c.versions[1],/^\d+\.\d+\.\d+\.\d+$/);
assert.equal(c.settleMs,20000);
assert.equal(c.rounds,6);
assert.equal(runs.length,12);
assert.ok(Number.isSafeInteger(c.logicalCpus) && c.logicalCpus>0);
for(const [index,item] of runs.entries()) {
  const n=Math.floor(index/2);
  assert.equal(item.round,n+1);
  assert.equal(item.name,order(c.modes,n)[index%2]);
  assert.equal(item.initial.swapouts,item.final.swapouts);
  for(const health of [item.initial,item.final]){
    assert.equal(health.pressure,1);
    assert.ok(Number.isSafeInteger(health.swapouts) && health.swapouts>=0);
    assert.ok(health.oneMinute>0 && health.oneMinute<12);
  }
  assert.deepEqual(item.visits.map(v=>v.phase),config.phases);
  for(const {nav,fcpMs,afterResponseMs,ms,cpuMs,medianMiB,peakMiB,samples,viewport} of item.visits) {
    assert.deepEqual(viewport,[1195,859,1]);
    assert.ok(ms>=2990 && ms<=3500 && cpuMs>0 && cpuMs<=ms*c.logicalCpus && samples>=10);
    assert.ok(medianMiB>0 && peakMiB>=medianMiB);
    assert.equal(nav.type,'navigate');
    assert.ok(nav.transferSize>=config.bytes);
    assert.equal(nav.encodedBodySize,config.bytes);
    assert.equal(nav.decodedBodySize,config.bytes);
    const times=['fetchStart','domainLookupStart','domainLookupEnd','connectStart','connectEnd',
      'requestStart','responseStart','responseEnd','domInteractive','domContentLoadedEventEnd','loadEventEnd'];
    for(const [i,key] of times.entries()) {
      assert.ok(Number.isFinite(nav[key]) && nav[key]>=0 && nav[key]<3000);
      if(i) assert.ok(nav[key]>=nav[times[i-1]]-.2);
    }
    assert.ok(fcpMs>0 && fcpMs<3000 && fcpMs>=nav.responseStart-4);
    assert.equal(afterResponseMs,fcpMs-nav.responseStart);
  }
}
console.log('Confirmed 36 loads including browser order, page size, timings and pressure checks.');
