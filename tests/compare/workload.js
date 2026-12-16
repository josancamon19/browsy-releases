// A self-running, signed-out four-site workload. It has no browser detection.
// Each page acknowledges its own rendering and output before advancing.
const main=document.querySelector('main');
const app=main.id;
const desktop=main.hasAttribute('data-desktop');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const check=(ok,message)=>{if(!ok) throw Error(message);};
const send=(event,detail={})=>fetch(location.pathname,{
  method:'POST',body:JSON.stringify({event,app,hidden:document.hidden,...detail}),
}).then(response=>response.text());
document.addEventListener('visibilitychange',()=>void send('visibility'));

function inbox() {
  const topics=['review','release','build','schedule'];
  main.innerHTML='<input placeholder="Search inbox"><section><div></div><article></article></section>';
  const list=main.querySelector('div'), message=main.querySelector('article'), field=main.querySelector('input');
  const rows=Array.from({length:480},(_,i)=>{
    const row=document.createElement('button');
    const topic=topics[i%topics.length];
    row.innerHTML='<b>Project '+(i%23)+'</b><span>Re: '+topic+' #'+i+'</span><time>12:30</time>';
    row.onclick=()=>{
      list.querySelector('.selected')?.classList.remove('selected');
      row.classList.add('selected');
      message.innerHTML='<h2>'+topic+' #'+i+'</h2><p>Here is the updated checklist for this branch.</p>'+
        '<pre>'+Array.from({length:30},(_,k)=>'task '+i+' / change '+k).join('\n')+'</pre>';
    };
    list.append(row);
    return row;
  });
  field.oninput=()=>rows.forEach((row,i)=>{row.hidden=!topics[i%4].includes(field.value);});
  rows[0].click();
  return i=>{
    const topic=Math.floor(i/4)%4;
    if(i%4===0) {
      field.value=topics[topic];
      field.dispatchEvent(new Event('input'));
    }
    const index=(i*13%120)*4+topic;
    rows[index].click();
    rows[index].scrollIntoView({block:'center'});
    const title=message.firstElementChild.textContent;
    check(title===topics[topic]+' #'+index && rows[index].offsetHeight,'Missing mail result');
    return title;
  };
}

function calendar() {
  const events=Array.from({length:365},(_,i)=>({
    title:'Review '+i,
    start:new Date(Date.UTC(2026,0,1+i,9+i%7)).toISOString(),
    end:new Date(Date.UTC(2026,0,1+i,10+i%7)).toISOString(),
  }));
  const view=new FullCalendar.Calendar(main,{
    timeZone:'UTC',initialDate:'2026-04-06',initialView:'timeGridWeek',
    now:'2026-04-06',events,height:800,slotMinTime:'08:00',slotMaxTime:'18:00',
  });
  view.render();
  return i=>{
    if(i%6===0) view.changeView('dayGridMonth');
    else if(i%6===1) view.changeView('timeGridWeek');
    else if(i%6<=3) view.next();
    else view.prev();
    check(main.querySelector('.fc-event')?.offsetWidth,'Calendar event missing');
    return view.view.type+view.getDate().toISOString();
  };
}

function chat() {
  const messages=Array.from({length:80},(_,i)=>
    '### Reply '+i+'\nHere is the current value.\n\n```js\nconst value = '+i+';\n```\n');
  main.innerHTML=messages.map(m=>'<article>'+marked.parse(m)+'</article>').join('')+'<article></article>';
  const reply=main.lastElementChild;
  let markdown='';
  return i=>{
    markdown+='**Result '+i+'** on line `'+(i*3)+'` is ready. '+(i%3===2?'\n\n':'');
    reply.innerHTML=marked.parse(markdown);
    window.scrollTo(0,document.body.scrollHeight);
    const last=reply.querySelector('strong:last-of-type');
    check(last && reply.querySelectorAll('code').length===i+1,'Missing streamed Markdown');
    return reply.textContent.length;
  };
}

function editor() {
  const lines=Array.from({length:1600},(_,i)=>'export const item'+i+' = {id: '+i+', name: "view"};');
  const view=CodeMirror(main,{value:lines.join('\n'),lineNumbers:true,mode:'javascript'});
  view.setSize('100%',800);
  const edit=i=>{
    const line=i*11%lines.length;
    const position={line,ch:lines[line].length};
    view.replaceRange(' // edit '+i,position);
    view.setCursor(line,13);
    view.scrollIntoView({line,ch:0},120);
    const result=view.getLine(line);
    check(result===lines[line]+' // edit '+i && view.lineCount()===1600 &&
      main.querySelector('.CodeMirror-line')?.offsetHeight,'Editor update missing');
    return result;
  };
  edit.verify=count=>{
    for(let i=0;i<count;i++) {
      const line=i*11%lines.length;
      check(view.getLine(line)===lines[line]+' // edit '+i,'Unsaved line lost');
    }
  };
  return edit;
}

function gpu() {
  const canvas=document.createElement('canvas');
  const gl=canvas.getContext('webgl2',{failIfMajorPerformanceCaveat:true});
  check(gl,'No WebGL 2 context');
  gl.clearColor(.2,.6,.4,1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  const pixel=new Uint8Array(4);
  gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
  check([51,153,102,255].every((v,i)=>Math.abs(v-pixel[i])<=1),'Incorrect GPU output');
  return {renderer:gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
    accelerated:gl.getContextAttributes().failIfMajorPerformanceCaveat};
}

const viewport=()=>[innerWidth,innerHeight,devicePixelRatio];
const steps=Number(main.dataset.steps), period=Number(main.dataset.period);
const [width,height,scale]=main.dataset.viewport.split(',').map(Number);
let resized=false,windowSize;

function geometry() {
  if(!desktop) return {viewport:viewport()};
  const rect=window.frameElement.getBoundingClientRect();
  return {viewport:viewport(),windowViewport:[parent.innerWidth,parent.innerHeight,parent.devicePixelRatio],
    frame:[rect.left,rect.top,rect.width,rect.height]};
}

function sized() {
  if(innerWidth!==width || innerHeight!==height || devicePixelRatio!==scale) return false;
  if(!desktop) return true;
  const rect=window.frameElement.getBoundingClientRect();
  return rect.width===width && rect.height===height && rect.left>=0 && rect.top>=0 &&
    rect.right<=parent.innerWidth && rect.bottom<=parent.innerHeight &&
    (!windowSize || (parent.innerWidth===windowSize[0] && parent.innerHeight===windowSize[1] &&
      parent.devicePixelRatio===windowSize[2]));
}

async function settleViewport() {
  // A restored tab can paint before the window has finished layout. Keep
  // that paint timing, but require the exact test size for two frames.
  const first=viewport(),deadline=performance.now()+1000;
  let stable=0;
  while(stable<2 && performance.now()<deadline) {
    await frame();
    stable=sized()?stable+1:0;
  }
  check(stable===2,'Unstable initial viewport '+first+' → '+viewport());
  if(desktop) {
    windowSize=geometry().windowViewport;
    parent.addEventListener('resize',()=>{resized=true;});
  }
  addEventListener('resize',()=>{if(!sized()) resized=true;});
  return first;
}

async function play(action,offset) {
  check(!resized && sized(),'Viewport changed before work');
  const values=[],lag=[],start=performance.now();
  for(let i=0;i<steps;i++) {
    const target=start+i*period;
    if(performance.now()<target) await wait(target-performance.now());
    await frame();
    check(!document.hidden && !resized && sized(),'Visibility or viewport changed during work');
    values.push(action(i+offset));
    lag.push(performance.now()-target);
  }
  await frame();
  action.verify?.(offset+steps);
  check(!resized && sized(),'Viewport changed at completion');
  return {...geometry(),values,lag,elapsed:performance.now()-start};
}

async function verifyAfterIdle(result,edit) {
  // Capture state before reporting completion. On the desktop the server
  // holds the response until the entire quiet interval is over.
  const text=edit?null:main.textContent;
  const search=main.querySelector('input')?.value;
  const selection=main.querySelector('.selected');
  const {next,after}=JSON.parse(await send('done',result));
  if(next) window.open(next,'_blank','noopener');
  if(after) await wait(after);
  const started=Date.now();
  check(!resized && sized(),'Viewport changed before the retention check');
  if(edit) edit.verify(steps);
  else check(main.textContent===text && main.querySelector('input')?.value===search &&
    main.querySelector('.selected')===selection,'Page content changed during idle');
  // The desktop server also rejects a second document request from any
  // browser, including those without the wasDiscarded property.
  await send('retained',{started,discarded:desktop?document.wasDiscarded===true:document.wasDiscarded});
  if(edit) await send('done',await play(edit,steps));
}

async function run() {
  const action=({inbox,calendar,chat,editor})[app]();
  const graphics=!desktop && app==='inbox'?gpu():{};
  await document.fonts.ready;
  let paint;
  if(!desktop) {
    const end=performance.now()+4000;
    while(!performance.getEntriesByName('first-contentful-paint').length && performance.now()<end)
      await wait(30);
    paint=performance.getEntriesByName('first-contentful-paint')[0]?.startTime;
    check(!document.hidden && paint!==undefined && main.offsetHeight,'No visible first paint');
  }
  const firstViewport=await settleViewport();
  const rect=main.getBoundingClientRect();
  const rendered=rect.width>0 && rect.height>0 && rect.left<innerWidth && rect.right>0 &&
    rect.top<innerHeight && rect.bottom>0;
  await send('ready',{...geometry(),firstViewport,...graphics,paint,rendered});
  return verifyAfterIdle(await play(action,0),app==='editor'?action:null);
}
run().catch(error=>send('error',{message:String(error).slice(0,160)}));
