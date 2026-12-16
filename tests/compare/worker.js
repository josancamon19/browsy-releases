// Compile generated code inside one worker while the page keeps rendering.
importScripts('typescript.js');
const count=260;
const code=Array.from({length:count},(_,i)=>
  'export type Filter'+i+'<T extends string>={ id:number; name:T; cursor?:string };' +
  'export function filter'+i+'<T extends string>(input:Filter'+i+'<T>[],name:T){\n'+
  '  return input.filter(({id,name:key})=>id>='+i+' && key===name)\n'+
  '    .map(({cursor,...rest})=>({href:(cursor??"first").toLowerCase(),...rest}));\n}\n').join('\n');
const enc=new TextEncoder();
async function compile(i) {
  const source=code+'\nexport const edit:number='+i+';\n';
  const tic=performance.now();
  const result=ts.transpileModule(source,{fileName:'tasks.ts',compilerOptions:{
    target:ts.ScriptTarget.ES2019,module:ts.ModuleKind.ESNext,sourceMap:true,strict:true
  },reportDiagnostics:true});
  if(result.diagnostics.length || !result.outputText.includes('export const edit = '+i+';') || !result.sourceMapText) throw Error('Bad compiler output');
  const ms=performance.now()-tic;
  const hash=await crypto.subtle.digest('SHA-256',enc.encode(result.outputText+result.sourceMapText));
  return {ms,hash:Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')};
}
onmessage=async ({data})=>{
  const outputs=[];
  try{
    for(let i=0;i<data.count;i++) {
      outputs.push(await compile(i%36+data.start));
      if(data.start===0 && (i+1)%6===0)postMessage({progress:i+1});
    }
    postMessage({outputs});
  }catch(e){postMessage({error:e.message});}
};
postMessage({version:ts.version});
