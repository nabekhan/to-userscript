const vm = require("node:vm");
const {
  buildUserScript,
  structureContentScriptRegistrations,
} = require("../../src/outputBuilder");
const {
  generateCombinedExecutionLogic,
  generateStartupGuard,
} = require("../../src/scriptAssembler");
const { convertMatchPatternToRegExpString } = require("../../src/utils");

function registration(index, overrides = {}) {
  return {
    index,
    matches: ["https://example.com/*"],
    excludeMatches: [],
    includeGlobs: [],
    excludeGlobs: [],
    allFrames: false,
    runAt: "document-start",
    scripts: [],
    styles: [],
    ...overrides,
  };
}

function createDocument(initialReadyState = "complete", onStyle = () => {}) {
  const listeners = new Map();
  const styles = [];
  let dispatchCount = 0;

  const appendStyle = (node) => {
    styles.push(node.textContent);
    onStyle(node.textContent);
  };
  const document = {
    readyState: initialReadyState,
    head: { appendChild: appendStyle },
    documentElement: { appendChild: appendStyle },
    createElement(tagName) {
      return { tagName, textContent: "" };
    },
    addEventListener(type, listener, options = {}) {
      const entries = listeners.get(type) || [];
      entries.push({ listener, once: options.once === true });
      listeners.set(type, entries);
    },
    dispatchEvent() {
      dispatchCount += 1;
      return true;
    },
    fireDOMContentLoaded() {
      document.readyState = "interactive";
      const entries = [...(listeners.get("DOMContentLoaded") || [])];
      listeners.set(
        "DOMContentLoaded",
        entries.filter((entry) => !entry.once),
      );
      for (const entry of entries) {
        entry.listener({ type: "DOMContentLoaded", isTrusted: true });
      }
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    },
    get dispatchCount() {
      return dispatchCount;
    },
    styles,
  };

  return document;
}

function loadExecutionRuntime(registrations, options = {}) {
  const errors = [];
  const pageWindow = {
    events: [],
    marker: "marker",
    requestIdleCallback(callback) {
      pageWindow.events.push("idle-wait");
      queueMicrotask(() => callback({ didTimeout: false }));
    },
  };
  pageWindow.top = options.isTopFrame === false ? {} : pageWindow;
  const document = createDocument(options.readyState, (css) =>
    pageWindow.events.push(`css:${css}`),
  );
  const context = vm.createContext({
    console,
    convertMatchPatternToRegExpString,
    document,
    window: pageWindow,
    setTimeout,
    clearTimeout,
    _log: () => {},
    _warn: () => {},
    ...(options.addStyle ? { _addStyle: options.addStyle } : {}),
    _error: (...args) => errors.push(args),
  });
  const generated = generateCombinedExecutionLogic(registrations, "Fixture");

  vm.runInContext(
    `${generated}\nglobalThis.__contentScriptApi = { selectContentScriptRegistrations, executeAllScripts };`,
    context,
  );

  const polyfillContext = {
    chrome: {},
    browser: {},
    global: pageWindow,
    window: pageWindow,
    self: pageWindow,
  };

  return {
    api: context.__contentScriptApi,
    document,
    errors,
    generated,
    pageWindow,
    polyfillContext,
  };
}

describe("content-script registration assembly", () => {
  it("preserves registrations and file order without cross-registration deduplication", () => {
    const result = structureContentScriptRegistrations(
      {
        content_scripts: [
          {
            matches: ["https://one.example/*"],
            js: ["shared.js", "one.js"],
            css: ["shared.css", "one.css"],
            run_at: "document_start",
          },
          {
            matches: ["https://two.example/*"],
            exclude_matches: ["https://two.example/private/*"],
            include_globs: ["*allowed*"],
            exclude_globs: ["*blocked*"],
            all_frames: true,
            js: ["shared.js", "two.js"],
            css: ["shared.css", "two.css"],
            run_at: "document_idle",
          },
        ],
      },
      {
        "shared.js": "shared();",
        "one.js": "one();",
        "two.js": "two();",
      },
      {
        "shared.css": ".shared {}",
        "one.css": ".one {}",
        "two.css": ".two {}",
      },
    );

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      index: 0,
      matches: ["https://one.example/*"],
      runAt: "document-start",
      allFrames: false,
      styles: ["shared.css", "one.css"],
    });
    expect(result[0].scripts.map((script) => script.path)).toEqual([
      "shared.js",
      "one.js",
    ]);
    expect(result[1]).toMatchObject({
      index: 1,
      matches: ["https://two.example/*"],
      excludeMatches: ["https://two.example/private/*"],
      includeGlobs: ["*allowed*"],
      excludeGlobs: ["*blocked*"],
      runAt: "document-idle",
      allFrames: true,
      styles: ["shared.css", "two.css"],
    });
    expect(result[1].scripts.map((script) => script.path)).toEqual([
      "shared.js",
      "two.js",
    ]);
  });
});

describe("generated content-script selection", () => {
  it("executes only the matching registration's JS and CSS", async () => {
    const runtime = loadExecutionRuntime([
      registration(0, {
        matches: ["https://one.example/*"],
        scripts: [{ path: "one.js", content: 'window.events.push("one");' }],
        styles: ["one.css"],
      }),
      registration(1, {
        matches: ["https://two.example/*"],
        scripts: [{ path: "two.js", content: 'window.events.push("two");' }],
        styles: ["two.css"],
      }),
    ]);
    const selected = runtime.api.selectContentScriptRegistrations(
      "https://one.example/page",
      true,
    );

    expect(Array.from(selected, (entry) => entry.index)).toEqual([0]);
    await runtime.api.executeAllScripts(
      runtime.polyfillContext,
      { "one.css": ".one {}", "two.css": ".two {}" },
      selected,
    );

    expect(runtime.pageWindow.events).toEqual(["css:.one {}", "one"]);
    expect(runtime.document.styles).toEqual([".one {}"]);
  });

  it("uses the manager style API before the page-style fallback", async () => {
    const addStyle = vi.fn(async () => undefined);
    const runtime = loadExecutionRuntime(
      [registration(0, { styles: ["one.css"] })],
      { addStyle },
    );
    const selected = runtime.api.selectContentScriptRegistrations(
      "https://example.com/page",
      true,
    );

    await runtime.api.executeAllScripts(
      runtime.polyfillContext,
      { "one.css": ".one {}" },
      selected,
    );

    expect(addStyle).toHaveBeenCalledWith(".one {}");
    expect(runtime.document.styles).toEqual([]);
  });

  it("uses the child document for CSS when the manager styles the top frame", async () => {
    const addStyle = vi.fn(async () => undefined);
    const runtime = loadExecutionRuntime(
      [registration(0, { allFrames: true, styles: ["child.css"] })],
      { addStyle, isTopFrame: false },
    );
    const selected = runtime.api.selectContentScriptRegistrations(
      "https://example.com/child",
      false,
    );

    await runtime.api.executeAllScripts(
      runtime.polyfillContext,
      { "child.css": ".child {}" },
      selected,
    );

    expect(addStyle).not.toHaveBeenCalled();
    expect(runtime.document.styles).toEqual([".child {}"]);
  });

  it("resolves bare globals through the isolated extension proxy", async () => {
    const runtime = loadExecutionRuntime([
      registration(0, {
        scripts: [
          {
            path: "fetch.js",
            content:
              'fetch("https://api.example/data"); window.events.push(this === globalThis ? "fetched" : "wrong-this");',
          },
        ],
      }),
    ]);
    const privilegedFetch = vi.fn();
    const extensionGlobal = {
      fetch: privilegedFetch,
      window: runtime.pageWindow,
    };
    extensionGlobal.globalThis = extensionGlobal;
    runtime.polyfillContext.globalThis = extensionGlobal;
    const selected = runtime.api.selectContentScriptRegistrations(
      "https://example.com/page",
      true,
    );

    await runtime.api.executeAllScripts(runtime.polyfillContext, {}, selected);

    expect(privilegedFetch).toHaveBeenCalledWith("https://api.example/data");
    expect(runtime.pageWindow.events).toEqual(["fetched"]);
  });

  it("continues with the next declared file after one file throws", async () => {
    const runtime = loadExecutionRuntime([
      registration(0, {
        scripts: [
          {
            path: "throws.js",
            content:
              'window.events.push("before-throw"); throw new Error("fixture failure");',
          },
          {
            path: "continues.js",
            content: 'window.events.push("continued");',
          },
        ],
      }),
    ]);
    const selected = runtime.api.selectContentScriptRegistrations(
      "https://example.com/page",
      true,
    );

    await runtime.api.executeAllScripts(runtime.polyfillContext, {}, selected);

    expect(runtime.pageWindow.events).toEqual(["before-throw", "continued"]);
    expect(runtime.errors.flat().join(" ")).toContain(
      "Error executing content-script file: throws.js",
    );
  });

  it("honors exclusions, URL globs, and all_frames", () => {
    const runtime = loadExecutionRuntime([
      registration(0, {
        matches: ["https://*.example.com/*"],
        excludeMatches: ["https://private.example.com/*"],
        includeGlobs: ["https://*.example.com/allowed/?"],
        excludeGlobs: ["*blocked*"],
      }),
      registration(1, {
        matches: ["https://frames.example.com/*"],
        allFrames: true,
      }),
    ]);
    const selectedIndexes = (url, isTopFrame) =>
      Array.from(
        runtime.api.selectContentScriptRegistrations(url, isTopFrame),
        (entry) => entry.index,
      );

    expect(selectedIndexes("https://app.example.com/allowed/x", true)).toEqual([
      0,
    ]);
    expect(selectedIndexes("https://app.example.com/allowed/xy", true)).toEqual(
      [],
    );
    expect(
      selectedIndexes("https://private.example.com/allowed/x", true),
    ).toEqual([]);
    expect(
      selectedIndexes("https://app.example.com/allowed/x?blocked=1", true),
    ).toEqual([]);
    expect(selectedIndexes("https://app.example.com/allowed/x", false)).toEqual(
      [],
    );
    expect(selectedIndexes("https://frames.example.com/frame", false)).toEqual([
      1,
    ]);
  });

  it("fails closed and reports malformed match patterns and globs", () => {
    const runtime = loadExecutionRuntime([
      registration(0, { matches: ["https://*bad.example/*"] }),
      registration(1, { includeGlobs: [42] }),
      registration(2, { excludeGlobs: ["bad\u0000glob"] }),
    ]);

    const selected = runtime.api.selectContentScriptRegistrations(
      "https://example.com/page",
      true,
    );

    expect(selected).toHaveLength(0);
    const diagnostics = runtime.errors.flat().map(String).join("\n");
    expect(diagnostics).toContain("content_scripts[0]");
    expect(diagnostics).toContain("matches");
    expect(diagnostics).toContain("content_scripts[1]");
    expect(diagnostics).toContain("include_globs");
    expect(diagnostics).toContain("content_scripts[2]");
    expect(diagnostics).toContain("exclude_globs");
  });
});

describe("generated content-script timing", () => {
  it("keeps file/phase order and waits for natural DOMContentLoaded", async () => {
    const runtime = loadExecutionRuntime(
      [
        registration(0, {
          runAt: "document-start",
          styles: ["first.css", "second.css"],
          scripts: [
            { path: "start-one.js", content: 'window.events.push("start-1");' },
            { path: "start-two.js", content: 'window.events.push("start-2");' },
          ],
        }),
        registration(1, {
          runAt: "document-end",
          scripts: [{ path: "end.js", content: 'window.events.push("end");' }],
        }),
        registration(2, {
          runAt: "document-idle",
          scripts: [
            { path: "idle.js", content: 'window.events.push("idle");' },
          ],
        }),
      ],
      { readyState: "loading" },
    );
    const selected = runtime.api.selectContentScriptRegistrations(
      "https://example.com/page",
      true,
    );
    const execution = runtime.api.executeAllScripts(
      runtime.polyfillContext,
      { "first.css": ".first {}", "second.css": ".second {}" },
      selected,
    );

    await new Promise((resolve) => setImmediate(resolve));
    expect(runtime.pageWindow.events).toEqual([
      "css:.first {}",
      "css:.second {}",
      "start-1",
      "start-2",
    ]);
    expect(runtime.document.listenerCount("DOMContentLoaded")).toBe(1);
    expect(runtime.document.dispatchCount).toBe(0);

    runtime.document.fireDOMContentLoaded();
    await execution;

    expect(runtime.pageWindow.events).toEqual([
      "css:.first {}",
      "css:.second {}",
      "start-1",
      "start-2",
      "end",
      "idle-wait",
      "idle",
    ]);
    expect(runtime.document.dispatchCount).toBe(0);
    expect(runtime.generated).not.toContain("dispatchEvent");
  });
});

describe("generated source escaping", () => {
  it("keeps dollar and template syntax literal through final assembly", async () => {
    const source = [
      'window.generatedValues = ["$&", "$1", "$$", `${window.marker}`, "{{SCRIPT_NAME}}", `first',
      "// --- literal text",
      "last`];",
    ].join("\n");
    const output = await buildUserScript({
      metadataBlock: "",
      jsContents: { "content.js": source },
      cssContents: {},
      parsedManifest: {
        manifest_version: 3,
        name: "Escaping fixture",
        version: "1.0.0",
        _id: "escaping-fixture",
        permissions: [],
        content_scripts: [
          {
            matches: ["https://example.com/*"],
            js: ["content.js"],
          },
        ],
      },
      backgroundJsContents: {},
      extensionRoot: null,
      locale: { __data: {}, __locale: "en" },
      target: "userscript",
    });

    expect(output).toContain('"$&", "$1", "$$"');
    expect(output).toContain("`${window.marker}`");
    expect(output).toContain('"{{SCRIPT_NAME}}"');
    expect(output).toContain("`first\n// --- literal text\nlast`");
    expect(output).not.toContain("// #region literal text");
    expect(() => new Function(output)).not.toThrow();
  });
});

describe("generated startup guard", () => {
  it("deduplicates active runs and permits retry after failure", () => {
    const document = {};
    const watchdogs = [];
    const context = vm.createContext({
      clearTimeout: vi.fn(),
      document,
      executions: [],
      setTimeout(callback) {
        watchdogs.push(callback);
        return watchdogs.length;
      },
    });
    const guard = generateStartupGuard("a-b-deadbeef");
    const run = (label) =>
      vm.runInContext(
        `(function () { ${guard}; executions.push(${JSON.stringify(label)}); })();`,
        context,
      );
    const marker = "__toUserscriptStarted_a-b-deadbeef";

    run("first");
    run("duplicate");
    expect(context.executions).toEqual(["first"]);
    expect(document[marker]).toMatchObject({ attempt: 1, state: "starting" });
    expect(Object.keys(document)).not.toContain(marker);

    watchdogs[0]();
    expect(document[marker].state).toBe("failed");
    run("retry");
    expect(context.executions).toEqual(["first", "retry"]);
    expect(document[marker]).toMatchObject({ attempt: 2, state: "starting" });

    document[marker].state = "complete";
    run("after-complete");
    expect(context.executions).toEqual(["first", "retry"]);
  });
});
