const fixtureStateAttribute = "data-to-userscript-fixture-state";
let fixtureState = {};
try {
  fixtureState = JSON.parse(
    document.documentElement.getAttribute(fixtureStateAttribute) || "{}",
  );
} catch {}
fixtureState.events = fixtureState.events || [];
fixtureState.events.push(`content-idle:${document.readyState}`);
fixtureState.idleDone = true;
document.documentElement.setAttribute(
  fixtureStateAttribute,
  JSON.stringify(fixtureState),
);
