const vm = require("node:vm");
const {
  transformClassicScript,
} = require("../../src/classicScriptTransformer");
const {
  generateBackgroundExecutionLogic,
  generateCombinedExecutionLogic,
} = require("../../src/scriptAssembler");
const { convertMatchPatternToRegExpString } = require("../../src/utils");

function contentRegistration(scripts) {
  return {
    index: 0,
    matches: ["https://example.com/*"],
    excludeMatches: [],
    includeGlobs: [],
    excludeGlobs: [],
    allFrames: false,
    runAt: "document-start",
    scripts,
    styles: [],
  };
}

async function runContentScripts(scripts) {
  const errors = [];
  const pageWindow = { events: [] };
  pageWindow.top = pageWindow;
  const document = { readyState: "complete" };
  const context = vm.createContext({
    console,
    convertMatchPatternToRegExpString,
    document,
    window: pageWindow,
    _error: (...arguments_) => errors.push(arguments_),
    _log: () => {},
  });
  const generated = generateCombinedExecutionLogic(
    [contentRegistration(scripts)],
    "Classic script fixture",
  );
  vm.runInContext(
    `${generated}\nglobalThis.__executeAllScripts = executeAllScripts;`,
    context,
  );

  const extensionGlobal = {
    browser: {},
    chrome: {},
    global: pageWindow,
    window: pageWindow,
    self: pageWindow,
  };
  extensionGlobal.globalThis = extensionGlobal;
  await context.__executeAllScripts(extensionGlobal, {}, [
    context.CONTENT_SCRIPT_REGISTRATIONS?.[0] ||
      vm.runInContext("CONTENT_SCRIPT_REGISTRATIONS[0]", context),
  ]);
  return { errors, generated, pageWindow };
}

describe("classic-script declaration lowering", () => {
  it("rewrites only Program-level lexical declarations", () => {
    const transformed = transformClassicScript(
      [
        'const text = "let untouched = class Untouched {}";',
        "let { answer, nested: [first] } = source;",
        "class ExtensionOptions { static label = 'options'; }",
        "window.before = availableBeforeDeclaration();",
        "function availableBeforeDeclaration() { return answer; }",
        "async function asyncDeclaration() { return answer; }",
        "function* generatorDeclaration() { yield answer; }",
        "async function* asyncGeneratorDeclaration() { yield answer; }",
        "if (true) { const nested = 1; class Nested {} }",
        "for (let index = 0; index < 1; index += 1) {}",
      ].join("\n"),
      "fixture.js",
    );

    expect(transformed).toContain(
      'var text = "let untouched = class Untouched {}";',
    );
    expect(transformed).toContain("var { answer, nested: [first] } = source;");
    expect(transformed).toContain(
      "var ExtensionOptions = class ExtensionOptions",
    );
    expect(transformed).toContain(
      "var availableBeforeDeclaration = function availableBeforeDeclaration()",
    );
    expect(transformed).toContain(
      "var asyncDeclaration = async function asyncDeclaration()",
    );
    expect(transformed).toContain(
      "var generatorDeclaration = function* generatorDeclaration()",
    );
    expect(transformed).toContain(
      "var asyncGeneratorDeclaration = async function* asyncGeneratorDeclaration()",
    );
    expect(transformed.indexOf("var availableBeforeDeclaration")).toBeLessThan(
      transformed.indexOf("window.before"),
    );
    expect(transformed).toContain("const nested = 1");
    expect(transformed).toContain("class Nested {}");
    expect(transformed).toContain("for (let index = 0;");
    expect(() => new Function(transformed)).not.toThrow();
  });

  it("parses strict directives before lowering and rejects invalid classic scripts", () => {
    expect(() =>
      transformClassicScript(
        '"use strict"; function duplicate(parameter, parameter) {}',
        "strict.js",
      ),
    ).toThrow(/Cannot convert strict\.js:1:\d+:/);
    expect(() =>
      transformClassicScript("let duplicate; const duplicate = 1;", "bad.js"),
    ).toThrow(/Cannot convert bad\.js:1:\d+:/);
    expect(() =>
      transformClassicScript("export const value = 1;", "module.js"),
    ).toThrow(/Cannot convert module\.js:1:1:/);
  });

  it("preserves hashbang text as an embeddable comment", () => {
    expect(
      transformClassicScript("#!/usr/bin/env node\nconst value = 1;"),
    ).toBe("///usr/bin/env node\nvar value = 1;");
  });

  it("does not mistake a use-strict expression for a directive to delete", async () => {
    const result = await runContentScripts([
      {
        path: "strict-expression.js",
        content: `
          window.events.push("use strict".toUpperCase());
          const remainsVisible = "after-expression";
        `,
      },
      {
        path: "strict-expression-consumer.js",
        content: `window.events.push(remainsVisible);`,
      },
    ]);

    expect(result.pageWindow.events).toEqual([
      "USE STRICT",
      "after-expression",
    ]);
    expect(result.errors).toHaveLength(0);
  });

  it("shares class, const, let, destructuring, and functions across content files", async () => {
    const result = await runContentScripts([
      {
        path: "definitions.js",
        content: `
          window.events.push(typeof declaredLater);
          window.events.push(duplicateDeclaration());
          const answer = 42;
          let { label, nested: [first] } = {
            label: "visible",
            nested: ["destructured"],
          };
          class ExtensionOptions {
            read() { return [answer, label, first]; }
          }
          window.events.push(declaredLater());
          function declaredLater() { return "function-hoisted"; }
          function duplicateDeclaration() { return "first"; }
          function duplicateDeclaration() { return "last"; }
          async function asyncDeclaredLater() { return "async"; }
          function* generatorDeclaredLater() { yield "generator"; }
          async function* asyncGeneratorDeclaredLater() { yield "async-generator"; }
          throw new Error("keep running");
        `,
      },
      {
        path: "consumer.js",
        content: `
          window.events.push(new ExtensionOptions().read());
          window.events.push(declaredLater());
          window.events.push(typeof asyncDeclaredLater);
          window.events.push(generatorDeclaredLater().next().value);
          window.events.push(typeof asyncGeneratorDeclaredLater);
        `,
      },
    ]);

    expect(result.pageWindow.events).toEqual([
      "function",
      "last",
      "function-hoisted",
      [42, "visible", "destructured"],
      "function-hoisted",
      "function",
      "generator",
      "function",
    ]);
    expect(result.errors.flat().join(" ")).toContain(
      "Error executing content-script file: definitions.js",
    );
  });

  it("makes the documented TDZ/const/redeclaration approximation explicit", async () => {
    const result = await runContentScripts([
      {
        path: "first.js",
        content: `
          window.events.push(typeof loweredBeforeDeclaration);
          const loweredBeforeDeclaration = 1;
        `,
      },
      {
        path: "second.js",
        content: `
          loweredBeforeDeclaration = 2;
          const loweredBeforeDeclaration = 3;
          window.events.push(loweredBeforeDeclaration);
        `,
      },
    ]);

    expect(result.pageWindow.events).toEqual(["undefined", 3]);
    expect(result.errors).toHaveLength(0);
  });

  it("does not create syntax collisions with converter-owned function locals", async () => {
    const result = await runContentScripts([
      {
        path: "collisions.js",
        content: `
          const executionGlobal = "extension execution global";
          const scriptPaths = "extension script paths";
          let stylePaths = "extension style paths";
          var _log = "extension log";
          var _error = "extension error";
          var __toUserscriptContentLog_0 = "candidate collision";
          window.events.push([
            executionGlobal,
            scriptPaths,
            stylePaths,
            _log,
            _error,
            __toUserscriptContentLog_0,
          ]);
          throw new Error("diagnostic helper remains reachable");
        `,
      },
      {
        path: "after-collision.js",
        content: `window.events.push("continued after collision");`,
      },
    ]);

    expect(result.pageWindow.events).toEqual([
      [
        "extension execution global",
        "extension script paths",
        "extension style paths",
        "extension log",
        "extension error",
        "candidate collision",
      ],
      "continued after collision",
    ]);
    expect(result.errors.flat().join(" ")).toContain(
      "Error executing content-script file: collisions.js",
    );
  });

  it("avoids escaped Identifier aliases of content diagnostic helpers", async () => {
    const result = await runContentScripts([
      {
        path: "escaped-helper-collisions.js",
        content: String.raw`
          var __toUserscriptContentLog_\u0030 = () =>
            window.events.push("hijacked log helper");
          function __toUserscriptContentError_\u0030() {
            window.events.push("hijacked error helper");
          }
          throw new Error("escaped helper collision");
        `,
      },
      {
        path: "after-escaped-helper-collision.js",
        content: `window.events.push("continued after escaped collision");`,
      },
    ]);

    expect(result.generated).toContain("__toUserscriptContentLog_1");
    expect(result.generated).toContain("__toUserscriptContentError_1");
    expect(result.pageWindow.events).toEqual([
      "continued after escaped collision",
    ]);
    expect(result.errors.flat().join(" ")).toContain(
      "Error executing content-script file: escaped-helper-collisions.js",
    );
  });
});

describe("background classic-script assembly", () => {
  it("shares lowered declarations and still continues after a file throws", async () => {
    const backgroundGlobal = { events: [] };
    backgroundGlobal.globalThis = backgroundGlobal;
    const errors = [];
    const generated = generateBackgroundExecutionLogic(
      {
        "definitions.js": `
          const { value } = { value: 7 };
          class BackgroundState { read() { return value; } }
          var backgroundPolyfill = "extension binding";
          var _log = "extension log";
          var _error = "extension error";
          var __toUserscriptBackgroundLog_0 = "candidate collision";
          throw new Error("background failure");
        `,
        "consumer.js": `
          events.push([
            new BackgroundState().read(),
            backgroundPolyfill,
            _log,
            _error,
            __toUserscriptBackgroundLog_0,
          ]);
        `,
      },
      "Background fixture",
    );
    const context = vm.createContext({
      buildPolyfill: () => ({ globalThis: backgroundGlobal }),
      console,
      _error: (...arguments_) => errors.push(arguments_),
      _log: () => {},
    });
    vm.runInContext(
      `${generated}\nglobalThis.__startBackground = START_BACKGROUND_SCRIPT;`,
      context,
    );

    await context.__startBackground();

    expect(backgroundGlobal.events).toEqual([
      [
        7,
        "extension binding",
        "extension log",
        "extension error",
        "candidate collision",
      ],
    ]);
    expect(errors.flat().join(" ")).toContain(
      "Error executing background file: definitions.js",
    );
  });

  it("avoids escaped Identifier aliases of background diagnostic helpers", async () => {
    const backgroundGlobal = { events: [] };
    backgroundGlobal.globalThis = backgroundGlobal;
    const errors = [];
    const generated = generateBackgroundExecutionLogic(
      {
        "escaped-helper-collisions.js": String.raw`
          var __toUserscriptBackgroundLog_\u0030 = () =>
            events.push("hijacked log helper");
          function __toUserscriptBackgroundError_\u0030() {
            events.push("hijacked error helper");
          }
          throw new Error("escaped helper collision");
        `,
        "after-escaped-helper-collision.js": `events.push("continued after escaped collision");`,
      },
      "Background fixture",
    );
    const context = vm.createContext({
      buildPolyfill: () => ({ globalThis: backgroundGlobal }),
      console,
      _error: (...arguments_) => errors.push(arguments_),
      _log: () => {},
    });
    vm.runInContext(
      `${generated}\nglobalThis.__startBackground = START_BACKGROUND_SCRIPT;`,
      context,
    );

    await context.__startBackground();

    expect(generated).toContain("__toUserscriptBackgroundLog_1");
    expect(generated).toContain("__toUserscriptBackgroundError_1");
    expect(backgroundGlobal.events).toEqual([
      "continued after escaped collision",
    ]);
    expect(errors.flat().join(" ")).toContain(
      "Error executing background file: escaped-helper-collisions.js",
    );
  });
});
