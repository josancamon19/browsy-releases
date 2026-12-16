import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';

export async function sample(browser) {
  const {processInfo}=await browser.send('SystemInfo.getProcessInfo');
  return new Map(processInfo.filter(p=>p.id>0).map(p=>[p.id,p.cpuTime]));
}
export function cpu(label,before,after,seconds) {
  const used=[...after].reduce((sum,[pid,time])=>sum+Math.max(0,time-(before.get(pid)??0)),0);
  console.log(label+' over '+seconds.toFixed(1)+' s — '+(100*used/seconds).toFixed(2)+'% of one core');
}

export function footprint(processes) {
  const raw=execFileSync('.build/footprint',[...processes.keys()].map(String),{encoding:'utf8'}).trim();
  const bytes=raw.split('\n').map(line=>Number(line.split(' ')[1]));
  assert.ok(bytes.length>1 && bytes.every(Number.isFinite),'Missing macOS process samples');
  return Math.round(bytes.reduce((a,b)=>a+b,0)/1024/1024)+' MiB across '+bytes.length+' processes';
}

export function summary(label,samples,digits=1) {
  const sorted=samples.slice().sort((a,b)=>a-b);
  const percentile=p=>sorted[Math.ceil(sorted.length*p)-1].toFixed(digits);
  console.log(label+' ('+samples.length+') — median '+percentile(.5)+' ms, p95 '+percentile(.95)+' ms');
}
