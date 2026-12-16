// Test Manifest V3 messaging, storage, tabs and action APIs on the fixture only.
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(message!=='loaded' || !sender.tab || new URL(sender.url).hostname!=='127.0.0.1') return;
  (async()=>{
    const tabId=sender.tab.id;
    const {visits=0}=await chrome.storage.local.get('visits');
    await chrome.storage.local.set({visits:visits+1});
    await chrome.action.setBadgeText({tabId,text:String(visits+1)});
    const badge=await chrome.action.getBadgeText({tabId});
    const tab=await chrome.tabs.get(tabId);
    reply({visits:visits+1,badge,live:tab.id===tabId});
  })().catch(()=>reply({error:true}));
  return true;
});
