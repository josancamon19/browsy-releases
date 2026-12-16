// Serve precisely the same editor, calendar and Markdown renderer to every
// browser. Fetch releases once, check the full tarballs and run no npm scripts.
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const archives=[
  ['codemirror','5.65.20','i5dLDDxwkFCbhjvL2pNjShsojoL3XHyDwsGv1jqETUoW+lzpBKKqNTUWgQwVAOa0tUm4BwekT455ujafi8payA==',
    {'editor.css':'lib/codemirror.css','editor.js':'lib/codemirror.js','syntax.js':'mode/javascript/javascript.js'}],
  ['fullcalendar','6.1.19','/DsMLYyU1kdOVojaV+ITNH2cHlHtyt6X3m4P6hhH0kwfHZpQbXajJnDbnFIufu/BdE9YcknMRPJj3R7FbPkg1A==',
    {'calendar.js':'index.global.min.js'}],
  ['marked','15.0.12','8dD6FusOQSrpv9Z1rdNMdlSgQOIP880DHqnohobOmYLElGEqAL/JvxvuxZO16r4HtjTlfPRDC1hbvxC9dPN2nA==',
    {'markdown.js':'marked.min.js'}],
];

const compiler=['typescript','5.9.3','jl1vZzPDinLr9eUt3J/t7V6FgNEw9QjvBPdysz9KfQDD41fQrC2Y4vKQdiaUpFT4bXlb1RHhLpp8wtm6M5TgSw==',
  {'typescript.js':'lib/typescript.js'}];

export async function assets(cache='.build/compare',group='tabs') {
  const files=new Map();
  await mkdir(cache,{recursive:true});
  for(const [name,version,sha512,entries] of group==='typescript'?[compiler]:archives) {
    const archive=name+'-'+version+'.tgz';
    const path=join(cache,archive);
    const local=await readFile(path).catch(e=>{if(e.code!=='ENOENT') throw e;});
    const limit=12*1024*1024;
    const data=local??execFileSync('curl',['-fsS','--proto','=https','--retry','2','--max-time','60',
      'https://registry.npmjs.org/'+name+'/-/'+archive],{maxBuffer:limit});
    if(createHash('sha512').update(data).digest('base64')!==sha512)
      throw Error('Incorrect package digest for '+archive);
    if(!local) await writeFile(path,data);
    for(const [url,entry] of Object.entries(entries)) {
      const content=execFileSync('tar',['-xzOf','-','package/'+entry],{input:data,maxBuffer:limit});
      if(!content.length) throw Error('Missing fixture asset '+entry);
      files.set('/'+url,content);
    }
  }
  return files;
}
