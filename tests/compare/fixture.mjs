import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

export const viewport=[1195,859,1];
export const desktopViewport=[680,500,1];

export const tasks=[
  {app:'inbox',hash:'299118af1f5e7c56f5b6e9cf24a542d72cafbc60571346142d2da2dd91c9e21f',
    host:'127.0.0.1',scripts:[],steps:48,period:50},
  {app:'calendar',hash:'8c1cb8f4b21089ec92d8fbf3b9573510f0d57d2059b2be6954e70b040c1d4ac7',
    host:'cal.localhost',scripts:['calendar'],steps:24,period:100},
  {app:'chat',hash:'76879b78938e01f0f463035e2e677ca5dd0e2924a534c3c338e30c1b838ba7f1',
    host:'chat.localhost',scripts:['markdown'],steps:96,period:40},
  {app:'editor',hash:'95a66b16130782200cbed70d200b624f3ce92abe7d8051ee23d85954bd0ae84b',
    host:'code.localhost',scripts:['editor','syntax'],steps:144,period:40},
];

export const continuedEditor={...tasks.at(-1),hash:'29c6b802efdcc944c97a8e09a76649caaeff109f2c9ea00212949f6be48678d8'};

const css=[
  'body{font:15px system-ui;margin:20px;color:#222}main{width:100%}input{padding:8px;width:30%}',
  'section{display:grid;grid-template-columns:45% 55%;margin-top:10px}section>div{height:750px;overflow:auto}',
  'button:not([hidden]){cursor:pointer}section button:not([hidden]){display:grid;grid-template-columns:25% 55% 20%;',
  'background:#fff;border:0;border-bottom:1px solid #ddd;text-align:left;padding:12px;width:100%}',
  'section button.selected{background:#eee}article{margin:0 auto;max-width:700px;padding:12px 30px}',
  'pre{background:#eee;padding:12px}#editor{font-size:14px}',
].join('');

export function taskPage({app,steps,period,scripts},desktop=false) {
  const size='data-viewport="'+(desktop?desktopViewport:viewport)+'"'+(desktop?' data-desktop':'');
  return '<!doctype html><meta charset="utf-8"><title>'+app+'</title><link rel="icon" href="data:,">'+
    (app==='editor'?'<link rel="stylesheet" href="editor.css">':'')+'<style>'+css+'</style>'+
    '<main id="'+app+'" data-steps="'+steps+'" data-period="'+period+'" '+size+'></main>'+
    [...scripts,'workload'].map(name=>'<script defer src="'+name+'.js"></script>').join('');
}

export async function fixture(files,onEvent,fail) {
  const nonce=randomUUID();
  const pages=new Map();
  const primed=Promise.withResolvers();
  let visits=0;
  files.set('/workload.js',await readFile(new URL('workload.js',import.meta.url)));
  const server=createServer((req,res)=>void handle(req,res).catch(error=>{
    res.writeHead(400).end();
    fail(error);
  }));
  async function handle(req,res) {
    const location='http://'+req.headers.host+req.url;
    if(location===setup && req.method==='GET') {
      res.setHeader('Cache-Control','no-store');
      if(++visits===1) {
        res.writeHead(200,{'Content-Type':'text/html'}).end(
          '<!doctype html><link rel="icon" href="data:,"><title>Start</title><p>Ready</p>');
        primed.resolve();
      } else {
        // Both an explicitly opened tab and a restored one take this same redirect.
        assert.equal(visits,2,'Unexpected additional startup tab');
        res.writeHead(302,{Location:urls[0]}).end();
      }
      return;
    }
    const page=pages.get(location);
    if(!page) return res.writeHead(404).end();
    const {app}=page;
    res.setHeader('Cache-Control','no-store');
    if(req.method==='POST') {
      let data='';
      for await(const chunk of req) {
        data+=chunk;
        assert.ok(data.length<32768,'Invalid sample');
      }
      const event=JSON.parse(data);
      assert.equal(event.app,app);
      const next=await onEvent(event);
      res.writeHead(200,{'Content-Type':'text/plain'}).end(next??'');
      return;
    }
    if(req.method!=='GET') return res.writeHead(405).end();
    const resource=req.url.slice(nonce.length+1);
    if(files.has(resource)) {
      const content=resource.endsWith('.css')?'text/css':'application/javascript';
      res.writeHead(200,{'Content-Type':content}).end(files.get(resource));
    } else {
      res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end(taskPage(page));
    }
  }
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const setup='http://127.0.0.1:'+server.address().port+'/'+nonce+'/setup';
  const urls=tasks.map(task=>{
    const prefix='http://'+task.host+':'+server.address().port+'/'+nonce;
    for(const key of [task.app,...task.scripts.map(script=>script+'.js'),'workload.js',
      ...(task.app==='editor'?['editor.css']:[])]) pages.set(prefix+'/'+key,task);
    return prefix+'/'+task.app;
  });
  return {urls,setup,primed:primed.promise,get visits(){return visits;},
    close:()=>{server.close();server.closeAllConnections();}};
}
