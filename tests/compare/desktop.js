// Identical control page in all three desktop apps. The pinned worker owns
// compilation, source map generation and hashing, including the four warmups.
const worker=new Worker('worker.js');
const label=document.querySelector('p');
const frames=[],progress=[];
let started,previous,interrupted=false;
function visible() {
  const rect=label.getBoundingClientRect();
  return !document.hidden && !interrupted && rect.width===128 && rect.height===32 &&
    rect.left>=0 && rect.top>=0 && rect.right<=innerWidth && rect.bottom<=innerHeight;
}
async function send(phase,data) {
  const response=await fetch(phase,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(data)});
  if(!response.ok) throw Error('Unexpected phase');
}
function fail() {
  worker.terminate();
  void send('failed',{}).catch(()=>{});
}
function tick(now) {
  if(started===undefined) return;
  if(previous!==undefined) frames.push(now-previous);
  previous=now;
  requestAnimationFrame(tick);
}
document.addEventListener('visibilitychange',()=>{
  if(started!==undefined && document.hidden) interrupted=true;
});
window.addEventListener('blur',()=>{
  if(started!==undefined) interrupted=true;
});
worker.onerror=fail;
worker.onmessage=async({data})=>{
  const now=performance.now();
  try {
    if(data.error) return fail();
    if(data.version) {
      await send('ready',{version:data.version});
      worker.postMessage({count:4,start:-4});
    } else if(started===undefined) {
      await send('begin',{hidden:document.hidden,visible:visible(),warmups:data.outputs.length});
      if(!visible()) return fail();
      requestAnimationFrame(tick);
      started=performance.now();
      worker.postMessage({count:180,start:0});
    } else if(data.progress) {
      progress.push(data.progress);
      label.textContent=data.progress+' / 180';
    } else {
      const elapsedMs=now-started;
      started=undefined;
      worker.terminate();
      await send('done',{visible:visible(),elapsedMs,outputs:data.outputs,frames,progress});
      location.replace('about:blank');
    }
  } catch { fail(); }
};
