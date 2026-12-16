import list from './trackers.json' with {type:'json'};

const byId=id=>document.getElementById(id);
byId('version').textContent=chrome.runtime.getManifest().version;
const trackers=byId('trackers');
const rules=chrome.declarativeNetRequest;
// The local unpacked extension is reloaded at startup. Static ruleset toggles
// reset on an extension update, but dynamic rules persist. Pausing adds a
// higher-priority allow rule only for each matching condition in our own list.
// No host permission or startup worker is needed.
const paused=list.map(rule=>({
  id:1000+rule.id, priority:rule.priority+1, action:{type:'allow'}, condition:rule.condition
}));
const pauseIDs=async()=> (await rules.getDynamicRules()).filter(r=>r.id>=1000 && r.id<2000).map(r=>r.id);
for (const [button,url] of Object.entries({
  passwords:'chrome://password-manager/settings', notifications:'chrome://settings/content/notifications',
  camera:'chrome://settings/content/camera', microphone:'chrome://settings/content/microphone',
  extensions:'chrome://extensions/',
  advanced:'chrome://settings/'
})) {
  byId(button).onclick=()=>chrome.tabs.create({url});
}

async function refresh() {
  try {
    trackers.checked=(await pauseIDs()).length===0;
    trackers.disabled=false;
  } catch {
    byId('error').textContent='Could not read tracker protection. Reopen Settings to try again.';
  }
}
trackers.onchange=async()=>{
  const wasFocused=document.activeElement===trackers;
  const addRules=trackers.checked ? [] : paused;
  trackers.disabled=true;
  byId('error').textContent='';
  try {
    await rules.updateDynamicRules({removeRuleIds:await pauseIDs(),addRules});
  } catch {
    byId('error').textContent='Could not change tracker protection.';
  } finally {
    await refresh();
    // Disabling the switch clears focus. Respect a move to another control or tab.
    if (wasFocused && document.hasFocus() && document.activeElement===document.body) {
      trackers.focus({preventScroll:true});
    }
  }
};
const shortcuts=byId('shortcuts');
const showSection=()=>{ shortcuts.open=location.hash==='#shortcuts'; };
window.addEventListener('hashchange',showSection);
shortcuts.addEventListener('toggle',()=>{
  // Closing Help by hand must let the next Help command navigate here again.
  if (!shortcuts.open && location.hash==='#shortcuts') history.replaceState(null,'',location.pathname);
});
showSection();
window.addEventListener('focus',()=>{
  if (!trackers.disabled) refresh();
});
refresh();
