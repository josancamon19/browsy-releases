chrome.runtime.onInstalled.addListener(()=>chrome.offscreen.createDocument({
  url:'document.html',
  reasons:['DOM_PARSER'],
  justification:'Provide an offscreen document for the local file picker tests.'
}));
