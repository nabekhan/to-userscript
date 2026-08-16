const CAPABILITY_STATUSES = Object.freeze([
  "supported",
  "polyfilled",
  "partial",
  "unsupported",
]);

function capability(status, description, requirements = []) {
  return { status, description, requirements };
}

const COMMON_CAPABILITIES = {
  action: capability(
    "unsupported",
    "The generated userscript does not implement the action, browserAction, or pageAction API.",
  ),
  actionUi: capability(
    "partial",
    "Popup and options content can be exposed in-page, but there is no real browser toolbar action.",
  ),
  alarms: capability(
    "unsupported",
    "A page-scoped userscript cannot provide browser-managed extension alarms; generated calls fail explicitly.",
  ),
  background: capability(
    "partial",
    "Background code can run only while a matching page is alive; it is not an extension background context.",
  ),
  "background.persistent": capability(
    "unsupported",
    "A persistent extension background page cannot be reproduced by a page-scoped userscript.",
  ),
  "background.serviceWorker": capability(
    "unsupported",
    "An extension service worker cannot be registered or kept alive by a userscript.",
  ),
  bookmarks: capability(
    "unsupported",
    "Userscripts cannot access the browser bookmark database.",
  ),
  commands: capability(
    "unsupported",
    "Extension-global keyboard commands cannot be registered by the generated userscript.",
  ),
  contentScripts: capability(
    "supported",
    "Userscript-manager matching and injection provide the converted content-script entry point.",
    ["@match or @include"],
  ),
  "contentScripts.documentStart": capability(
    "partial",
    "A document-start declaration is preserved, but userscript-manager scheduling may run after the page's earliest scripts.",
    ["Verify startup ordering in the target userscript manager"],
  ),
  "contentScripts.css": capability(
    "partial",
    "Top-frame manifest CSS uses Quoid GM.addStyle and can survive strict style-src policies; child-frame CSS uses a page style element because Quoid applies GM.addStyle outside the child document, so strict child-frame CSP can still block it.",
    ["Verify CSS injection in matching child frames with restrictive CSP"],
  ),
  "contentScripts.fallbackOrigins": capability(
    "unsupported",
    "Opaque about:, data:, blob:, and filesystem: documents are matched only by their current URL; parent/creator-origin fallback matching is not implemented.",
  ),
  "contentScripts.mainWorld": capability(
    "unsupported",
    "Quoid scripts with GM grants run in the content world, so a manifest request for world MAIN cannot be preserved.",
  ),
  "contentScripts.userCssOrigin": capability(
    "unsupported",
    "The converter inserts an author-origin style element and cannot reproduce css_origin user semantics.",
  ),
  contextMenus: capability(
    "partial",
    "Extension context menus are reduced to a userscript menu command or an in-page control.",
  ),
  cookies: capability(
    "unsupported",
    "This target has no cookie API with the required extension semantics.",
  ),
  "cookies.events": capability(
    "unsupported",
    "This target cannot observe browser-managed cookie changes.",
  ),
  "cookies.partitioning": capability(
    "unsupported",
    "The converter does not implement WebExtension cookie partition-key discovery.",
  ),
  "cookies.stores": capability(
    "unsupported",
    "The converter cannot enumerate browser cookie stores.",
  ),
  declarativeNetRequest: capability(
    "unsupported",
    "Userscripts cannot install declarative browser network rules.",
  ),
  devtools: capability(
    "unsupported",
    "A userscript cannot add a browser DevTools page or panel.",
  ),
  downloads: capability(
    "unsupported",
    "This target cannot provide the WebExtension downloads namespace.",
  ),
  "downloads.download": capability(
    "unsupported",
    "This target cannot provide a Downloads API save operation.",
  ),
  "downloads.events": capability(
    "unsupported",
    "Userscripts cannot observe the browser download manager lifecycle.",
  ),
  extension: capability(
    "unsupported",
    "The legacy extension namespace is not generally implemented.",
  ),
  externalMessaging: capability(
    "unsupported",
    "External extension messaging has no userscript equivalent.",
  ),
  history: capability(
    "unsupported",
    "Userscripts cannot query or mutate the browser's global history database.",
  ),
  hostAccess: capability(
    "partial",
    "Page matching and privileged requests cover common cases, but extension host permissions are broader.",
    [
      "Matching metadata plus Quoid destination-website access for privileged requests",
    ],
  ),
  i18n: capability(
    "polyfilled",
    "Bundled locale messages provide the commonly used i18n lookup methods.",
  ),
  "i18n.other": capability(
    "unsupported",
    "Only i18n.getMessage and i18n.getUILanguage are implemented.",
  ),
  identity: capability(
    "unsupported",
    "Browser-managed extension identity and OAuth redirect flows cannot be reproduced reliably.",
  ),
  management: capability(
    "unsupported",
    "Userscripts cannot inspect or manage installed browser extensions.",
  ),
  "metadata.matches.allUrls": capability(
    "partial",
    "Quoid documents HTTP and HTTPS @match injection only, so converting <all_urls> to *://*/* narrows the extension's original scheme coverage.",
    ["Review every <all_urls> registration for required non-HTTP(S) pages"],
  ),
  "metadata.matches.nonHttp": capability(
    "unsupported",
    "Quoid does not document userscript @match injection for explicit non-HTTP(S) schemes, so those extension registrations cannot be preserved.",
    ["Remove the non-HTTP(S) dependency or use a native Safari extension"],
  ),
  "metadata.matches.fallback": capability(
    "partial",
    "An extension without content-script matches must use a top-frame *://*/* userscript bootstrap for pseudo-background and UI code, so it runs once on every HTTP(S) page rather than in a browser-owned extension context.",
    ["Review page-lifetime and all-site execution of background or UI code"],
  ),
  "metadata.version": capability(
    "partial",
    "Quoid update comparison requires @version components to be dotted nonnegative integers; other manifest version formats can install but do not provide reliable update ordering.",
    ["Rewrite the generated @version as dot-separated nonnegative integers"],
  ),
  nativeMessaging: capability(
    "unsupported",
    "Userscripts cannot connect to native messaging hosts.",
  ),
  notifications: capability(
    "partial",
    "Web Notifications can show a notification, but IDs, lifecycle, and manager behavior differ.",
  ),
  "notifications.events": capability(
    "unsupported",
    "Web Notification lifecycle events are not mapped to the WebExtension notifications event API.",
  ),
  "notifications.other": capability(
    "unsupported",
    "The requested notifications method is not implemented by the Web Notification adapter.",
  ),
  omnibox: capability(
    "unsupported",
    "Userscripts cannot register browser omnibox providers.",
  ),
  optionsUi: capability(
    "partial",
    "Options content can be rendered in-page, not as a browser-managed extension options page.",
  ),
  permissions: capability(
    "unsupported",
    "Extension permission request and inspection cannot be emulated honestly; generated calls fail explicitly.",
  ),
  runtime: capability(
    "partial",
    "Only selected runtime methods are available in the generated page-lifetime runtime.",
  ),
  "runtime.getManifest": capability(
    "polyfilled",
    "The preserved manifest is returned as a defensive copy.",
  ),
  "runtime.getURL": capability(
    "partial",
    "Bundled assets are resolved to data/blob URLs, not stable extension-origin URLs, and remain subject to page Content Security Policy.",
  ),
  "runtime.identity": capability(
    "partial",
    "A deterministic synthetic conversion ID is stable across generated contexts, but it is not the browser-assigned extension ID.",
  ),
  "runtime.info": capability(
    "partial",
    "Platform and browser information is inferred from the page navigator and can be incomplete.",
  ),
  "runtime.other": capability(
    "unsupported",
    "The requested runtime member is outside the implemented manifest, URL, local messaging, options, and information adapters.",
  ),
  "runtime.lifecycle": capability(
    "unsupported",
    "Extension install, startup, suspend, and update lifecycle cannot be reproduced; generated access fails explicitly.",
  ),
  "runtime.messaging": capability(
    "partial",
    "A local bus supports content/options-to-pseudo-background messages on the current page; browser-wide and background-initiated routing are unavailable.",
  ),
  scripting: capability(
    "unsupported",
    "A userscript cannot inject arbitrary code into browser tabs through the scripting API.",
  ),
  sidePanel: capability(
    "unsupported",
    "Userscripts cannot register a browser side panel.",
  ),
  sourceExecution: capability(
    "partial",
    "Extension files run inside generated async functions and a proxy with-scope rather than as separate classic-script parse/evaluation units or module environments. Program-level let, const, and class declarations are lowered to function-scoped bindings so ordinary cross-file references work, but const immutability, temporal-dead-zone and redeclaration errors, top-level this, source-level strict mode, and ES-module semantics can differ. The document binding is the userscript-manager realm's native DOM object so native identity and receiver checks work; document.defaultView is therefore the native manager window, not the synthetic extension global, and explicitly traversing it escapes the proxy's global-variable isolation.",
    [
      "Review cross-file globals, top-level declarations/this, strict-mode assumptions, module imports/exports, and document.defaultView traversal",
    ],
  ),
  storage: capability(
    "polyfilled",
    "The common storage surface is backed by userscript-manager value storage.",
  ),
  "storage.events": capability(
    "partial",
    "Storage changes are observed only inside the generated runtime, not across all browser contexts.",
  ),
  "storage.local": capability(
    "polyfilled",
    "Local extension storage is mapped to userscript-manager value storage.",
  ),
  "storage.managed": capability(
    "unsupported",
    "Managed policy storage has no userscript equivalent; generated calls fail explicitly.",
  ),
  "storage.session": capability(
    "unsupported",
    "The generated runtime has no extension-session storage area.",
  ),
  "storage.sync": capability(
    "partial",
    "Sync storage is mapped to local userscript storage and does not synchronize between browsers.",
  ),
  "storage.other": capability(
    "unsupported",
    "The requested storage-area member is not implemented by the get/set/remove/clear adapter.",
  ),
  tabs: capability(
    "unsupported",
    "The requested tab operation is outside the current-page query, local messaging, and tab-opening adapters.",
  ),
  "tabs.create": capability(
    "partial",
    "A manager API or window.open can open a URL, but real tab IDs and full create semantics are unavailable.",
  ),
  "tabs.events": capability(
    "unsupported",
    "A page-scoped userscript cannot observe browser-wide tab lifecycle events; listener registration fails explicitly.",
  ),
  "tabs.messaging": capability(
    "unsupported",
    "The converter cannot route a message to a selected browser tab; redirecting it to runtime.sendMessage would target the wrong context.",
  ),
  "tabs.query": capability(
    "partial",
    "Tab queries can describe only the current page, not enumerate browser tabs.",
  ),
  unlimitedStorage: capability(
    "unsupported",
    "The userscript manager does not offer the extension unlimitedStorage guarantee.",
  ),
  urlOverrides: capability(
    "unsupported",
    "Userscripts cannot replace browser new-tab, history, or bookmarks pages globally.",
  ),
  webAccessibleResources: capability(
    "partial",
    "Bundled resources become data/blob URLs rather than extension-origin URLs and remain subject to page Content Security Policy.",
  ),
  webFetch: capability(
    "partial",
    "Global fetch is replaced by a GM.xmlHttpRequest adapter. Quoid destination-website access, not page CORS alone, controls cross-origin reach; Request inputs and native Response identity/streams plus full fetch redirect, credentials, cache, referrer, and mode semantics are not preserved.",
    [
      "Review Request/Response type checks, streaming bodies, fetch options, credentials, and Quoid destination-website access",
    ],
  ),
  webNavigation: capability(
    "unsupported",
    "Userscripts cannot observe browser-wide navigation events.",
  ),
  "webPlatform.requestIdleCallback": capability(
    "partial",
    "The native requestIdleCallback/cancelIdleCallback pair is preserved when both APIs are present. When either API is absent, the generated extension global supplies a cancellable timeout fallback with didTimeout and timeRemaining, but its scheduling and idle-deadline timing are approximate.",
    [
      "Review code that depends on native idle-period scheduling, deadline budgets, timeout ordering, or cancellation timing",
    ],
  ),
  webRequest: capability(
    "unsupported",
    "This target cannot provide WebRequest observation or blocking semantics.",
  ),
  windows: capability(
    "unsupported",
    "A page-scoped userscript cannot enumerate or manage browser windows; generated calls fail explicitly.",
  ),
};

function createProfile(id, label, overrides = {}) {
  return {
    id,
    label,
    capabilities: {
      ...COMMON_CAPABILITIES,
      ...overrides,
    },
  };
}

function deepFreeze(value, seen = new Set()) {
  if (
    value === null ||
    (typeof value !== "object" && typeof value !== "function") ||
    seen.has(value)
  ) {
    return value;
  }

  seen.add(value);
  for (const child of Object.values(value)) {
    deepFreeze(child, seen);
  }
  return Object.freeze(value);
}

const CAPABILITY_PROFILES = deepFreeze({
  quoid: createProfile("quoid", "Userscripts (quoid) baseline", {
    "contentScripts.documentStart": capability(
      "partial",
      "Quoid Userscripts 4.8 preserves @run-at document-start metadata, but Safari can inject after early page code has already executed.",
      ["Treat document-start ordering as degraded and test in Safari"],
    ),
    contextMenus: capability(
      "partial",
      "Quoid has no menu-command API, so extension context menus become an in-page control.",
    ),
    cookies: capability(
      "unsupported",
      "Quoid does not expose a userscript cookie API with WebExtension semantics.",
    ),
    downloads: capability(
      "unsupported",
      "Quoid does not expose a privileged download API compatible with extension downloads.",
    ),
    "downloads.download": capability(
      "unsupported",
      "Quoid does not expose a privileged download/save API.",
    ),
    webRequest: capability(
      "unsupported",
      "Quoid has no userscript API for browser request observation or blocking.",
    ),
  }),
});

const PERMISSION_CAPABILITIES = Object.freeze({
  activeTab: "tabs.query",
  alarms: "alarms",
  bookmarks: "bookmarks",
  clipboardRead: "permissions",
  clipboardWrite: "permissions",
  contextMenus: "contextMenus",
  cookies: "cookies",
  declarativeNetRequest: "declarativeNetRequest",
  declarativeNetRequestFeedback: "declarativeNetRequest",
  declarativeNetRequestWithHostAccess: "declarativeNetRequest",
  downloads: "downloads.download",
  "downloads.open": "downloads.events",
  history: "history",
  identity: "identity",
  "identity.email": "identity",
  idle: "permissions",
  management: "management",
  menus: "contextMenus",
  nativeMessaging: "nativeMessaging",
  notifications: "notifications",
  scripting: "scripting",
  sessions: "tabs",
  storage: "storage.local",
  tabs: "tabs.query",
  topSites: "history",
  unlimitedStorage: "unlimitedStorage",
  webNavigation: "webNavigation",
  webRequest: "webRequest",
  webRequestBlocking: "webRequest",
});

const REGEX_PREFIX_KEYWORDS = new Set([
  "await",
  "case",
  "delete",
  "do",
  "else",
  "in",
  "instanceof",
  "new",
  "of",
  "return",
  "throw",
  "typeof",
  "void",
  "yield",
]);

const REGEX_PREFIX_PUNCTUATORS = new Set([
  "(",
  "[",
  "{",
  ",",
  ";",
  ":",
  "=",
  "==",
  "===",
  "!=",
  "!==",
  "!",
  "?",
  "=>",
  "&&",
  "||",
  "??",
  "+",
  "-",
  "*",
  "%",
  "&",
  "|",
  "^",
  "~",
  "<",
  ">",
  "<=",
  ">=",
]);

function isIdentifierStart(character) {
  return /[A-Za-z_$]/.test(character);
}

function isIdentifierPart(character) {
  return /[A-Za-z0-9_$]/.test(character);
}

function canStartRegex(previousToken) {
  if (!previousToken) return true;
  if (previousToken.type === "identifier") {
    return REGEX_PREFIX_KEYWORDS.has(previousToken.value);
  }
  return REGEX_PREFIX_PUNCTUATORS.has(previousToken.value);
}

function readString(source, start, quote) {
  let cursor = start + 1;
  let value = "";

  while (cursor < source.length) {
    const character = source[cursor];
    if (character === quote) {
      return { cursor: cursor + 1, value };
    }

    if (character === "\\") {
      cursor += 1;
      if (cursor >= source.length) break;
      const escaped = source[cursor];
      const escapes = {
        0: "\0",
        b: "\b",
        f: "\f",
        n: "\n",
        r: "\r",
        t: "\t",
        v: "\v",
      };
      value += escapes[escaped] ?? escaped;
      cursor += 1;
      continue;
    }

    value += character;
    cursor += 1;
  }

  return { cursor, value };
}

function readTemplateLiteral(source, start) {
  const tokens = [];
  let cursor = start + 1;

  while (cursor < source.length) {
    if (source[cursor] === "\\") {
      cursor += 2;
    } else if (source[cursor] === "$" && source[cursor + 1] === "{") {
      const expression = tokenizeJavaScriptRange(source, cursor + 2, true);
      tokens.push({ type: "punctuator", value: ";" }, ...expression.tokens, {
        type: "punctuator",
        value: ";",
      });
      cursor = expression.cursor;
    } else if (source[cursor] === "`") {
      return { cursor: cursor + 1, tokens };
    } else {
      cursor += 1;
    }
  }

  return { cursor, tokens };
}

function skipRegexLiteral(source, start) {
  let cursor = start + 1;
  let inCharacterClass = false;

  while (cursor < source.length) {
    const character = source[cursor];
    if (character === "\\") {
      cursor += 2;
      continue;
    }
    if (character === "[") inCharacterClass = true;
    if (character === "]") inCharacterClass = false;
    if (character === "/" && !inCharacterClass) {
      cursor += 1;
      while (/[A-Za-z]/.test(source[cursor] || "")) cursor += 1;
      return cursor;
    }
    if (character === "\n" || character === "\r") return cursor;
    cursor += 1;
  }

  return cursor;
}

function tokenizeJavaScriptRange(
  source,
  start = 0,
  stopAtTemplateExpressionEnd = false,
) {
  const tokens = [];
  let cursor = start;
  let braceDepth = 0;

  while (cursor < source.length) {
    const character = source[cursor];
    const nextCharacter = source[cursor + 1];

    if (stopAtTemplateExpressionEnd && character === "}" && braceDepth === 0) {
      return { cursor: cursor + 1, tokens };
    }

    if (/\s/.test(character)) {
      cursor += 1;
      continue;
    }

    if (character === "/" && nextCharacter === "/") {
      cursor += 2;
      while (cursor < source.length && !/[\r\n]/.test(source[cursor])) {
        cursor += 1;
      }
      continue;
    }

    if (character === "/" && nextCharacter === "*") {
      cursor += 2;
      while (
        cursor < source.length &&
        !(source[cursor] === "*" && source[cursor + 1] === "/")
      ) {
        cursor += 1;
      }
      cursor = Math.min(cursor + 2, source.length);
      continue;
    }

    if (character === "'" || character === '"') {
      const stringToken = readString(source, cursor, character);
      tokens.push({ type: "string", value: stringToken.value });
      cursor = stringToken.cursor;
      continue;
    }

    if (character === "`") {
      const template = readTemplateLiteral(source, cursor);
      tokens.push(...template.tokens, { type: "literal", value: "template" });
      cursor = template.cursor;
      continue;
    }

    if (character === "/" && canStartRegex(tokens[tokens.length - 1])) {
      cursor = skipRegexLiteral(source, cursor);
      continue;
    }

    if (isIdentifierStart(character)) {
      const start = cursor;
      cursor += 1;
      while (cursor < source.length && isIdentifierPart(source[cursor])) {
        cursor += 1;
      }
      tokens.push({ type: "identifier", value: source.slice(start, cursor) });
      continue;
    }

    if (/[0-9]/.test(character)) {
      const start = cursor;
      cursor += 1;
      while (/[A-Za-z0-9_.]/.test(source[cursor] || "")) cursor += 1;
      tokens.push({ type: "number", value: source.slice(start, cursor) });
      continue;
    }

    const threeCharacters = source.slice(cursor, cursor + 3);
    const twoCharacters = source.slice(cursor, cursor + 2);
    if (["===", "!==", "...", "**="].includes(threeCharacters)) {
      tokens.push({ type: "punctuator", value: threeCharacters });
      cursor += 3;
    } else if (
      [
        "?.",
        "=>",
        "==",
        "!=",
        "<=",
        ">=",
        "++",
        "--",
        "&&",
        "||",
        "??",
        "**",
        "+=",
        "-=",
        "*=",
        "/=",
      ].includes(twoCharacters)
    ) {
      tokens.push({ type: "punctuator", value: twoCharacters });
      cursor += 2;
    } else {
      tokens.push({ type: "punctuator", value: character });
      if (character === "{") braceDepth += 1;
      if (character === "}" && braceDepth > 0) braceDepth -= 1;
      cursor += 1;
    }
  }

  return { cursor, tokens };
}

function tokenizeJavaScript(source) {
  return tokenizeJavaScriptRange(String(source)).tokens;
}

function readBracketProperty(tokens, start) {
  if (
    tokens[start]?.value === "[" &&
    tokens[start + 1]?.type === "string" &&
    tokens[start + 2]?.value === "]"
  ) {
    return {
      property: tokens[start + 1].value,
      cursor: start + 3,
    };
  }
  return null;
}

function readMemberChain(tokens, start) {
  const path = [];
  let cursor = start + 1;

  while (cursor < tokens.length) {
    const token = tokens[cursor];

    if (token.value === "[") {
      const bracket = readBracketProperty(tokens, cursor);
      if (!bracket) break;
      path.push(bracket.property);
      cursor = bracket.cursor;
      continue;
    }

    if (token.value !== "." && token.value !== "?.") break;
    cursor += 1;

    if (tokens[cursor]?.value === "[") {
      const bracket = readBracketProperty(tokens, cursor);
      if (!bracket) break;
      path.push(bracket.property);
      cursor = bracket.cursor;
      continue;
    }

    if (tokens[cursor]?.type !== "identifier") break;
    path.push(tokens[cursor].value);
    cursor += 1;
  }

  return { path, cursor };
}

const ANALYZED_GLOBAL_NAMES = new Set([
  "browser",
  "cancelIdleCallback",
  "chrome",
  "fetch",
  "requestIdleCallback",
]);

function isExplicitGlobalMember(tokens, index) {
  return (
    (tokens[index - 1]?.value === "." || tokens[index - 1]?.value === "?.") &&
    ["globalThis", "self", "window"].includes(tokens[index - 2]?.value)
  );
}

function isNameShadowed(scopeAnalysis, name, index) {
  if (
    scopeAnalysis?.shadowRanges.some(
      (range) =>
        range.start <= index && index < range.end && range.bindings.has(name),
    )
  ) {
    return true;
  }

  let scope = scopeAnalysis?.scopeAt[index];
  while (scope) {
    if (scope.bindings.has(name)) return true;
    scope = scope.parent;
  }
  return false;
}

function isDirectApiRoot(tokens, index, scopeAnalysis) {
  const token = tokens[index];
  if (
    token?.type !== "identifier" ||
    (token.value !== "chrome" && token.value !== "browser")
  ) {
    return false;
  }

  if (tokens[index - 1]?.value !== "." && tokens[index - 1]?.value !== "?.") {
    return !isNameShadowed(scopeAnalysis, token.value, index);
  }

  return isExplicitGlobalMember(tokens, index);
}

function resolveApiExpression(tokens, start, aliases, scopeAnalysis) {
  const token = tokens[start];
  if (token?.type !== "identifier") return null;

  let basePath;
  if (isDirectApiRoot(tokens, start, scopeAnalysis)) {
    basePath = [];
  } else if (aliases.has(token.value)) {
    basePath = aliases.get(token.value);
  } else {
    return null;
  }

  const memberChain = readMemberChain(tokens, start);
  return {
    path: [...basePath, ...memberChain.path],
    cursor: memberChain.cursor,
  };
}

function findMatchingToken(tokens, start, open, close) {
  let depth = 0;
  for (let index = start; index < tokens.length; index += 1) {
    if (tokens[index].value === open) depth += 1;
    if (tokens[index].value === close) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function findMatchingTokenBackward(tokens, start, open, close) {
  let depth = 0;
  for (let index = start; index >= 0; index -= 1) {
    if (tokens[index].value === close) depth += 1;
    if (tokens[index].value === open) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function collectTrackedBindingNames(tokens, start, end) {
  const names = new Set();
  for (let index = start; index < end; index += 1) {
    const token = tokens[index];
    if (
      token?.type !== "identifier" ||
      !ANALYZED_GLOBAL_NAMES.has(token.value)
    ) {
      continue;
    }

    // In an object binding pattern, the identifier before a colon is the
    // source property rather than the new local binding.
    if (tokens[index + 1]?.value === ":") continue;
    names.add(token.value);
  }
  return names;
}

function collectVariableBindingNames(tokens, start) {
  const names = new Set();
  let segmentStart = start;
  let bindingEnd = null;
  let depth = 0;

  const addSegment = (end) => {
    const effectiveEnd = bindingEnd ?? end;
    for (const name of collectTrackedBindingNames(
      tokens,
      segmentStart,
      effectiveEnd,
    )) {
      names.add(name);
    }
  };

  for (let index = start; index < tokens.length; index += 1) {
    const value = tokens[index].value;
    if (depth === 0 && value === "=") {
      bindingEnd ??= index;
      continue;
    }
    if (depth === 0 && value === ",") {
      addSegment(index);
      segmentStart = index + 1;
      bindingEnd = null;
      continue;
    }
    if (depth === 0 && [";", ")", "}"].includes(value)) {
      addSegment(index);
      break;
    }
    if (["(", "[", "{"].includes(value)) depth += 1;
    if ([")", "]", "}"].includes(value) && depth > 0) depth -= 1;

    if (index === tokens.length - 1) addSegment(tokens.length);
  }

  return names;
}

function createScopeAnalysis(tokens) {
  const root = {
    parent: null,
    bindings: new Set(),
    start: 0,
    end: tokens.length,
  };
  const scopeAt = [];
  const scopeByOpeningBrace = new Map();
  const shadowRanges = [];
  const stack = [root];

  for (let index = 0; index < tokens.length; index += 1) {
    const current = stack[stack.length - 1];
    scopeAt[index] = current;
    if (tokens[index].value === "{") {
      const child = {
        parent: current,
        bindings: new Set(),
        start: index + 1,
        end: tokens.length,
      };
      scopeByOpeningBrace.set(index, child);
      stack.push(child);
    } else if (tokens[index].value === "}" && stack.length > 1) {
      stack[stack.length - 1].end = index;
      stack.pop();
    }
  }

  const addBindings = (scope, names) => {
    if (!scope) return;
    for (const name of names) scope.bindings.add(name);
  };

  const arrowExpressionEnd = (start) => {
    let depth = 0;
    for (let index = start; index < tokens.length; index += 1) {
      const value = tokens[index].value;
      if (depth === 0 && [",", ";", ")", "]", "}"].includes(value)) {
        return index;
      }
      if (["(", "[", "{"].includes(value)) depth += 1;
      if ([")", "]", "}"].includes(value) && depth > 0) depth -= 1;
    }
    return tokens.length;
  };

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];

    if (["const", "let", "var"].includes(token.value)) {
      addBindings(
        scopeAt[index],
        collectVariableBindingNames(tokens, index + 1),
      );
    }

    if (["class", "function"].includes(token.value)) {
      let nameIndex = index + 1;
      if (tokens[nameIndex]?.value === "*") nameIndex += 1;
      if (
        tokens[nameIndex]?.type === "identifier" &&
        ANALYZED_GLOBAL_NAMES.has(tokens[nameIndex].value)
      ) {
        scopeAt[index].bindings.add(tokens[nameIndex].value);
      }
    }

    if (token.value === "function") {
      const openParameters = tokens.findIndex(
        (candidate, candidateIndex) =>
          candidateIndex > index &&
          candidateIndex <= index + 3 &&
          candidate.value === "(",
      );
      if (openParameters >= 0) {
        const closeParameters = findMatchingToken(
          tokens,
          openParameters,
          "(",
          ")",
        );
        const bodyOpen = closeParameters + 1;
        if (tokens[bodyOpen]?.value === "{") {
          addBindings(
            scopeByOpeningBrace.get(bodyOpen),
            collectTrackedBindingNames(
              tokens,
              openParameters + 1,
              closeParameters,
            ),
          );
        }
      }
    }

    if (token.value === "(") {
      const closeParameters = findMatchingToken(tokens, index, "(", ")");
      const leadingToken = tokens[index - 1]?.value;
      const controlKeywords = new Set([
        "catch",
        "for",
        "if",
        "switch",
        "while",
        "with",
      ]);
      if (
        closeParameters >= 0 &&
        tokens[closeParameters + 1]?.value === "{" &&
        !controlKeywords.has(leadingToken)
      ) {
        addBindings(
          scopeByOpeningBrace.get(closeParameters + 1),
          collectTrackedBindingNames(tokens, index + 1, closeParameters),
        );
      }
    }

    if (token.value === "=>") {
      let parameterStart = index - 1;
      let parameterEnd = index;
      if (tokens[index - 1]?.value === ")") {
        const open = findMatchingTokenBackward(tokens, index - 1, "(", ")");
        if (open >= 0) parameterStart = open + 1;
        parameterEnd = index - 1;
      }
      const bindings = collectTrackedBindingNames(
        tokens,
        parameterStart,
        parameterEnd,
      );
      if (tokens[index + 1]?.value === "{") {
        addBindings(scopeByOpeningBrace.get(index + 1), bindings);
      } else if (bindings.size > 0) {
        shadowRanges.push({
          start: index + 1,
          end: arrowExpressionEnd(index + 1),
          bindings,
        });
      }
    }

    if (token.value === "catch" && tokens[index + 1]?.value === "(") {
      const close = findMatchingToken(tokens, index + 1, "(", ")");
      if (close >= 0 && tokens[close + 1]?.value === "{") {
        addBindings(
          scopeByOpeningBrace.get(close + 1),
          collectTrackedBindingNames(tokens, index + 2, close),
        );
      }
    }
  }

  return { root, scopeAt, shadowRanges };
}

function parseDestructuredAliases(tokens, start, end) {
  const aliases = [];
  let segmentStart = start;
  let depth = 0;

  const parseSegment = (from, to) => {
    const segment = tokens.slice(from, to);
    if (segment.length === 0 || segment[0].value === "...") return;

    const propertyToken = segment.find(
      (token) => token.type === "identifier" || token.type === "string",
    );
    if (!propertyToken) return;

    let colonIndex = -1;
    let localDepth = 0;
    for (let index = 0; index < segment.length; index += 1) {
      if (["{", "[", "("].includes(segment[index].value)) localDepth += 1;
      if (["}", "]", ")"].includes(segment[index].value)) localDepth -= 1;
      if (segment[index].value === ":" && localDepth === 0) {
        colonIndex = index;
        break;
      }
    }

    let localToken = propertyToken;
    if (colonIndex >= 0) {
      if (["{", "["].includes(segment[colonIndex + 1]?.value)) return;
      localToken = segment
        .slice(colonIndex + 1)
        .find((token) => token.type === "identifier");
    }

    if (localToken) {
      aliases.push({ property: propertyToken.value, local: localToken.value });
    }
  };

  for (let index = start; index < end; index += 1) {
    const value = tokens[index].value;
    if (["{", "[", "("].includes(value)) depth += 1;
    if (["}", "]", ")"].includes(value)) depth -= 1;
    if (value === "," && depth === 0) {
      parseSegment(segmentStart, index);
      segmentStart = index + 1;
    }
  }
  parseSegment(segmentStart, end);
  return aliases;
}

function collectAliases(tokens, scopeAnalysis) {
  const directDefinitions = [];
  const dependencies = new Map();

  const readAliasSource = (start) => {
    const token = tokens[start];
    if (token?.type !== "identifier") return null;

    const memberChain = readMemberChain(tokens, start);
    if (isDirectApiRoot(tokens, start, scopeAnalysis)) {
      return { source: null, suffix: memberChain.path };
    }
    if (ANALYZED_GLOBAL_NAMES.has(token.value)) return null;
    return { source: token.value, suffix: memberChain.path };
  };

  const addDefinition = (target, definition) => {
    if (!target || ANALYZED_GLOBAL_NAMES.has(target)) return;
    if (definition.source === null) {
      directDefinitions.push({ target, path: definition.suffix });
      return;
    }
    if (!dependencies.has(definition.source)) {
      dependencies.set(definition.source, []);
    }
    dependencies.get(definition.source).push({
      target,
      suffix: definition.suffix,
    });
  };

  // Record the alias graph once. Resolving it with a monotone work queue below
  // avoids repeatedly rescanning a large bundle and cannot oscillate when a
  // minifier reuses one local for different API namespaces.
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];

    if (
      ["const", "let", "var"].includes(token.value) &&
      tokens[index + 1]?.value === "{"
    ) {
      const end = findMatchingToken(tokens, index + 1, "{", "}");
      if (end > 0 && tokens[end + 1]?.value === "=") {
        const base = readAliasSource(end + 2);
        if (base) {
          for (const item of parseDestructuredAliases(tokens, index + 2, end)) {
            addDefinition(item.local, {
              source: base.source,
              suffix: [...base.suffix, item.property],
            });
          }
        }
      }
    }

    if (
      token.type === "identifier" &&
      tokens[index + 1]?.value === "=" &&
      tokens[index - 1]?.value !== "." &&
      tokens[index - 1]?.value !== "?."
    ) {
      const source = readAliasSource(index + 2);
      if (source) addDefinition(token.value, source);
    }
  }

  // Each state changes at most twice: unknown -> one path -> ambiguous. An
  // ambiguous alias is deliberately not used to infer member-level support;
  // the direct chrome/browser expressions remain visible to the analyzer.
  const states = new Map();
  const queue = [];
  const setPath = (name, path) => {
    const key = JSON.stringify(path);
    const current = states.get(name);
    if (!current) {
      states.set(name, { ambiguous: false, key, path });
      queue.push(name);
      return;
    }
    if (current.ambiguous || current.key === key) return;
    states.set(name, { ambiguous: true, key: null, path: null });
    queue.push(name);
  };
  const setAmbiguous = (name) => {
    if (states.get(name)?.ambiguous) return;
    states.set(name, { ambiguous: true, key: null, path: null });
    queue.push(name);
  };

  for (const definition of directDefinitions) {
    setPath(definition.target, definition.path);
  }

  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const source = queue[cursor];
    const sourceState = states.get(source);
    for (const dependency of dependencies.get(source) || []) {
      if (sourceState.ambiguous) {
        setAmbiguous(dependency.target);
      } else {
        setPath(dependency.target, [...sourceState.path, ...dependency.suffix]);
      }
    }
  }

  return new Map(
    [...states.entries()]
      .filter(([, state]) => !state.ambiguous)
      .map(([name, state]) => [name, state.path]),
  );
}

function collectApiPaths(source) {
  const tokens = tokenizeJavaScript(source);
  const scopeAnalysis = createScopeAnalysis(tokens);
  const aliases = collectAliases(tokens, scopeAnalysis);
  const paths = new Set();

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    let resolved = null;

    if (isDirectApiRoot(tokens, index, scopeAnalysis)) {
      resolved = resolveApiExpression(tokens, index, aliases, scopeAnalysis);
    } else if (
      token.type === "identifier" &&
      aliases.has(token.value) &&
      tokens[index - 1]?.value !== "." &&
      tokens[index - 1]?.value !== "?."
    ) {
      resolved = resolveApiExpression(tokens, index, aliases, scopeAnalysis);
    }

    if (resolved?.path.length) {
      paths.add(resolved.path.join("."));
    }
  }

  const sortedPaths = [...paths].sort();
  return sortedPaths.filter(
    (candidate) =>
      !sortedPaths.some(
        (other) => other !== candidate && other.startsWith(`${candidate}.`),
      ),
  );
}

function callsGlobalFunction(source, functionName) {
  const tokens = tokenizeJavaScript(source);
  const scopeAnalysis = createScopeAnalysis(tokens);

  for (let index = 0; index < tokens.length; index += 1) {
    if (tokens[index]?.value !== functionName) continue;

    const isUnqualified =
      tokens[index - 1]?.value !== "." &&
      tokens[index - 1]?.value !== "?." &&
      !isNameShadowed(scopeAnalysis, functionName, index);
    if (!isUnqualified && !isExplicitGlobalMember(tokens, index)) continue;

    let cursor = index + 1;
    if (tokens[cursor]?.value === "?.") cursor += 1;
    if (tokens[cursor]?.value !== "(") continue;

    const close = findMatchingToken(tokens, cursor, "(", ")");
    if (close >= 0 && tokens[close + 1]?.value === "{") continue;
    return true;
  }

  return false;
}

function callsGlobalFetch(source) {
  return callsGlobalFunction(source, "fetch");
}

function hasSourceUseStrictDirective(source) {
  const tokens = tokenizeJavaScript(source);
  let cursor = 0;

  while (tokens[cursor]?.type === "string") {
    if (tokens[cursor].value === "use strict") return true;
    cursor += 1;
    if (tokens[cursor]?.value === ";") cursor += 1;
  }

  return false;
}

function normalizeSources(jsSources) {
  if (typeof jsSources === "string") {
    return [{ name: "source[0]", code: jsSources }];
  }

  if (Array.isArray(jsSources)) {
    return jsSources
      .map((source, index) => {
        if (typeof source === "string") {
          return { name: `source[${index}]`, code: source };
        }
        if (source && typeof source.code === "string") {
          return {
            name: String(source.name ?? `source[${index}]`),
            code: source.code,
          };
        }
        throw new TypeError(
          "JavaScript sources must contain strings or {name, code} objects",
        );
      })
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  if (jsSources instanceof Map) {
    return [...jsSources.entries()]
      .map(([name, code]) => {
        if (typeof code !== "string") {
          throw new TypeError("JavaScript source map values must be strings");
        }
        return { name: String(name), code };
      })
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  if (jsSources && typeof jsSources === "object") {
    return Object.entries(jsSources)
      .map(([name, code]) => {
        if (typeof code !== "string") {
          throw new TypeError(
            "JavaScript source object values must be strings",
          );
        }
        return { name, code };
      })
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  if (jsSources == null) return [];
  throw new TypeError(
    "JavaScript sources must be a string, array, Map, or object",
  );
}

function resolveApiCapability(apiPath) {
  const [
    namespace,
    member = "",
    operation = "",
    eventOperation = "",
    ...remainingMembers
  ] = apiPath.split(".");

  if (["action", "browserAction", "pageAction"].includes(namespace)) {
    return "action";
  }
  if (namespace === "alarms") return "alarms";
  if (namespace === "bookmarks") return "bookmarks";
  if (namespace === "commands") return "commands";
  if (["contextMenus", "menus"].includes(namespace)) return "contextMenus";
  if (namespace === "declarativeNetRequest") return "declarativeNetRequest";
  if (namespace === "downloads") {
    if (member.startsWith("on")) return "downloads.events";
    if (member === "download") return "downloads.download";
    return "downloads";
  }

  if (namespace === "cookies") {
    if (member === "getAllCookieStores") return "cookies.stores";
    if (member === "getPartitionKey") return "cookies.partitioning";
    if (member.startsWith("on")) return "cookies.events";
    return "cookies";
  }
  if (namespace === "history" || namespace === "topSites") return "history";
  if (namespace === "i18n") {
    return ["getMessage", "getUILanguage"].includes(member)
      ? "i18n"
      : "i18n.other";
  }
  if (namespace === "identity") return "identity";
  if (namespace === "management") return "management";
  if (namespace === "permissions") return "permissions";
  if (namespace === "notifications" && member.startsWith("on")) {
    return "notifications.events";
  }
  if (namespace === "notifications") {
    return ["create", "clear", "getAll", "getPermissionLevel"].includes(member)
      ? "notifications"
      : "notifications.other";
  }
  if (namespace === "scripting") return "scripting";
  if (namespace === "sidePanel") return "sidePanel";
  if (namespace === "webNavigation") return "webNavigation";
  if (namespace === "webRequest") return "webRequest";
  if (namespace === "windows") return "windows";

  if (namespace === "storage") {
    if (member === "local" || member === "sync") {
      const isStorageAreaOperation = ["get", "set", "remove", "clear"].includes(
        operation,
      );
      if (operation === "onChanged") {
        const isStorageAreaChangeEvent =
          remainingMembers.length === 0 &&
          (!eventOperation ||
            [
              "addListener",
              "removeListener",
              "hasListener",
              "hasListeners",
            ].includes(eventOperation));
        return isStorageAreaChangeEvent ? "storage.events" : "storage.other";
      }
      if (operation && !isStorageAreaOperation) {
        return "storage.other";
      }
      return member === "local" ? "storage.local" : "storage.sync";
    }
    if (member === "managed") return "storage.managed";
    if (member === "session") return "storage.session";
    if (member === "onChanged") return "storage.events";
    return "storage";
  }

  if (namespace === "tabs") {
    if (member.startsWith("on")) return "tabs.events";
    if (["create"].includes(member)) return "tabs.create";
    if (["get", "getCurrent", "query"].includes(member)) return "tabs.query";
    if (["connect", "sendMessage"].includes(member)) return "tabs.messaging";
    if (["executeScript", "insertCSS", "removeCSS"].includes(member)) {
      return "scripting";
    }
    return "tabs";
  }

  if (namespace === "runtime") {
    if (member === "getManifest") return "runtime.getManifest";
    if (member === "getURL") return "runtime.getURL";
    if (member === "id") return "runtime.identity";
    if (["getBrowserInfo", "getPlatformInfo"].includes(member)) {
      return "runtime.info";
    }
    if (["connectNative", "sendNativeMessage"].includes(member)) {
      return "nativeMessaging";
    }
    if (["onConnectExternal", "onMessageExternal"].includes(member)) {
      return "externalMessaging";
    }
    if (["connect", "onConnect", "onMessage", "sendMessage"].includes(member)) {
      return "runtime.messaging";
    }
    if (
      [
        "onInstalled",
        "onRestartRequired",
        "onStartup",
        "onSuspend",
        "onSuspendCanceled",
        "onUpdateAvailable",
        "reload",
        "requestUpdateCheck",
      ].includes(member)
    ) {
      return "runtime.lifecycle";
    }
    if (member === "openOptionsPage") return "optionsUi";
    return "runtime.other";
  }

  if (namespace === "extension") {
    if (member === "getURL") return "runtime.getURL";
    if (["connect", "onConnect", "sendMessage", "onMessage"].includes(member)) {
      return "runtime.messaging";
    }
    return "extension";
  }

  return `api.${namespace}`;
}

function isHostPermission(permission) {
  return (
    permission === "<all_urls>" ||
    /^(?:\*|https?|file|ftp):\/\//.test(permission)
  );
}

function hasContent(value) {
  if (Array.isArray(value)) return value.length > 0;
  return Boolean(
    value && typeof value === "object" && Object.keys(value).length,
  );
}

function compareCapabilityEvidence(left, right) {
  return [left.kind, left.value, left.source ?? "", String(left.optional)]
    .join("\0")
    .localeCompare(
      [
        right.kind,
        right.value,
        right.source ?? "",
        String(right.optional),
      ].join("\0"),
    );
}

const MISSING_WEB_ACCESSIBLE_RESOURCE_DESCRIPTION =
  " Missing declared packaged web-accessible resources were omitted:";

/**
 * Adds post-read evidence for safe, exact web-accessible-resource paths that
 * were declared by the manifest but absent from the supplied package.
 *
 * Capability analysis runs before asset bundling in both conversion paths, so
 * absence cannot be established during the initial static scan. Keeping this
 * annotation here gives the CLI and browser converter the same deterministic
 * report shape without weakening manifest-path validation.
 *
 * @param {object|null} report Capability report returned by analyzeCapabilities
 * @param {Array<string>} missingPaths Canonical extension-relative paths
 * @returns {object|null} The same report object, annotated in place
 */
function annotateMissingWebAccessibleResources(report, missingPaths = []) {
  if (!report || !Array.isArray(report.findings)) return report;

  const normalizedPaths = [
    ...new Set(
      (Array.isArray(missingPaths) ? missingPaths : [])
        .filter((value) => typeof value === "string" && value.length > 0)
        .sort((left, right) => left.localeCompare(right)),
    ),
  ];
  if (normalizedPaths.length === 0) return report;

  const finding = report.findings.find(
    ({ capability: capabilityName }) =>
      capabilityName === "webAccessibleResources",
  );
  if (!finding) return report;

  const existingEvidence = Array.isArray(finding.evidence)
    ? finding.evidence
    : [];
  const evidenceByKey = new Map(
    existingEvidence.map((evidence) => [
      [
        evidence.kind,
        evidence.value,
        evidence.source ?? "",
        Boolean(evidence.optional),
      ].join("\0"),
      evidence,
    ]),
  );
  for (const missingPath of normalizedPaths) {
    const evidence = {
      kind: "missing-packaged-resource",
      value: missingPath,
      optional: false,
      source: "manifest.web_accessible_resources",
    };
    evidenceByKey.set(
      [evidence.kind, evidence.value, evidence.source, false].join("\0"),
      evidence,
    );
  }
  finding.evidence = [...evidenceByKey.values()].sort(
    compareCapabilityEvidence,
  );

  const allMissingPaths = finding.evidence
    .filter((evidence) => evidence.kind === "missing-packaged-resource")
    .map((evidence) => evidence.value)
    .sort((left, right) => left.localeCompare(right));
  const description = String(finding.description || "");
  const baseDescription = description.includes(
    MISSING_WEB_ACCESSIBLE_RESOURCE_DESCRIPTION,
  )
    ? description.slice(
        0,
        description.indexOf(MISSING_WEB_ACCESSIBLE_RESOURCE_DESCRIPTION),
      )
    : description;
  finding.description = `${baseDescription}${MISSING_WEB_ACCESSIBLE_RESOURCE_DESCRIPTION} ${allMissingPaths
    .map((missingPath) => JSON.stringify(missingPath))
    .join(
      ", ",
    )}. Calls to runtime.getURL for an omitted path fall back to a relative URL that may resolve against the current page origin.`;

  const requirement =
    "Restore each missing packaged resource, or remove both its manifest declaration and every runtime reference.";
  finding.requirements = [
    ...new Set([...(finding.requirements || []), requirement]),
  ];
  return report;
}

function analyzeCapabilities(parsedManifest = {}, jsSources = []) {
  const profile = CAPABILITY_PROFILES.quoid;

  const manifest = parsedManifest?.parsedManifest ?? parsedManifest ?? {};
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new TypeError("The parsed manifest must be an object");
  }

  const evidenceByCapability = new Map();
  const addEvidence = (capabilityName, evidence) => {
    if (!evidenceByCapability.has(capabilityName)) {
      evidenceByCapability.set(capabilityName, new Map());
    }
    const normalizedEvidence = {
      kind: evidence.kind,
      value: evidence.value,
      optional: Boolean(evidence.optional),
      ...(evidence.source ? { source: evidence.source } : {}),
    };
    const key = [
      normalizedEvidence.kind,
      normalizedEvidence.value,
      normalizedEvidence.source ?? "",
      normalizedEvidence.optional ? "optional" : "required",
    ].join("\0");
    evidenceByCapability.get(capabilityName).set(key, normalizedEvidence);
  };

  const addPermissions = (permissions, optional, field) => {
    for (const permission of Array.isArray(permissions) ? permissions : []) {
      if (typeof permission !== "string") continue;
      const capabilityName = isHostPermission(permission)
        ? "hostAccess"
        : (PERMISSION_CAPABILITIES[permission] ?? `permission.${permission}`);
      addEvidence(capabilityName, {
        kind: "manifest-permission",
        value: `${field}:${permission}`,
        optional,
      });
    }
  };

  addPermissions(manifest.permissions, false, "permissions");
  addPermissions(manifest.optional_permissions, true, "optional_permissions");
  addPermissions(manifest.host_permissions, false, "host_permissions");
  addPermissions(
    manifest.optional_host_permissions,
    true,
    "optional_host_permissions",
  );

  const addFeature = (capabilityName, field, optional = false) => {
    addEvidence(capabilityName, {
      kind: "manifest-feature",
      value: field,
      optional,
    });
  };

  const contentScriptRegistrations = Array.isArray(manifest.content_scripts)
    ? manifest.content_scripts
    : [];

  if (contentScriptRegistrations.length === 0) {
    addEvidence("metadata.matches.fallback", {
      kind: "manifest-metadata",
      value: "content_scripts:missing; generated @match *://*/*",
      optional: false,
    });
  }

  for (const [
    registrationIndex,
    registration,
  ] of contentScriptRegistrations.entries()) {
    for (const match of Array.isArray(registration?.matches)
      ? registration.matches
      : []) {
      if (typeof match !== "string") continue;
      if (match.toLowerCase() === "<all_urls>") {
        addEvidence("metadata.matches.allUrls", {
          kind: "manifest-metadata",
          value: `content_scripts[${registrationIndex}].matches:<all_urls>`,
          optional: false,
        });
        continue;
      }

      const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(match)?.[1];
      if (scheme && !["http", "https"].includes(scheme.toLowerCase())) {
        addEvidence("metadata.matches.nonHttp", {
          kind: "manifest-metadata",
          value: `content_scripts[${registrationIndex}].matches:${match}`,
          optional: false,
        });
      }
    }
  }

  if (manifest.version !== undefined && manifest.version !== null) {
    const version = String(manifest.version).trim();
    if (version && !/^\d+(?:\.\d+)*$/.test(version)) {
      addEvidence("metadata.version", {
        kind: "manifest-metadata",
        value: `version:${version}`,
        optional: false,
      });
    }
  }

  if (hasContent(manifest.content_scripts)) {
    addFeature("contentScripts", "content_scripts");
    if (
      manifest.content_scripts.some(
        (registration) =>
          Array.isArray(registration?.css) && registration.css.length,
      )
    ) {
      addFeature("contentScripts.css", "content_scripts.css");
    }
    if (
      manifest.content_scripts.some(
        (registration) =>
          String(registration?.run_at || "")
            .replaceAll("_", "-")
            .toLowerCase() === "document-start",
      )
    ) {
      addFeature(
        "contentScripts.documentStart",
        "content_scripts.run_at:document_start",
      );
    }
    if (
      manifest.content_scripts.some(
        (registration) =>
          registration?.match_about_blank === true ||
          registration?.match_origin_as_fallback === true,
      )
    ) {
      addFeature(
        "contentScripts.fallbackOrigins",
        "content_scripts.match_about_blank/match_origin_as_fallback",
      );
    }
    if (
      manifest.content_scripts.some(
        (registration) =>
          String(registration?.world || "").toUpperCase() === "MAIN",
      )
    ) {
      addFeature("contentScripts.mainWorld", "content_scripts.world:MAIN");
    }
    if (
      manifest.content_scripts.some(
        (registration) =>
          String(registration?.css_origin || "").toLowerCase() === "user",
      )
    ) {
      addFeature(
        "contentScripts.userCssOrigin",
        "content_scripts.css_origin:user",
      );
    }
  }

  const javascriptRegistrations = contentScriptRegistrations
    .map((registration, index) => ({
      index,
      files: Array.isArray(registration?.js)
        ? registration.js.filter((file) => typeof file === "string")
        : [],
    }))
    .filter((registration) => registration.files.length > 0);

  if (javascriptRegistrations.length > 1) {
    addFeature(
      "sourceExecution",
      `content_scripts:${javascriptRegistrations.length} JavaScript registrations`,
    );
  }
  for (const registration of javascriptRegistrations) {
    addFeature(
      "sourceExecution",
      `content_scripts[${registration.index}].js:generated async proxy/with wrapper`,
    );
    if (registration.files.length > 1) {
      addFeature(
        "sourceExecution",
        `content_scripts[${registration.index}].js:${registration.files.length} files`,
      );
    }
  }

  const backgroundScripts = Array.isArray(manifest.background?.scripts)
    ? manifest.background.scripts.filter((file) => typeof file === "string")
    : [];
  if (backgroundScripts.length > 0) {
    addFeature(
      "sourceExecution",
      "background.scripts:generated async proxy/with wrapper",
    );
  }
  if (backgroundScripts.length > 1) {
    addFeature(
      "sourceExecution",
      `background.scripts:${backgroundScripts.length} files`,
    );
  }
  if (manifest.background?.service_worker) {
    addFeature(
      "sourceExecution",
      "background.service_worker:generated async proxy/with wrapper",
    );
  }
  if (
    manifest.background?.service_worker &&
    String(manifest.background?.type || "").toLowerCase() === "module"
  ) {
    addFeature("sourceExecution", "background.service_worker:type=module");
  }
  if (hasContent(manifest.action)) addFeature("actionUi", "action");
  if (hasContent(manifest.browser_action)) {
    addFeature("actionUi", "browser_action");
  }
  if (hasContent(manifest.page_action)) {
    addFeature("actionUi", "page_action");
  }
  if (hasContent(manifest.options_ui) || manifest.options_page) {
    addFeature(
      "optionsUi",
      manifest.options_page ? "options_page" : "options_ui",
    );
  }
  if (hasContent(manifest.web_accessible_resources)) {
    addFeature("webAccessibleResources", "web_accessible_resources");
  }
  if (hasContent(manifest.commands)) addFeature("commands", "commands");
  if (hasContent(manifest.oauth2)) addFeature("identity", "oauth2");
  if (hasContent(manifest.externally_connectable)) {
    addFeature("externalMessaging", "externally_connectable");
  }
  if (hasContent(manifest.declarative_net_request)) {
    addFeature("declarativeNetRequest", "declarative_net_request");
  }
  if (manifest.devtools_page) addFeature("devtools", "devtools_page");
  if (hasContent(manifest.side_panel)) addFeature("sidePanel", "side_panel");
  if (hasContent(manifest.omnibox)) addFeature("omnibox", "omnibox");
  if (hasContent(manifest.chrome_url_overrides)) {
    addFeature("urlOverrides", "chrome_url_overrides");
  }

  if (hasContent(manifest.background)) {
    if (manifest.background.service_worker) {
      addFeature("background.serviceWorker", "background.service_worker");
    } else if (
      (manifest.background.scripts || manifest.background.page) &&
      manifest.background.persistent !== false
    ) {
      addFeature("background.persistent", "background");
    } else {
      addFeature("background", "background");
    }
  }

  const normalizedSources = normalizeSources(jsSources);
  const apiPathSources = new Map();

  for (const source of normalizedSources) {
    if (callsGlobalFetch(source.code)) {
      addEvidence("webFetch", {
        kind: "source-semantics",
        value: "global fetch call",
        source: source.name,
        optional: false,
      });
    }
    if (hasSourceUseStrictDirective(source.code)) {
      addEvidence("sourceExecution", {
        kind: "source-semantics",
        value: "source-level use strict directive",
        source: source.name,
        optional: false,
      });
    }
    for (const idleApiName of ["requestIdleCallback", "cancelIdleCallback"]) {
      if (!callsGlobalFunction(source.code, idleApiName)) continue;
      addEvidence("webPlatform.requestIdleCallback", {
        kind: "source-semantics",
        value: `global ${idleApiName} call`,
        source: source.name,
        optional: false,
      });
    }

    for (const apiPath of collectApiPaths(source.code)) {
      if (!apiPathSources.has(apiPath)) apiPathSources.set(apiPath, new Set());
      apiPathSources.get(apiPath).add(source.name);
      addEvidence(resolveApiCapability(apiPath), {
        kind: "api",
        value: apiPath,
        source: source.name,
        optional: false,
      });
    }
  }

  const findings = [...evidenceByCapability.entries()]
    .map(([capabilityName, evidenceMap]) => {
      const support =
        profile.capabilities[capabilityName] ??
        capability(
          "unsupported",
          `No ${profile.label} conversion support is declared for ${capabilityName}.`,
        );
      const evidence = [...evidenceMap.values()].sort(
        compareCapabilityEvidence,
      );

      return {
        capability: capabilityName,
        status: support.status,
        required: evidence.some((item) => !item.optional),
        description: support.description,
        requirements: [...support.requirements],
        evidence,
      };
    })
    .sort((left, right) => left.capability.localeCompare(right.capability));

  const summary = {
    supported: 0,
    polyfilled: 0,
    partial: 0,
    unsupported: 0,
    total: findings.length,
    required: findings.filter((finding) => finding.required).length,
  };
  for (const finding of findings) summary[finding.status] += 1;

  const requiredFindings = findings.filter((finding) => finding.required);
  const viability = requiredFindings.some(
    (finding) => finding.status === "unsupported",
  )
    ? "blocked"
    : requiredFindings.some((finding) => finding.status === "partial")
      ? "degraded"
      : "compatible";

  return {
    target: profile.id,
    profile: profile.label,
    viability,
    summary,
    apiPaths: [...apiPathSources.keys()].sort(),
    findings,
    limitations: [
      "Static analysis cannot prove runtime reachability or whether a feature-detected API is optional.",
      "Computed property names and aliases that are reassigned dynamically may require manual review.",
    ],
  };
}

module.exports = {
  CAPABILITY_PROFILES,
  CAPABILITY_STATUSES,
  analyzeCapabilities,
  annotateMissingWebAccessibleResources,
  collectApiPaths,
  resolveApiCapability,
};
