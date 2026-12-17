// Diagnostic for the ordinary public macOS apps. All interaction with apps is
// delegated to the existing hosted-only Desktop benchmark.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';
import {documentHTML,expectedHash,rowCount} from './navigation-page.mjs';

const phases=['new origin','same origin','return to controller origin'];
const command=await readFile(new URL('./page.js',import.meta.url),'utf8');
const bytes=Buffer.byteLength(documentHTML);
const bodyHash=createHash('sha256').update(documentHTML).digest('hex');
const metrics=['fetchStart','domainLookupStart','domainLookupEnd','connectStart','connectEnd',
  'requestStart','responseStart','responseEnd','domInteractive','domContentLoadedEventEnd','loadEventEnd'];
export const config={bytes,bodyHash,expectedHash,rowCount,phases,observeMs:3000};

export function validate(event) {
  const {nav,hash,contentHeight,rows,fcpMs,paintCount}=event;
  assert.equal(rows,rowCount);
  assert.equal(contentHeight,rowCount*20);
  assert.equal(hash,expectedHash);
  assert.equal(paintCount,1);
  assert.equal(nav.type,'navigate');
  assert.equal(nav.encodedBodySize,bytes);
  assert.equal(nav.decodedBodySize,bytes);
  assert.ok(nav.transferSize>=bytes);
  assert.ok(Number.isFinite(fcpMs) && fcpMs>0 && fcpMs<3000);
  assert.ok(metrics.every((k,i)=>Number.isFinite(nav[k]) && nav[k]>=0 &&
    (!i || nav[k]>=nav[metrics[i-1]]-0.2)), 'Invalid navigation sequence');
  // Some renderers quantize paint times differently from network times.
  assert.ok(nav.responseStart<=fcpMs+4 && nav.loadEventEnd<3000);
  return {fcpMs,afterResponseMs:fcpMs-nav.responseStart,nav};
}

export async function measureNavigation({open,foreground,meter}) {
  const {promise,resolve,reject}=Promise.withResolvers();
  const controller=new AbortController(),{signal}=controller;
  const sleep=ms=>wait(ms,undefined,{signal});
  const root='/'+randomUUID()+'/';
  const visits=[];
  let phase='setup',arm,clock,deadline,monitor,port,viewport,active=-1;
  const address=(i=-1)=>'http://'+(i===0||i===1?'localhost':'127.0.0.1')+':'+port+root+(i<0?'':i+'/page');

  async function begin(res) {
    await foreground();
    ++active;
    phase='page';
    monitor=meter(reject);
    clock=performance.now();
    res.end(address(active));
  }
  async function handle(req,res) {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    const expected=new URL(address(active));
    if(req.headers.host!==expected.host || !req.url.startsWith(root))return res.writeHead(404).end();
    const path=req.url.slice(root.length);
    if(req.method==='GET') {
      if(active<0 && path===''){
        assert.equal(phase,'setup');
        phase='ready';
        return res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end(
          '<!doctype html><link rel="icon" href="data:,"><title>Benchmark</title><p>Ready</p><script src="page.js"></script>');
      }
      if(active<0 && path==='page.js')
        return res.writeHead(200,{'Content-Type':'text/javascript'}).end(command);
      if(active>=0 && path===active+'/page') {
        assert.equal(phase,'page');
        phase='report';
        return res.writeHead(200,{'Content-Type':'text/html;charset=utf-8','Content-Length':bytes}).end(documentHTML);
      }
      return res.writeHead(404).end();
    }
    assert.equal(req.method,'POST');
    assert.equal(path,active<0?phase:active+'/report');
    assert.equal(req.headers.origin,expected.origin);
    let data='';
    for await (const chunk of req) {data+=chunk;assert.ok(data.length<=4096);}
    const event=JSON.parse(data);
    assert.equal(event.hidden,false);
    assert.ok(event.viewport?.length===3 && event.viewport[0]>=640 && event.viewport[1]>=360 &&
      event.viewport[2]>=1 && event.viewport.every(Number.isFinite),'Small or missing viewport');
    if(!viewport) viewport=event.viewport;
    else assert.deepEqual(event.viewport,viewport,'Window changed during page load');
    if(phase==='ready') {
      phase='settle';
      arm=performance.now();
      await sleep(20000);
      phase='begin';
      return res.end();
    }
    if(phase==='begin') {
      const elapsed=performance.now()-arm;
      assert.ok(elapsed>=19990 && elapsed<=21000);
      return begin(res);
    }
    assert.equal(phase,'report');
    phase='sampling';
    const timing=validate(event);
    const remaining=clock+3000-performance.now();
    assert.ok(remaining>0,'Document was not ready during the fixed observation window');
    await sleep(remaining);
    const ms=performance.now()-clock;
    assert.ok(ms>=2990 && ms<=3400);
    const resources=monitor.finish(ms);
    visits.push({phase:phases[active],...timing,ms,resources});
    if(visits.length<phases.length)return begin(res);
    await foreground();
    phase='complete';
    res.end();
    resolve({viewport,visits});
  }
  const server=createServer((req,res)=>void handle(req,res).catch(reject));
  try {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    port=server.address().port;
    deadline=setTimeout(()=>reject(Error('Timed out at '+active+' '+phase)),60000);
    open(address());
    const result=await promise;
    await sleep(500);
    return result;
  } finally {
    clearTimeout(deadline);
    monitor?.stop();
    controller.abort();
    server.close();
    server.closeAllConnections();
  }
}
