import assert from 'node:assert/strict';

export const sites=[
  {name:'Rust Vec',url:'https://doc.rust-lang.org/1.86.0/std/vec/struct.Vec.html',minBytes:900000},
  {name:'React Learn',url:'https://react.dev/learn',minBytes:230000},
  {name:'GitHub source',url:'https://github.com/rust-lang/rust/blob/1.86.0/library/std/src/lib.rs',minBytes:500000},
  {name:'Rust Playground',url:'https://play.rust-lang.org/',minBytes:880,scriptRoot:'https://play.rust-lang.org/assets/'},
  {name:'MDN Array.map',url:'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map',
    minBytes:160000},
];

// A portable report retains request counts, but no trace URLs. The live
// check below also verifies the actual scripts, their responses and sizes.
const minimumScripts=2;
export const minimumRequests=site=>site.scriptRoot?1+minimumScripts:1;

// Extract only comparable measurements from the ephemeral startup trace.
// No URL history, HTTP headers or trace contents go into the results.
export function validateLoad({url,minBytes,scriptRoot},events,renderers) {
  const nav=events.find(e=>e.name==='navigationStart' && e.args.data?.documentLoaderURL===url &&
    (e.args.data.isOutermostMainFrame??e.args.data.isLoadingMainFrame)!==false);
  assert.ok(nav?.args.data.navigationId,'Missing target navigation');
  if(renderers) assert.ok(renderers.has(nav.pid),'Original page renderer exited');
  const page=events.filter(e=>e.pid===nav.pid && e.ts>=nav.ts && e.args.data);
  // Startup tracing continues after the ten-second measurement. Trace
  // timestamps are microseconds. A renderer can also host child frames.
  const end=nav.ts+10_000_000;
  const frame=nav.args.frame || nav.args.data.frame ||
    page.find(e=>e.name==='ResourceSendRequest' && e.ts<=end && e.args.data.url===url)?.args.data.frame;
  const measured=e=>e.ts<=end && (!frame || !e.args.data.frame || e.args.data.frame===frame);
  const requests=page.filter(e=>e.name==='ResourceSendRequest' && measured(e));
  const document=requests.find(e=>e.args.data.url===url);
  assert.ok(document?.args.data.requestId,'Missing document request');
  const response=(name,request=document)=>page.find(e=>e.name===name && measured(e) &&
    e.args.data.requestId===request.args.data.requestId)?.args.data;
  const bodySize=request=>{
    const finish=response('ResourceFinish',request);
    if(!finish?.didFail && Number.isSafeInteger(finish?.decodedBodyLength)) return finish.decodedBodyLength;
  };
  const headers=response('ResourceReceiveResponse');
  assert.equal(headers?.statusCode,200,'Expected HTTP 200');
  assert.equal(headers.mimeType,'text/html');
  const bytes=bodySize(document);
  assert.ok(bytes>=minBytes,'Incomplete or changed HTML document');
  if(scriptRoot) {
    const scripts=new Set();
    for(const request of requests) {
      const path=request.args.data.url;
      if(!request.args.data.requestId || !path?.startsWith(scriptRoot) || !path.endsWith('.js')) continue;
      const script=response('ResourceReceiveResponse',request);
      if(script?.statusCode===200 && script.mimeType?.includes('javascript') &&
          bodySize(request)>0) scripts.add(path);
    }
    assert.ok(scripts.size>=minimumScripts,'Missing application scripts');
  }
  const paint=name=>page.reduce((latest,e)=>
    e.name===name && measured(e) && e.args.data.navigationId===nav.args.data.navigationId &&
    (!latest || e.ts>=latest.ts)?e:latest,null);
  const first=paint('firstContentfulPaint'),largest=paint('largestContentfulPaint::Candidate');
  assert.ok(first && largest && largest.args.data.size>0,'Page did not paint');
  return {bytes,paintMs:(first.ts-nav.ts)/1000,largestMs:(largest.ts-nav.ts)/1000,
    area:largest.args.data.size,requests:requests.length};
}
