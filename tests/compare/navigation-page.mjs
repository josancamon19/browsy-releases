import {createHash} from 'node:crypto';

// Generate all the markup before starting a browser. Every visit gets the
// same source, including the script, regardless of its origin or trial ID.
const lines=Array.from({length:100},(_,bucket)=>[
  `export function summarizeBucket${bucket}(samples) {`,
  '  const summary = { count: 0, total: 0 };',
  '  for (const sample of samples) {',
  `    if (sample.bucket !== ${bucket}) continue;`,
  '    summary.count++;',
  '    summary.total += sample.amount;',
  '  }',
  '  const mean = summary.total / (summary.count || 1);',
  '  return { ...summary, mean };',
  '}',
  '',
]).flat();
export const rowCount=lines.length;
export const expectedHash=createHash('sha256').update(
  lines.map((line,i)=>String(i+1)+line).join('\n')
).digest('hex');

const rows=lines.map((line,i)=>{
  const code=line.replace(/\b(export|function|const|for|of|if|continue|return)\b/g,'<b>$1</b>')
    .replace(/\b(\d+)\b/g,'<em>$1</em>');
  return `<div class="line"><span class="number">${i+1}</span><code class="source">${code}</code></div>`;
}).join('\n');

async function report() {
  const local=url=>url.protocol==='http:' && ['localhost','127.0.0.1'].includes(url.hostname) &&
    url.port===location.port && !url.username && !url.password;
  if(!local(location)) return;
  const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  await frame();
  await frame();
  for(let attempt=0;attempt<500;attempt++) {
    const paints=performance.getEntriesByName('first-contentful-paint','paint');
    const [navigation]=performance.getEntriesByType('navigation');
    if(!paints.length || !navigation?.loadEventEnd) {
      await new Promise(resolve=>setTimeout(resolve,20));
      continue;
    }

    // Keep DOM reads, hashing and the result request out of the first paint.
    const main=document.querySelector('main');
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(main.textContent));
    const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
    const nav={};
    for(const key of ['fetchStart','domainLookupStart','domainLookupEnd',
      'connectStart','connectEnd','requestStart','responseStart','responseEnd','domInteractive',
      'domContentLoadedEventEnd','loadEventEnd','encodedBodySize','decodedBodySize','transferSize','type'])
      nav[key]=navigation[key];
    const response=await fetch(new URL('./report',location.href),{
      method:'POST',redirect:'error',credentials:'omit',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        viewport:[innerWidth,innerHeight,devicePixelRatio],hidden:document.hidden,
        startEpochMs:performance.timeOrigin,rows:main.childElementCount,contentHeight:main.scrollHeight,nav,
        fcpMs:paints[0].startTime,paintCount:paints.length,hash,
      }),
    });
    if(!response.ok) throw Error();
    const next=(await response.text()).trim();
    if(next) {
      const target=new URL(next);
      if(!local(target)) throw Error();
      location.replace(target.href);
    }
    return;
  }
  throw Error();
}

export const documentHTML=`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><link rel="icon" href="data:,">
<title>Summary functions</title>
<style>
body{margin:0;color:#1f2631;background:white;font:14px system-ui}
header{padding:18px 30px;border-bottom:1px solid #d9dade;font-weight:600}
main{margin:16px 24px;font:13px/20px ui-monospace,monospace}
.line{height:20px;white-space:pre}
.number{display:inline-block;width:4em;margin-right:2em;text-align:right;color:#747980}
.source{font:inherit}
b{color:#713c98;font-weight:600}
em{color:#125c96;font-style:normal}
</style></head>
<body><header>src / summaries.js</header>
<main>${rows}</main>
<script>
addEventListener('load',()=>(
${report.toString()}
)().catch(()=>{document.title='Navigation measurement failed'}),{once:true});
</script></body></html>`;
