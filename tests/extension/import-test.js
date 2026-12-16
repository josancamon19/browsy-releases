import {parseCookies,writeCookies} from './cookies.js';

const example=[{name:'smoke',value:'yes',domain:'127.0.0.1',hostOnly:true,
  secure:false,path:'/',sameSite:'Lax',expirationDate:Date.now()/1000+3600}];
const {records}=parseCookies(JSON.stringify(example));
const result=await writeCookies(records,details=>chrome.cookies.set(details));
document.title=result.imported===1 ? 'Saved test cookie' : 'Failed';
