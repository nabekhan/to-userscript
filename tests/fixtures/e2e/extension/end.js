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
fixtureState.events.push(`content-end:${document.readyState}`);
writeFixtureState(fixtureState);

(async () => {
  const before = await chrome.storage.local.get({
    counter: 10,
    missing: "fallback",
  });
  await chrome.storage.local.set({
    counter: before.counter + 1,
    persisted: "yes",
  });
  const after = await chrome.storage.local.get([
    "counter",
    "missing",
    "persisted",
  ]);

  const state = readFixtureState();
  state.storageDone = {
    before,
    after,
    events: state.storageEvents || [],
  };
  writeFixtureState(state);
})();
