// Each local tab has its own origin. Launch Services opens the next URL
// after the previous task finishes, leaving the browser's popup policy alone.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import timers from 'node:timers/promises';
import {continuedEditor,desktopViewport,taskPage,tasks} from './fixture.mjs';
import {recordRetention,validateStep} from './trial.mjs';

// The outer browser window keeps its native dimensions. The four pages
// render exactly the same amount of content in each browser.
function wrapper(app) {
  const [width,height]=desktopViewport;
  return '<!doctype html><meta charset="utf-8"><title>'+app+'</title><link rel="icon" href="data:,">'+
    '<style>body{margin:0;height:100vh;display:grid;place-items:center;overflow:hidden;background:#eee}'+
    'iframe{display:block;border:0;background:white}</style>'+
    '<iframe width="'+width+'" height="'+height+'" src="work" title="'+app+'"></iframe>';
}

function tabServer(task,assets,workload,onEvent,fail) {
  const {app,scripts}=task;
  const prefix='/'+randomUUID()+'/';
  const resources=new Map([['workload.js',workload]]);
  for(const file of [...scripts.map(s=>s+'.js'),...(app==='editor'?['editor.css']:[])]) {
    assert.ok(assets.get('/'+file)?.length,'Missing '+file);
    resources.set(file,assets.get('/'+file));
  }
  let opened=false,loaded=false;
  const server=createServer((req,res)=>void handle(req,res).catch(error=>{
    if(!res.headersSent) res.writeHead(400).end();
    fail(error);
  }));
  const origin=()=>'http://127.0.0.1:'+server.address().port;
  async function handle(req,res) {
    res.setHeader('Cache-Control','no-store');
    if('http://'+req.headers.host!==origin() || !req.url.startsWith(prefix)) return res.writeHead(404).end();
    const key=req.url.slice(prefix.length);
    if(req.method==='GET') {
      if(key===app) {
        assert.ok(!opened,app+' reloaded');
        opened=true;
        res.setHeader('Content-Security-Policy',"default-src 'none'; frame-src 'self'; "+
          "style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'");
        return res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end(wrapper(app));
      }
      if(key==='work' && opened) {
        assert.ok(!loaded,app+' frame reloaded');
        loaded=true;
        res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; connect-src 'self'; "+
          "style-src 'self' 'unsafe-inline'; img-src data:; frame-ancestors 'self'");
        return res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end(taskPage(task,true));
      }
      if(!resources.has(key)) return res.writeHead(404).end();
      const type=key.endsWith('.css')?'text/css':'application/javascript';
      return res.writeHead(200,{'Content-Type':type}).end(resources.get(key));
    }
    if(req.method!=='POST' || key!=='work' || !loaded || req.headers.origin!==origin())
      return res.writeHead(403).end();
    let body='';
    for await(const chunk of req) {
      body+=chunk;
      assert.ok(body.length<32768,'Oversized workload response');
    }
    const event=JSON.parse(body);
    assert.equal(event.app,app,'Wrong tab origin');
    await onEvent(event,res);
  }
  return {server,url:()=>origin()+prefix+app};
}

function checkFrame({viewport,windowViewport,frame}) {
  assert.deepEqual(viewport,desktopViewport,'Unexpected frame viewport');
  const [width,height,scale]=desktopViewport;
  assert.ok(Array.isArray(windowViewport) && windowViewport.length===3 && windowViewport[2]===scale &&
    windowViewport.slice(0,2).every((n,i)=>Number.isSafeInteger(n) && n>=desktopViewport[i] && n<=16384),
    'Invalid window viewport');
  const [w,h]=windowViewport;
  assert.ok(Array.isArray(frame) && frame.length===4 && frame.every(Number.isFinite),'Missing frame position');
  const [x,y,actualWidth,actualHeight]=frame;
  assert.ok(actualWidth===width && actualHeight===height && x>=0 && y>=0 &&
    x+width<=w && y+height<=h,'Clipped or scaled desktop frame');
  // Odd widths can put a centered frame half a pixel from the edge of a pixel.
  assert.ok(Math.abs(x-(w-width)/2)<=0.5 && Math.abs(y-(h-height)/2)<=0.5,'Frame is not centered');
  return windowViewport;
}

function summary(task,event,windowViewport) {
  assert.deepEqual(checkFrame(event),windowViewport,'Window viewport changed');
  const hash=validateStep(task,event,undefined,desktopViewport);
  const p95Ms=event.lag.toSorted((a,b)=>a-b)[Math.ceil(task.steps*.95)-1];
  assert.ok(Number.isFinite(event.elapsed) && p95Ms>=0 && p95Ms<=event.elapsed,'Invalid action timing');
  return {app:task.app,hash,count:task.steps,viewport:event.viewport,windowViewport,elapsedMs:event.elapsed,p95Ms};
}

export async function desktopWork({files,open,begin,activeEnd,idleEnd,finish,signal}) {
  signal?.throwIfAborted();
  const workload=await readFile(new URL('workload.js',import.meta.url),{signal});
  const {promise,resolve,reject}=Promise.withResolvers();
  const tabs=tasks.map(task=>tabServer(task,files,workload,handle,reject));
  const hidden=new Set(),retained=new Set(),steps=[],held=[];
  const stop=new AbortController();
  const sleep=ms=>timers.setTimeout(ms,undefined,{signal:stop.signal});
  const abort=()=>reject(signal.reason);
  let phase='ready',windowViewport,editorReply,idleFinished,deadline;

  async function handle(event,res) {
    const {app}=event;
    if(event.event==='error') throw Error(app+' failed: '+String(event.message).slice(0,160));
    if(event.event==='visibility') {
      assert.ok(event.hidden===true && app!==continuedEditor.app && !hidden.has(app) &&
        steps.some(step=>step.app===app),'Unexpected visibility change for '+app);
      hidden.add(app);
      return res.end();
    }
    if(event.event==='retained') {
      assert.equal(phase,'retention','Retention check outside its interval');
      const all=recordRetention(retained,event,idleFinished);
      if(app===continuedEditor.app) editorReply=res;
      else res.end();
      if(all) {
        phase='resume';
        editorReply.end();
      }
      return;
    }
    if(phase==='resume') {
      assert.ok(event.event==='done' && app===continuedEditor.app,'Unexpected resumed task');
      const resume=summary(continuedEditor,event,windowViewport);
      phase='finish';
      await finish();
      return res.end(()=>resolve({steps,resume,retained:retained.size}));
    }
    const task=tasks[steps.length];
    assert.equal(app,task?.app,'Missing or out-of-order tab');
    assert.equal(event.event,phase,'Unexpected '+app+' event');
    if(phase==='ready') {
      assert.ok(event.hidden===false && event.rendered===true,app+' did not render visibly');
      windowViewport=checkFrame(event);
      if(!steps.length) {
        phase='settling';
        await sleep(20000);
        await begin();
      }
      phase='done';
      return res.end();
    }
    assert.equal(phase,'done');
    steps.push(summary(task,event,windowViewport));
    // No periodic wakeups. Each page captured its state before this request
    // and will recheck it only when all four responses are released.
    held.push(res);
    if(steps.length<tasks.length) {
      phase='ready';
      return open(tabs[steps.length].url());
    }
    assert.equal(hidden.size,tasks.length-1,'Expected exactly three background tabs');
    phase='idle';
    await activeEnd();
    await sleep(30000);
    await idleEnd();
    idleFinished=Date.now();
    phase='retention';
    for(const reply of held) reply.end('{"after":0}');
  }

  try {
    for(const {server} of tabs) {
      server.listen(0,'127.0.0.1');
      await once(server,'listening');
    }
    signal?.throwIfAborted();
    signal?.addEventListener('abort',abort,{once:true});
    deadline=setTimeout(()=>reject(Error('Desktop workload timed out during '+phase+
      ' after '+steps.length+' tasks and '+retained.size+' retention checks')),120000);
    void Promise.resolve(open(tabs[0].url())).catch(reject);
    return await promise;
  } finally {
    signal?.removeEventListener('abort',abort);
    clearTimeout(deadline);
    stop.abort();
    for(const {server} of tabs) {
      server.close();
      server.closeAllConnections();
    }
  }
}
