const smokeRoot = document.documentElement;
const smokeRunId = "__TUS_SAFARI_RUN_ID__";
const smokeXhrUrl = "__TUS_SAFARI_XHR_URL__";
const smokeSet = (name, value) => smokeRoot.setAttribute(name, String(value));
const smokePageWindow = document.defaultView;
const smokeFrameKind =
  smokePageWindow.top === smokePageWindow ? "top" : "child";

smokeSet("data-tus-safari-run-id", smokeRunId);
smokeSet("data-tus-safari-started", "true");
smokeSet(
  "data-tus-safari-start-count",
  Number(smokeRoot.getAttribute("data-tus-safari-start-count") || "0") + 1,
);
smokeSet("data-tus-safari-ready-state", document.readyState);
smokeSet(
  "data-tus-safari-page-early-observed",
  smokeRoot.hasAttribute("data-page-early"),
);
smokeSet("data-tus-safari-frame", smokeFrameKind);
smokeSet("data-tus-safari-manifest-name", chrome.runtime.getManifest().name);

if (smokePageWindow.top === smokePageWindow) {
  smokePageWindow.addEventListener("message", (event) => {
    const message = event.data;
    if (!message || message.__tusSafariOptionsLoaded !== true) return;
    smokeSet("data-tus-safari-options-loaded", "true");
    smokeSet("data-tus-safari-options-origin", message.origin);
    smokeSet("data-tus-safari-options-manifest-name", message.manifestName);
  });

  if (new URL(location.href).searchParams.get("tusModal") === "1") {
    setTimeout(() => chrome.runtime.openOptionsPage(), 50);
  }
}

(async () => {
  const storageKey = `smoke:${smokeRunId}:${location.pathname}:${smokeFrameKind}`;
  try {
    await chrome.storage.local.remove(storageKey);
    await chrome.storage.local.set({
      [storageKey]: {
        runId: smokeRunId,
        path: location.pathname,
        frame: smokeFrameKind,
      },
    });
    const stored = await chrome.storage.local.get(storageKey);
    await chrome.storage.local.remove(storageKey);
    const deleted = await chrome.storage.local.get({
      [storageKey]: "__deleted__",
    });
    const storageOk =
      stored[storageKey]?.runId === smokeRunId &&
      deleted[storageKey] === "__deleted__";
    smokeSet("data-tus-safari-storage-ok", storageOk);
  } catch (error) {
    try {
      await chrome.storage.local.remove(storageKey);
    } catch {}
    smokeSet("data-tus-safari-storage-ok", "false");
    smokeSet(
      "data-tus-safari-storage-error",
      error instanceof Error ? error.message : String(error),
    );
  }

  try {
    const response = await fetch(smokeXhrUrl, { method: "GET" });
    const body = await response.json();
    smokeSet("data-tus-safari-xhr-status", response.status);
    smokeSet(
      "data-tus-safari-xhr-ok",
      response.status === 200 && body.ok === true && body.runId === smokeRunId,
    );
  } catch (error) {
    smokeSet("data-tus-safari-xhr-ok", "false");
    smokeSet(
      "data-tus-safari-xhr-error",
      error instanceof Error ? error.message : String(error),
    );
  }

  smokeSet("data-tus-safari-done", "true");
})().catch((error) => {
  smokeSet(
    "data-tus-safari-error",
    error instanceof Error ? error.message : String(error),
  );
});
