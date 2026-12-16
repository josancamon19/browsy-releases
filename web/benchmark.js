// Every pass must produce the same 36 JavaScript files and source maps.
const reference='ec519504319ed4218b852740cb8bcf7eddfd6f98ab7ac4f03e6e7724e49189ae';
const invalid='Couldn’t verify this run. Keep this tab visible and try again.';
const interrupted='Test stopped when this tab was hidden. Keep it visible and try again.';

function check(ok) {
  if(!ok)throw Error(invalid);
}

function checkOutputs(outputs,count) {
  check(outputs.length===count && outputs.every(({ms,hash})=>
    Number.isFinite(ms) && ms>0 && /^[0-9a-f]{64}$/.test(hash)));
}

async function verify(outputs,subtle) {
  checkOutputs(outputs,180);
  for(let i=0;i<180;i+=36) {
    const hashes=outputs.slice(i,i+36).map(row=>row.hash).join('');
    const bytes=await subtle.digest('SHA-256',new TextEncoder().encode(hashes));
    check(Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('')===reference);
  }
}

export function setup(page) {
  const doc=page.document;
  const byId=id=>doc.getElementById(id);
  const run=byId('run'),status=byId('status'),result=byId('result');
  const activity=byId('activity'),progress=byId('progress'),count=byId('count');
  if(!page.Worker || !page.crypto?.subtle) {
    status.textContent='Open this page over HTTPS in a browser with Web Worker support.';
    return;
  }
  let active,frame,timeout;
  function finish(message,time='') {
    active?.terminate();
    active=null;
    page.clearTimeout(timeout);
    page.cancelAnimationFrame(frame);
    activity.hidden=true;
    run.textContent=time?'Run again':'Try again';
    result.textContent=time;
    status.textContent=message;
  }
  doc.addEventListener('visibilitychange',()=>{
    if(active && doc.hidden)finish(interrupted);
  });
  page.addEventListener('pagehide',()=>{if(active)finish(interrupted);});
  run.disabled=false;
  run.onclick=()=>{
    if(active)return finish('Test stopped.');
    if(doc.hidden)return finish(interrupted);
    result.textContent='';
    status.textContent='Loading TypeScript…';
    run.textContent='Stop test';
    const failed='Couldn’t run the test. Check your connection and try again.';
    try {
      active=new page.Worker(new URL('worker.js',import.meta.url).href);
    } catch { return finish(failed); }
    const worker=active;
    let phase='loading',started,previous,frames=0,edits=0;
    function tick(time) {
      if(active!==worker || phase!=='running')return;
      if(!Number.isFinite(time) || time<previous)return finish(invalid);
      if(previous!==undefined)frames++;
      previous=time;
      frame=page.requestAnimationFrame(tick);
    }
    timeout=page.setTimeout(()=>finish('The test took too long. Try again.'),120000);
    worker.onerror=worker.onmessageerror=()=>{if(active===worker)finish(failed);};
    worker.onmessage=async event=>{
      const received=page.performance.now();
      if(active!==worker)return;
      if(doc.hidden)return finish(interrupted);
      try {
        const data=event.data;
        check(!data.error);
        if(phase==='loading') {
          check(data.version==='5.9.3');
          phase='warming';
          status.textContent='Warming up…';
          worker.postMessage({count:4,start:-4});
        } else if(phase==='warming') {
          checkOutputs(data.outputs,4);
          phase='running';
          progress.value=0;
          count.textContent='0 / 180';
          activity.hidden=false;
          status.textContent='Compiling edits…';
          frame=page.requestAnimationFrame(tick);
          started=page.performance.now();
          worker.postMessage({count:180,start:0});
        } else if('progress' in data) {
          check(phase==='running' && data.progress===edits+6 && data.progress<=180);
          edits=data.progress;
          progress.value=edits;
          count.textContent=edits+' / 180';
        } else {
          const elapsed=received-started;
          check(phase==='running' && edits===180 && frames>20 && Number.isFinite(elapsed) && elapsed>0);
          phase='verifying';
          page.cancelAnimationFrame(frame);
          status.textContent='Checking the results…';
          await verify(data.outputs,page.crypto.subtle);
          if(active!==worker)return;
          if(doc.hidden)return finish(interrupted);
          finish('180 edits verified. Lower is faster.',(elapsed/1000).toFixed(2)+' s');
        }
      } catch { if(active===worker)finish(invalid); }
    };
  };
}

if(typeof window!=='undefined')setup(window);
