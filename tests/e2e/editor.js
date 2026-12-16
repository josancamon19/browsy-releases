import {compute} from './math.js';

const editor=document.querySelector('textarea');
const output=document.querySelector('#answer');
const log=document.querySelector('#log');
const gl=document.querySelector('canvas').getContext('webgl2');
gl.clearColor(0.2,0.6,0.4,1);
gl.clear(gl.COLOR_BUFFER_BIT);
const pixel=new Uint8Array(4);
gl.readPixels(64,32,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
document.body.dataset.pixel=pixel.join(',');

const request=indexedDB.open('project',1);
request.onupgradeneeded=()=>request.result.createObjectStore('files');
const db=await new Promise((resolve,reject)=>{
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
});
const read=db.transaction('files').objectStore('files').get('main.js');
read.onsuccess=()=>{editor.value=read.result||'';document.body.dataset.loaded='true';};

await navigator.serviceWorker.register('/sw.js');
await navigator.serviceWorker.ready;
const live=new WebSocket('ws://'+location.host+'/changes');
live.onmessage=event=>document.querySelector('pre').textContent=event.data;
document.querySelector('#run').onclick=async()=>{
  // The fixture accepts only a numeric product, never arbitrary JavaScript.
  const match=editor.value.match(/^(\d+) \* (\d+)$/);
  if (!match) throw new Error('Invalid expression');
  const value=compute(Number(match[1]),Number(match[2]));
  const write=db.transaction('files','readwrite');
  write.objectStore('files').put(editor.value,'main.js');
  await new Promise((resolve,reject)=>{write.oncomplete=resolve;write.onerror=()=>reject(write.error);});
  output.textContent=String(value);
  console.info('build result',value);
  const response=await fetch('/build',{method:'POST',body:String(value)});
  for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
    log.textContent+=part;
  }
};
