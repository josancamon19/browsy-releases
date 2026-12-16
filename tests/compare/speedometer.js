// Standalone controller for the locally served Speedometer 3.1 release.
addEventListener('load',async ()=>{
  const send=(phase,body)=>fetch(phase,{method:'POST',body:JSON.stringify({
    ...body,viewport:[innerWidth,innerHeight,devicePixelRatio],hidden:document.hidden,
  })});
  await send('ready',{version:document.title});
  const observer=new MutationObserver(()=>{
    if(document.documentElement.dataset.visibleSection!=='summary') return;
    observer.disconnect();
    const scores=benchmarkClient._measuredValuesList.map(({score,tests})=>({
      score,times:Object.fromEntries(Object.entries(tests).map(([name,test])=>[
        name,[test.total,Object.keys(test.tests).length],
      ])),
    }));
    void send('done',{scores,valid:document.getElementById('summary').classList.contains('valid'),
      completed:document.getElementById('progress-completed').value});
  });
  observer.observe(document.documentElement,{attributeFilter:['data-visible-section']});
  await send('begin');
  document.querySelector('.start-tests-button').click();
},{once:true});
