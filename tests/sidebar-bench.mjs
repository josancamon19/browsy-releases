import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {withProfile} from './e2e/session.mjs';
import {until} from '../scripts/cdp.mjs';
import {summary} from './processes.mjs';

const labels={
  ordinary:['Sidebar click to confirmed selection',20],
  queued:['Sidebar click with a pending window update',20],
  draw:['Full sidebar redraw to an AppKit bitmap',20],
  expand:['Expand a 5,000-link folder, including save and layout',10],
  collapse:['Collapse the same folder, including save and layout',10],
  scroll4:['Scroll the saved list 4 rows and lay out controls',30],
  scroll30:['Scroll the saved list 30 rows and lay out controls',30],
  height:['Lay out the sidebar during window height changes',60],
  width:['Lay out the sidebar during divider width changes',60],
  visibleTitle:['Visible tab title change',40,true],
  visibleLoading:['Visible tab loading change',40,true],
  visibleURL:['Visible tab URL change with the same title',40,true],
  offscreenTitle:['Offscreen tab title change',40,true],
  offscreenLoading:['Offscreen tab loading change',40,true],
  offscreenURL:['Offscreen tab URL change with the same title',40,true]
};

await withProfile(async({directory,start})=>{
  const app=await start({binary:process.argv[2]});
  const samples=await Promise.race([
    until(()=>readFile(join(directory,'measurements.json'),'utf8'),'AppKit measurements',20000),
    app.exit.then(()=>{throw Error('Sidebar benchmark stopped early. '+app.diagnostics());})
  ]);
  const data=JSON.parse(samples);
  const checkLayout=process.env.BROWSY_CHECK_TAB_LAYOUT==='1';
  const checkSwitches=process.env.BROWSY_CHECK_SWITCHES==='1';
  for(const [key,[name,requireZero]] of Object.entries({
    sameSnapshot:['Unchanged snapshot',checkLayout],
    inboxTitle:['Pinned inbox title change',checkLayout],
    pageTitle:['Ordinary page title change',checkLayout],
    ordinarySwitch:['Switch between ordinary tabs',checkSwitches],
    pinSwitch:['Switch between pinned Gmail and Calendar',checkSwitches],
    mixedSwitch:['Switch between Gmail and an ordinary tab',checkSwitches],
    ordinaryLoading:['Ordinary tab loading change',checkSwitches]
  })) {
    const times=data[key],requests=data[key+'Requests'];
    assert.equal(times?.length,40,name);
    assert.ok(times.every(ms=>Number.isFinite(ms) && ms>0));
    assert.equal(requests?.length,times.length);
    assert.ok(requests.every(n=>n===0 || n===1));
    const total=requests.reduce((a,b)=>a+b,0);
    summary(name+' in 100 generated records · '+total+' full model requests',times,4);
    if(requireZero) assert.equal(total,0,name);
  }
  for (const [key,[label,count,trackRebuilds]] of Object.entries(labels)) {
    assert.equal(data[key]?.length,count,label);
    assert.ok(data[key].every(value=>value>0 && Number.isFinite(value)),label);
    if (trackRebuilds) {
      // Keep the same measurements useful on either side of a layout change.
      const rebuilds=data[key+'Rebuilds'];
      assert.equal(rebuilds?.length,count,label+' rebuild count');
      assert.ok(rebuilds.every(n=>Number.isSafeInteger(n) && n>=0),label+' invalid rebuild count');
      const layouts=rebuilds.reduce((a,b)=>a+b,0);
      summary(label+' · '+layouts+' full rebuilds',data[key],4);
      if(checkLayout) assert.equal(layouts,0,label+' triggered a layout');
    } else summary(label,data[key],2);
  }
});
