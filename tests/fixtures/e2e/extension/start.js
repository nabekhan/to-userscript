const fixturePage = document.defaultView;
const fixtureStateAttribute = "data-to-userscript-fixture-state";
const readFixtureState = () => {
  try {
    return JSON.parse(
      document.documentElement.getAttribute(fixtureStateAttribute) || "{}",
    );
  } catch {
    return {};
  }
};
const writeFixtureState = (state) => {
  document.documentElement.setAttribute(
    fixtureStateAttribute,
    JSON.stringify(state),
  );
};

const fixtureState = readFixtureState();
fixtureState.events = fixtureState.events || [];
fixtureState.storageEvents = [];
fixtureState.events.push(`content-start:${document.readyState}`);
fixtureState.startCount = (fixtureState.startCount || 0) + 1;

// Deliberately exercise the isolated extension global. The page-side test
// must observe behavior through the DOM channel, not through a leaked global.
fixturePage.__fixtureIsolationSentinel = "extension-only";
fixtureState.isolatedGlobalRoundTrip =
  fixturePage.__fixtureIsolationSentinel === "extension-only";
writeFixtureState(fixtureState);

document.addEventListener("to-userscript-fixture-open-options", () => {
  chrome.runtime.openOptionsPage();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  const state = readFixtureState();
  state.storageEvents = state.storageEvents || [];
  state.storageEvents.push({ changes, areaName });
  writeFixtureState(state);
});
