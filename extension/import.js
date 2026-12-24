import {parseCookies,importSites,maxFileBytes} from './cookies.js';

const byId = id => document.getElementById(id);
const file=byId('file'), status=byId('status'), all=byId('all');
const choose=byId('choose'), submit=byId('import'), cancel=byId('cancel');
const sites=byId('sites'), review=byId('review');
const filter=byId('filter'), previous=byId('previous'), next=byId('next');
const counts=new Map(), checked=new Set(), pageSize=50;
let records=[], hosts=[], matches=[], first=0, busy=false;

// Only the instructions change. Keep the cookie review and its selections intact.
const sources=byId('sources');
const choices=[...sources.querySelectorAll('input')];
const copyStatus=byId('copy-status');
function showSource(choice) {
  choice.checked=true;
  copyStatus.textContent='';
  for (const item of document.querySelectorAll('[data-source]')) {
    item.hidden=item.dataset.source!==choice.value;
  }
}
function followSource() {
  const linked=choices.find(input=>'#'+input.value===location.hash);
  showSource(linked??choices.find(input=>input.defaultChecked));
  // Start with sidebar setup from Settings or New Tab. A source-specific
  // link from the native panel leads with passwords and cookies instead.
  const sidebar=byId('sidebar');
  const next=linked?document.querySelector('footer'):byId('credentials');
  if (sidebar.nextElementSibling!==next) next.before(sidebar);
}
sources.onchange=({target})=>{
  // Keep a link from the welcome window current without adding a history
  // entry for every arrow key. A plain guide still resets to Arc on reload.
  if (location.hash) history.replaceState(null,'','#'+target.value);
  showSource(target);
};
window.addEventListener('hashchange',followSource);
window.addEventListener('pageshow',followSource);
followSource();

function clear() {
  file.value='';
  sites.replaceChildren();
  counts.clear();
  checked.clear();
  records=hosts=matches=[];
  first=0;
  filter.value='';
  filter.hidden=byId('paging').hidden=true;
  byId('count').textContent=byId('range').textContent=byId('outside').textContent='';
  review.hidden=true;
  status.textContent='';
  all.checked=all.indeterminate=false;
  submit.disabled=true;
}

function selected() {
  return records.filter(item=>checked.has(item.host));
}

function update() {
  let n=0, within=0;
  for (const host of checked) n+=counts.get(host);
  for (const host of matches) if (checked.has(host)) within++;
  const outside=checked.size-within;
  byId('outside').textContent=outside ?
    outside+' selected '+(outside===1?'site':'sites')+' outside this filter' : '';
  byId('count').textContent=n+' of '+records.length+' cookies';
  submit.disabled=busy||!n;
  all.disabled=busy||!matches.length;
  all.indeterminate=within>0 && within<matches.length;
  all.checked=within>0 && within===matches.length;
  previous.disabled=busy||first===0;
  next.disabled=busy||first+pageSize>=matches.length;
}

// Keep selection independent of the DOM. A large export only creates
// controls for one page, and changing the filter never selects a site.
function renderSites() {
  const end=Math.min(first+pageSize,matches.length);
  const list=document.createDocumentFragment();
  for (const host of matches.slice(first,end)) {
    const label=document.createElement('label');
    const box=document.createElement('input');
    box.type='checkbox';
    box.value=host;
    box.checked=checked.has(host);
    const name=document.createElement('span');
    name.textContent=host;
    const total=document.createElement('small');
    total.textContent=counts.get(host);
    label.append(box,name,total);
    list.append(label);
  }
  sites.replaceChildren(matches.length?list:'No matching sites');
  sites.scrollTop=0;
  byId('paging').hidden=matches.length<=pageSize;
  byId('range').textContent=(first+1)+'–'+end+' of '+matches.length+' sites';
  byId('scope').textContent=matches.length>pageSize?'Select all '+matches.length:
    (filter.value.trim()?'Select matches':'Select all');
  update();
}

byId('copy-address').onclick=async()=>{
  const address=document.querySelector('.address code');
  if (address.closest('[hidden]')) return;
  try {
    await navigator.clipboard.writeText(address.textContent);
    if (!address.closest('[hidden]')) copyStatus.textContent='Copied.';
  } catch {
    if (address.closest('[hidden]')) return;
    window.getSelection().selectAllChildren(address);
    copyStatus.textContent='Press ⌘C to copy.';
  }
};
byId('passwords').onclick=()=>chrome.tabs.create({url:'chrome://password-manager/settings'});
byId('history').onclick=()=>chrome.tabs.create({url:'chrome://settings/importData'});
choose.onclick=()=>file.click();
cancel.onclick=clear;
filter.oninput=()=>{
  const query=filter.value.trim().toLowerCase();
  matches=query?hosts.filter(host=>host.includes(query)):hosts;
  first=0;
  renderSites();
};
previous.onclick=next.onclick=event=>{
  first+=event.currentTarget===next?pageSize:-pageSize;
  renderSites();
  // Keyboard and assistive activation have no click count. Keep the paging
  // button under the pointer when a user clicks through several pages.
  if (event.detail===0) sites.querySelector('input')?.focus();
};
all.onchange=()=>{
  for (const host of matches) all.checked?checked.add(host):checked.delete(host);
  for (const box of sites.querySelectorAll('input')) box.checked=all.checked;
  update();
};
sites.onchange=({target})=>{
  if (target.checked) checked.add(target.value);
  else checked.delete(target.value);
  update();
};

file.onchange=async()=>{
  const source=file.files[0];
  if (!source) return;
  clear();
  choose.disabled=true;
  try {
    if (source.size>maxFileBytes) throw new Error('Choose a file smaller than 8 MB.');
    const parsed=parseCookies(await source.text());
    records=parsed.records;
    if (!records.length) throw new Error('No valid cookies found. Choose a JSON or Netscape export with unexpired entries.');
    for (const record of records) counts.set(record.host,(counts.get(record.host)??0)+1);
    matches=hosts=[...counts.keys()].sort();
    filter.hidden=hosts.length<=6;
    status.textContent=parsed.skipped ? 'Skipped '+parsed.skipped+' expired or unsupported '+
      (parsed.skipped===1?'entry.':'entries.') : '';
    review.hidden=false;
    renderSites();
  } catch (error) {
    status.textContent=error instanceof DOMException ? 'Could not open the file.' : error.message;
  } finally { choose.disabled=false; }
};

submit.onclick=async()=>{
  if (busy) return;
  const selection=selected();
  busy=true;
  cancel.disabled=choose.disabled=filter.disabled=true;
  for (const box of sites.querySelectorAll('input')) box.disabled=true;
  update();
  status.textContent='Waiting for access to the selected sites…';
  try {
    const {imported,failed}=await importSites(selection,chrome);
    clear();
    status.textContent='Imported '+imported+' '+(imported===1?'cookie':'cookies')+'.'+
      (failed ? ' Could not confirm '+failed+(failed===1?' entry.':' entries.') : '');
  } catch (error) {
    status.textContent=error.message.startsWith('Access was declined')?error.message:
      'Could not finish the import. Check the selected sites and permissions.';
  } finally {
    busy=false;
    cancel.disabled=choose.disabled=filter.disabled=false;
    for (const box of sites.querySelectorAll('input')) box.disabled=false;
    if (records.length) update();
  }
};

// A tab may close while a large file is importing. Release optional access
// on navigation too. No names or cookie values are written to extension storage.
window.addEventListener('pagehide',()=>{
  if (busy) {
    const origins=[...new Set(selected().map(record=>record.origin))];
    void chrome.permissions.remove({permissions:['cookies'],origins}).catch(()=>{});
  }
  clear();
});
