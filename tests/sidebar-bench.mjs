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
  width:['Lay out the sidebar during divider width changes',60]
};

await withProfile(async({directory,start})=>{
  const app=await start({binary:process.argv[2]});
  const samples=await Promise.race([
    until(()=>readFile(join(directory,'measurements.json'),'utf8'),'AppKit measurements',20000),
    app.exit.then(()=>{throw Error('Sidebar benchmark stopped early. '+app.diagnostics());})
  ]);
  const data=JSON.parse(samples);
  for (const [key,[label,count]] of Object.entries(labels)) {
    assert.equal(data[key]?.length,count,label);
    assert.ok(data[key].every(value=>value>0 && Number.isFinite(value)),label);
    summary(label,data[key],2);
  }
});
