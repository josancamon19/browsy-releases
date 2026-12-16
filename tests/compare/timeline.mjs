import assert from 'node:assert/strict';
import {median} from './results.mjs';

// Anchor every trial at its own start of work. A slow launch must not
// stretch the time axis or put a setup sample into the measurement.
export function memorySeries(runs) {
  const elapsed=(r,mark)=>(r.marks[mark].ms-r.marks.inbox.ms)/1000;
  const duration=Math.min(...runs.map(r=>elapsed(r,'end')));
  const idleAt=Math.max(...runs.map(r=>elapsed(r,'idle')));
  const step=Math.max(.5,Math.ceil(duration/400)/2);
  const seconds=Array.from({length:1+Math.floor(duration/step)},(_,i)=>step*i);
  const groups=new Map();
  for(const run of runs) {
    const start=run.marks.inbox.ms;
    const samples=run.samples.filter(p=>p.ms>=start && p.ms<=run.marks.end.ms);
    assert.ok(samples.length,'Missing memory samples during work');
    let i=0;
    const values=seconds.map(s=>{
      const t=start+1000*s;
      while(i+1<samples.length && samples[i+1].ms-t<t-samples[i].ms) ++i;
      return samples[i].bytes/1048576;
    });
    if(!groups.has(run.name)) groups.set(run.name,{version:run.version,rows:[]});
    groups.get(run.name).rows.push(values);
  }
  const lines=styles.filter(([name])=>groups.has(name)).map(([name,color,dash])=>{
    const {version,rows}=groups.get(name);
    let label=name;
    if(name.startsWith('Chrome')) {
      const major=version.split('.')[0];
      const other=groups.get(name==='Chrome'?'Chrome additional':'Chrome')?.version;
      label='Chrome '+(other?.split('.')[0]===major?version:major);
      if(other===version && name!=='Chrome') label='Chrome (second copy)';
    }
    return {label,name,color,dash,values:seconds.map((_,i)=>median(rows.map(row=>row[i])))};
  });
  assert.equal(lines.length,groups.size,'Missing browser style');
  return {seconds,idleAt,lines};
}

const styles=[
  ['Browsy','#0c5694',''],
  ['Chrome','#616467','10 4'],
  ['Chrome additional','#9b521d','5 4'],
  ['ArcCore (engine only)','#20282c','2 5'],
];
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');

export function timeline(runs) {
  const {seconds,idleAt,lines}=memorySeries(runs);
  const end=seconds.at(-1);
  assert.ok(end>0);
  const trials=runs.length/lines.length;
  const top=112,bottom=394,left=76,right=924;
  const x=seconds=>left+(right-left)*seconds/end;
  const limit=Math.ceil(Math.max(...lines.flatMap(l=>l.values))/100)*100;
  const y=mib=>bottom-(bottom-top)*mib/limit;
  const parts=[`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 480" width="960" height="480"
    role="img" aria-labelledby="title desc">
  <title id="title">Physical footprint across four tabs</title>
  <desc id="desc">Median memory in MiB at the same elapsed time, starting with the first action. The shaded region starts once every browser is idle.</desc>
  <rect width="960" height="480" fill="white"/>
  <g font-family="Helvetica Neue, Arial, sans-serif" fill="#21282e" font-size="15">
  <text x="34" y="39" font-size="23" font-weight="bold">Physical footprint across four tabs</text>
  <text x="924" y="38" text-anchor="end" fill="#485661">${runs[0].warm?'Restarted':'Fresh'} profiles · ${trials} trial${trials===1?'':'s'} per browser</text>`];
  if(idleAt<end) {
    parts.push(`<rect x="${x(idleAt)}" y="${top}" width="${right-x(idleAt)}" height="${bottom-top}" fill="#f0f4f6"/>`);
    if(right-x(idleAt)>180)
      parts.push(`<text x="${x(idleAt)+12}" y="${top-9}" fill="#455761">All four tabs idle</text>`);
  }
  for(let amount=0;amount<=limit;amount+=Math.ceil(limit/600)*100) {
    parts.push(`<path d="M${left} ${y(amount)}H${right}" stroke="#d9e0e4"/>
    <text x="65" y="${y(amount)+5}" text-anchor="end">${amount}</text>`);
  }
  const tick=[1,2,5,10,20,30,60,120].find(n=>n*8>=end)??Math.ceil(end/8);
  for(let t=0;t<=end;t+=tick)
    parts.push(`<text x="${x(t)}" y="421" text-anchor="middle">${t}</text>`);
  const paths=[];
  lines.forEach(({name,label,values,color,dash},i)=>{
    const stroke=`stroke="${color}" stroke-width="${name==='Browsy'?3.5:2.5}"`+
      (dash?` stroke-dasharray="${dash}"`:'');
    const lx=36+i*220;
    const points=values.map((v,j)=>x(seconds[j]).toFixed(1)+','+y(v).toFixed(1)).join(' ');
    parts.push(`<path d="M${lx} 73h36" ${stroke}/><text x="${lx+46}" y="78" font-weight="500">${escape(label)}</text>`);
    paths.unshift(`<polyline points="${points}" fill="none" stroke-linejoin="round" ${stroke}/>`);
  });
  return [...parts,...paths,`<text x="28" y="102" font-weight="bold">MiB</text>
  <text x="500" y="458" text-anchor="middle" fill="#485661">Seconds since first action</text>
  </g></svg>\n`].join('\n');
}
