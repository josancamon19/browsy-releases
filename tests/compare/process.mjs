import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';

async function shutdown(child,closed) {
  if(!child?.pid) return;
  if(child.exitCode===null && child.signalCode===null) {
    const exited=new Promise(resolve=>child.once('exit',resolve));
    child.kill('SIGTERM');
    if(await Promise.race([exited,pause(5000,'timeout',{ref:false})])==='timeout') {
      child.kill('SIGKILL');
      await exited;
    }
  }
  // The vendor updater may inherit stderr and outlive its parent. A detached
  // spawn gives this trial its own process group, never a user's other windows.
  const drained=ms=>Promise.race([closed,pause(ms,false,{ref:false})]);
  if(!await drained(500) && child.pid>1) {
    for(const why of ['SIGTERM','SIGKILL']) {
      try { process.kill(-child.pid,why); }
      catch(error) { if(error.code!=='ESRCH') throw error; break; }
      if(await drained(1000)) break;
    }
    child.stderr.destroy();
  }
}

// Only invoke the test bundle or a vendor binary checked by compare.sh.
// A fresh profile also holds a private home for process-wide caches.
export function startBrowser({name,kind,binary,meter,profile,first,more=[],restore=false,signal,traceSite},reject) {
  signal.throwIfAborted();
  const arc=kind==='arc-core';
  const home=join(profile,'user');
  // The Browsy site fixture sets exactly these flags in its test entry point.
  const trace=traceSite?['--trace-startup=loading,blink.user_timing,devtools.timeline',
    '--trace-startup-duration='+(more.length?80:36),'--trace-startup-format=json',
    '--trace-startup-file='+join(profile,'load.json')]:[];
  const args=kind==='browsy'?['--agent',profile,...(restore?[]:[first])]:[
    '--headless=new','--user-data-dir='+profile,'--no-default-browser-check','--no-first-run',
    '--use-mock-keychain','--enable-gpu','--screen-info={1600x1000}','--window-size=1195,946',
    '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',
    ...(arc||!more.length?[]:['--disable-popup-blocking']),...trace,first];
  const env={...process.env,HOME:home,CFFIXED_USER_HOME:home};
  if(arc) env.BROWSY_LOCAL_TABS=[first,...more].join(' ');
  let diagnostics='';
  const start=performance.now();
  const child=spawn(binary,args,{env,detached:true,stdio:['pipe','ignore','pipe']});
  const closed=new Promise(resolve=>child.once('close',()=>resolve(true)));
  child.stdin.on('error',reject);
  child.stderr.on('data',bytes=>{diagnostics=(diagnostics+bytes).slice(-2500);});
  child.once('error',reject);
  function earlyExit(code,why) {
    reject(Error(name+' stopped early ('+(why??code)+') '+diagnostics));
  }
  child.once('exit',earlyExit);
  function read(includeRenderers=false) {
    if(child.exitCode!==null || child.signalCode) throw Error(name+' exited before sampling');
    const args=[String(child.pid)];
    if(includeRenderers) args.push('--renderers');
    const stats=JSON.parse(execFileSync(meter,args,{encoding:'utf8',timeout:3000}));
    assert.equal(stats.pressure,1,'Stopping for memory pressure');
    return {ms:performance.now()-start,...stats};
  }
  // The controller can be waiting on startup or a 20-second warmup. Watch
  // the Mac then too, but keep setup readings out of workload measurements.
  const startup=setInterval(()=>{
    try { read(); }
    catch(error) { clearInterval(startup);reject(error); }
  },1000);
  return {
    start,
    observe:handler=>child.stderr.on('data',handler),
    get diagnostics(){return diagnostics;},
    advance:()=>child.stdin.write('n'),
    async verifySidebar() {
      assert.equal(kind,'browsy');
      child.stdin.write('r');
      for(let i=0;i<100;i++) {
        const reply=diagnostics.match(/BROWSY_RAIL_(OK|FAIL)\r?\n/);
        if(reply) {
          assert.equal(reply[1],'OK','Sidebar rows or active tab do not match the workload');
          return;
        }
        await pause(20,undefined,{signal});
      }
      throw Error('No response from the native sidebar');
    },
    sample(includeRenderers=false) {
      clearInterval(startup);
      return read(includeRenderers);
    },
    close() {
      clearInterval(startup);
      child.removeListener('exit',earlyExit);
      return shutdown(child,closed);
    },
  };
}
