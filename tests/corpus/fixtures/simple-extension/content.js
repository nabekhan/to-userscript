(async () => {
  const { enabled = true } = await chrome.storage.local.get({ enabled: true });
  if (enabled) {
    document.documentElement.dataset.toUserscriptCorpus = "ready";
  }
})();
