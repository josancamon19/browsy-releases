import {strict as assert} from 'node:assert';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {until} from '../../scripts/cdp.mjs';
import {click,enter,fixture,focus,log,withProfile} from './session.mjs';

const assets=new Map();
for (const name of ['editor.html','editor.js','math.js','sw.js']) {
  assets.set(name==='editor.html'?'/':'/'+name,await readFile(new URL(name,import.meta.url),'utf8'));
}
const lineNumber=assets.get('/math.js').split('\n').findIndex(line=>line.includes('return instance.exports.mul'));
const sockets=new Set();
let offline=false,received,finishStream;
const server=createServer(async (req,res)=>{
  if (req.method==='POST' && req.url==='/build') {
    received='';
    for await (const chunk of req) received+=chunk;
    res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});
    res.write('Compiling…');
    finishStream=()=>res.end(' done');
    return;
  }
  if (offline && req.url!=='/sw.js') return res.writeHead(503).end();
  const asset=assets.get(req.url);
  if (!asset) return res.writeHead(404).end();
  res.writeHead(200,{'Content-Type':req.url==='/'?'text/html; charset=utf-8':'text/javascript; charset=utf-8'}).end(asset);
});
server.on('upgrade',(req,socket)=>{
  socket.on('error',()=>socket.destroy());
  if (req.url!=='/changes' || req.headers.origin!=='http://127.0.0.1:'+server.address().port) return socket.destroy();
  const accept=createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
  sockets.add(socket);
  socket.on('close',()=>sockets.delete(socket));
  socket.on('data',data=>{if ((data[0]&15)===8) socket.end(Buffer.from([136,0]));});
});
function notify() {
  const body=Buffer.from('module updated');
  for (const socket of sockets) socket.write(Buffer.concat([Buffer.from([129,body.length]),body]));
}

try {
  await fixture(server,origin=>withProfile(async({start,stop})=>{
    const app=await start();
    const tab=await app.page();
    await focus(tab);
    await click(tab,'input[name=query]');
    await tab.send('Input.insertText',{text:origin.slice('http://'.length)});
    await enter(tab);
    await until(()=>tab.evaluate('location.origin==='+JSON.stringify(origin)+' && document.body.dataset.loaded==="true"'),'editor assets');
    await until(()=>sockets.size===1,'development WebSocket');
    await until(()=>tab.evaluate('!!navigator.serviceWorker.controller'),'site controlled by service worker');
    const layout=await tab.evaluate('[getComputedStyle(document.body).display,document.body.dataset.pixel,document.querySelector("textarea").clientWidth]');
    assert.equal(layout[0],'grid');
    assert.ok(layout[2]>150);
    const pixel=layout[1].split(',').map(Number);
    assert.ok([51,153,102,255].every((channel,i)=>Math.abs(channel-pixel[i])<=2));
    log('Entered a local URL on the start page and rendered CSS Grid and a known WebGL 2 pixel');
    let paused,consoleResult;
    const exceptions=[];
    tab.onEvent=({method,params})=>{
      if (method==='Debugger.paused') paused=params;
      if (method==='Runtime.consoleAPICalled' && params.args[0]?.value==='build result') consoleResult=params.args[1]?.value;
      if (method==='Runtime.exceptionThrown') exceptions.push(params.exceptionDetails.text);
    };
    await tab.send('Runtime.enable');
    await tab.send('Debugger.enable');
    const bp=await tab.send('Debugger.setBreakpointByUrl',{url:origin+'/math.js',lineNumber});
    assert.ok(bp.locations.length);
    await click(tab,'textarea');
    await tab.send('Input.insertText',{text:'6 * 7'});
    // The mouse-up reply waits on the very handler we're about to pause.
    let clickError;
    const run=click(tab,'#run').catch(error=>{clickError=error;});
    await until(()=>paused||clickError,'source breakpoint');
    if (clickError) throw clickError;
    assert.ok(paused.hitBreakpoints.includes(bp.breakpointId));
    assert.equal(paused.callFrames[0].functionName,'compute');
    const {result}=await tab.send('Debugger.evaluateOnCallFrame',{
      callFrameId:paused.callFrames[0].callFrameId,expression:'[a,b]',returnByValue:true
    });
    assert.deepEqual(result.value,[6,7]);
    await tab.send('Debugger.removeBreakpoint',{breakpointId:bp.breakpointId});
    await tab.send('Debugger.resume');
    await run;
    if (clickError) throw clickError;
    await until(()=>consoleResult===42 && received==='42','WebAssembly output on console and server');
    await until(()=>tab.evaluate('document.querySelector("#answer").textContent==="42" && document.querySelector("#log").textContent==="Compiling…"'),'first streamed chunk before completion');
    log('Hit the source breakpoint, inspected both arguments, resumed and matched WebAssembly, console, DOM and POST results');
    finishStream();
    notify();
    await until(()=>tab.evaluate('document.querySelector("#log").textContent==="Compiling… done" && document.querySelector("pre").textContent==="module updated"'),'response streaming and hot reload notification');
    assert.deepEqual(exceptions,[]);
    log('Received the final streaming chunk and the live-reload WebSocket message');
    const {data}=await tab.send('Page.captureScreenshot',{format:'png'});
    assert.equal(Buffer.from(data,'base64').readUInt32BE(0),0x89504e47);
    await tab.send('Debugger.disable');
    tab.close();
    await stop();

    offline=true;
    assert.equal((await fetch(origin)).status,503);
    const next=await start();
    const restored=await next.page(p=>p.url===origin+'/');
    await focus(restored);
    await until(()=>restored.evaluate('document.title==="Local editor" && document.body.dataset.loaded==="true" && document.querySelector("textarea").value==="6 * 7"'),'restored editor and IndexedDB');
    assert.equal(await restored.evaluate('performance.getEntriesByType("navigation")[0].workerStart>0'),true);
    assert.equal(await restored.evaluate('!!navigator.serviceWorker.controller'),true);
    log('Relaunched with the server returning 503 and restored the editor from the service worker and the file from IndexedDB');
    restored.close();
  }));
} finally {
  for (const socket of sockets) socket.destroy();
}
