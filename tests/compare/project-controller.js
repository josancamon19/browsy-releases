// Run entirely on a loopback page. Each real page takes over its own tab.
async function report(phase) {
  return fetch(location.href,{method:'POST',body:JSON.stringify({
    phase,hidden:document.hidden,viewport:[innerWidth,innerHeight,devicePixelRatio],opener:!!window.opener,
  })}).then(r=>r.text());
}
async function start() {
  const control=location.pathname.endsWith('/start');
  if(!control) {
    const page=await report('ready');
    if(page) location.replace(page);
    return;
  }
  await report('ready');
  for(;;) {
    const url=await report('open');
    if(!url) return;
    // ArcCore's test host opens the same next tab after this signal.
    if(url!=='native') window.open(url,'_blank','noopener,noreferrer');
  }
}
requestAnimationFrame(()=>requestAnimationFrame(start));
