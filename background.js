// Listen for extension icon click
chrome.action.onClicked.addListener((tab) => {
  const params = new URLSearchParams();
  if (typeof tab?.id === 'number') {
    params.set('tabId', String(tab.id));
  }

  // Open new window with extension UI
  chrome.windows.create({
    url: `index.html${params.toString() ? `?${params.toString()}` : ''}`,
    type: 'popup',
    width: 640,
    height: 520
  });
});
