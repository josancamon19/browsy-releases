import assert from 'node:assert/strict';
const MiB=1024*1024;
const sorted=values=>values.toSorted((a,b)=>a-b);

export function median(values) {
  assert.ok(values.length && values.every(Number.isFinite),'Missing or invalid sample');
  const a=sorted(values),i=Math.floor(a.length/2);
  return a.length%2?a[i]:(a[i-1]+a[i])/2;
}

// Balanced Latin square. For an odd number of configurations the second
// block reverses each order to balance which browser runs immediately before it.
// Offset the browser labels only, so every site starts in the same block.
export function order(names,round,offset=0) {
  const n=names.length;
  const row=names.map((_,i)=>names[(offset+round+(i%2?(i+1)/2:n-i/2))%n]);
  return n%2 && Math.floor(round/n)%2?row.reverse():row;
}

// An incomplete process tree can lose CPU time, then catch up before the
// next phase boundary. Check every sample in acquisition order.
export function validateCounters(samples) {
  assert.ok(samples.length>=2,'Missing process samples');
  for(const [i,{ms,cpuMs}] of samples.entries()) {
    const previous=samples[i-1];
    assert.ok(Number.isFinite(ms) && ms>=0 && (!previous || ms>previous.ms),
      'Invalid elapsed time at sample '+i);
    // At 250 or 400 ms between readings, a pause of two seconds loses
    // at least four readings and can conceal a peak or a suspended test.
    assert.ok(!previous || ms-previous.ms<=2000,'Sample gap at '+i);
    assert.ok(Number.isFinite(cpuMs) && cpuMs>=0 && (!previous || cpuMs>=previous.cpuMs),
      'Invalid CPU counter at sample '+i);
  }
}

export function metrics({marks,samples,steps,resume,idle:requested}) {
  validateCounters(samples);
  const {first,inbox,worked,idle,end}=marks;
  const interval=(a,b)=>{
    assert.ok(a.ms<b.ms && a.cpuMs<=b.cpuMs,'Invalid elapsed time or CPU counter');
    const cpu=b.cpuMs-a.cpuMs,ms=b.ms-a.ms;
    const sizes=samples.filter(p=>p.ms>=a.ms && p.ms<=b.ms).map(p=>p.bytes/MiB);
    return {ms,cpu,corePct:100*cpu/ms,median:median(sizes),peak:Math.max(...sizes)};
  };
  const work=interval(inbox,worked),rest=interval(idle,end);
  if(requested) assert.ok(rest.ms>=requested-10 && rest.ms<=requested+1000,'Unexpected idle duration');
  const p95=values=>sorted(values)[Math.ceil(values.length*.95)-1];
  const values={
    firstReadyMs:first.ms,startupCpuMs:inbox.cpuMs,singleMiB:inbox.bytes/MiB,
    activeMs:work.ms,activeCpuMs:work.cpu,activeCorePct:work.corePct,
    activeMiB:work.median,activePeakMiB:work.peak,
    idleMiB:rest.median,finalMiB:end.bytes/MiB,idleCorePct:rest.corePct,idleCpuMs:rest.cpu,
    totalCpuMs:end.cpuMs,processes:end.count,
    p95LagMs:p95(steps.flatMap(step=>step.lag)),paintMs:median(steps.map(step=>step.paint)),
  };
  if(resume) {
    const more=interval(marks.resumed,marks.finished);
    Object.assign(values,{
      resumeMs:more.ms,resumeCpuMs:more.cpu,resumeMiB:more.median,resumePeakMiB:more.peak,
      resumeFirstLagMs:resume.lag[0],resumeP95LagMs:p95(resume.lag),finishedCpuMs:marks.finished.cpuMs,
    });
  }
  return values;
}

export function summarize(runs,measure=metrics) {
  const names=[...new Set(runs.map(r=>r.name))];
  return Object.fromEntries(names.map(name=>{
    const matches=runs.filter(r=>r.name===name).map(measure);
    const summary=Object.fromEntries(Object.keys(matches[0]).map(key=>[
      key,median(matches.map(result=>result[key]))
    ]));
    return [name,summary];
  }));
}
