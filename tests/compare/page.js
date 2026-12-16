// The controller returns the public address only after startup has settled.
requestAnimationFrame(()=>requestAnimationFrame(async ()=>{
  const report=phase=>fetch(phase,{method:'POST',body:JSON.stringify({
    viewport:[innerWidth,innerHeight,devicePixelRatio],hidden:document.hidden,
  })}).then(r=>r.text());
  await report('ready');
  location.replace(await report('begin'));
}));
