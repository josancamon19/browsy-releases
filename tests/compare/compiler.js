const worker=new Worker('worker.js');
const send=(name,data={})=>fetch(name,{method:'POST',body:JSON.stringify({
  ...data,hidden:document.hidden,viewport:[innerWidth,innerHeight,devicePixelRatio],
})});
const frames=[],progress=[];
const label=document.querySelector('p');
let measured=false,previous;
function tick(time) {
  if(!measured) return;
  if(previous) frames.push(time-previous);
  previous=time;
  requestAnimationFrame(tick);
}
worker.onmessage=async ({data})=>{
  if(data.error) return send('failed');
  // Faster refresh rates must not create extra layout and paint work.
  if(data.progress) {
    label.textContent=data.progress+' / 180';
    progress.push(data.progress);
    return;
  }
  if(data.version) {
    await send('ready',{version:data.version});
    worker.postMessage({count:4,start:-4});
  } else if(!measured) {
    await send('begin');
    measured=true;
    requestAnimationFrame(tick);
    worker.postMessage({count:180,start:0});
  } else {
    measured=false;
    await send('done',{frames,progress,outputs:data.outputs});
    worker.terminate();
  }
};
worker.onerror=()=>send('failed');
