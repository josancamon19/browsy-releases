(async()=>{
  const result=await chrome.runtime.sendMessage('loaded');
  if(result.live && result.badge===String(result.visits)) {
    document.documentElement.dataset.fixture=String(result.visits);
  }
})();
document.documentElement.dataset.testURL = chrome.runtime.getURL('import-test.html');
