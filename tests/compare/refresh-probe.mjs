// A test-only build emits duration and visibility, never titles or URLs.
// Listen from process creation to account for the initial rail attachment.
export function probe() {
  const frames=[];
  let partial='',valid=true;
  function receive(bytes) {
    const lines=(partial+bytes).split('\n');
    partial=lines.pop().slice(-1024);
    for(const line of lines) {
      if(!line.includes('RAIL_SAMPLE '))continue;
      const match=/RAIL_SAMPLE (\d+) (\d+) (\d+) ([01]) ([01])\.$/.exec(line);
      if(!match) {valid=false;continue;}
      const [serial,stamp,elapsed,frozen,visible]=match.slice(1).map(Number);
      if(serial!==frames.length+1 || !Number.isSafeInteger(stamp) || !Number.isSafeInteger(elapsed))valid=false;
      frames.push({serial,stamp,elapsed,frozen,visible});
    }
  }
  function readings(startEpochMs) {
    if(!valid || !frames.some(f=>f.visible && !f.frozen && f.stamp/1000<startEpochMs))
      throw Error('Missing sidebar during setup or incomplete trace');
    // Keep a one-second margin before navigation and the time through
    // the fixed three-second observation. Store relative timings only.
    return frames.filter(f=>f.stamp/1000>=startEpochMs-1000).map(f=>({
      sequence:f.serial,atMs:f.stamp/1000-startEpochMs,durationNs:f.elapsed,paused:!!f.frozen,visible:!!f.visible,
    }));
  }
  return {receive,readings};
}
