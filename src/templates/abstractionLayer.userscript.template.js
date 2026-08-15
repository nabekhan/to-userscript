// --- Abstraction Layer: Userscript Target

function _getGmMethod(modernName) {
  if (typeof GM !== "undefined" && GM && typeof GM[modernName] === "function") {
    return GM[modernName].bind(GM);
  }
  return null;
}

async function _callGm(modernName, args) {
  const method = _getGmMethod(modernName);
  if (!method) {
    throw new Error(`Required userscript API is unavailable: GM.${modernName}`);
  }
  return method(...args);
}

async function _storageSet(items) {
  try {
    for (const key in items) {
      if (items.hasOwnProperty(key)) {
        await _callGm("setValue", [key, items[key]]);
      }
    }
    return Promise.resolve();
  } catch (e) {
    _error("GM.setValue error:", e);
    return Promise.reject(e);
  }
}

async function _storageGet(keys) {
  if (keys === undefined) {
    keys = null;
  }
  try {
    const results = {};
    let keyList = [];
    const defaults =
      typeof keys === "object" && keys !== null && !Array.isArray(keys)
        ? keys
        : {};
    const existingKeys = new Set(await _callGm("listValues", []));

    if (keys === null) {
      keyList = [...existingKeys];
    } else if (typeof keys === "string") {
      keyList = [keys];
    } else if (Array.isArray(keys)) {
      keyList = keys;
    } else if (typeof keys === "object" && keys !== null) {
      keyList = Object.keys(keys);
    } else {
      _error("_storageGet error: Invalid keys format", keys);
      return Promise.reject(new Error("Invalid keys format for get"));
    }

    for (const key of keyList) {
      if (existingKeys.has(key)) {
        results[key] = await _callGm("getValue", [key]);
      } else if (Object.prototype.hasOwnProperty.call(defaults, key)) {
        results[key] = defaults[key];
      }
    }

    return results;
  } catch (e) {
    _error("GM.getValue/GM.listValues error:", e);
    return Promise.reject(e);
  }
}

async function _storageRemove(keysToRemove) {
  try {
    let keyList = [];
    if (typeof keysToRemove === "string") {
      keyList = [keysToRemove];
    } else if (Array.isArray(keysToRemove)) {
      keyList = keysToRemove;
    } else {
      _error("_storageRemove error: Invalid keys format", keysToRemove);
      return Promise.reject(new Error("Invalid keys format for remove"));
    }

    for (const key of keyList) {
      await _callGm("deleteValue", [key]);
    }
    return Promise.resolve();
  } catch (e) {
    _error("GM.deleteValue error:", e);
    return Promise.reject(e);
  }
}

async function _storageClear() {
  try {
    const keys = await _callGm("listValues", []);
    await Promise.all(keys.map((key) => _callGm("deleteValue", [key])));
    return Promise.resolve();
  } catch (e) {
    _error("GM.listValues/GM.deleteValue error during clear:", e);
    return Promise.reject(e);
  }
}

async function _addStyle(cssText) {
  return _callGm("addStyle", [String(cssText)]);
}

function _fetchAbortError() {
  return new DOMException("The operation was aborted", "AbortError");
}

function _fetchBodyToArrayBuffer(body) {
  if (body instanceof ArrayBuffer) return body.slice(0);
  if (ArrayBuffer.isView(body)) {
    return body.buffer.slice(
      body.byteOffset,
      body.byteOffset + body.byteLength,
    );
  }
  return new TextEncoder().encode(body == null ? "" : String(body)).buffer;
}

function _parseFetchHeaders(rawHeaders) {
  const headers = new Headers();
  String(rawHeaders || "")
    .trim()
    .split(/\r?\n/)
    .forEach((line) => {
      const match = line.match(/^([^:]+):\s*(.*)$/);
      if (match) headers.append(match[1], match[2]);
    });
  return headers;
}

function _decorateNativeFetchResponse(response, metadata) {
  const nativeClone = response.clone.bind(response);
  for (const [key, value] of Object.entries(metadata)) {
    try {
      Object.defineProperty(response, key, {
        configurable: true,
        enumerable: true,
        value,
      });
    } catch {
      // Response implementations may expose nonconfigurable metadata. Body,
      // status, headers, and consumption semantics remain native either way.
    }
  }
  try {
    Object.defineProperty(response, "clone", {
      configurable: true,
      value: () => _decorateNativeFetchResponse(nativeClone(), metadata),
    });
  } catch {
    // Retain the native clone when it cannot be wrapped.
  }
  return response;
}

function _buildFetchResponse(response, requestUrl) {
  const responseHeaders = _parseFetchHeaders(response.responseHeaders);
  const body = _fetchBodyToArrayBuffer(
    response.response !== undefined && response.response !== null
      ? response.response
      : response.responseText,
  );
  const responseUrl = response.finalUrl || response.responseURL || requestUrl;
  const metadata = {
    redirected: Boolean(responseUrl) && responseUrl !== requestUrl,
    type: "basic",
    url: responseUrl,
  };

  if (
    typeof Response === "function" &&
    response.status >= 200 &&
    response.status <= 599
  ) {
    const bodyless = [204, 205, 304].includes(response.status);
    const nativeResponse = new Response(bodyless ? null : body, {
      headers: responseHeaders,
      status: response.status,
      statusText: response.statusText || "",
    });
    return _decorateNativeFetchResponse(nativeResponse, metadata);
  }

  let bodyUsed = false;
  const consume = () => {
    if (bodyUsed) {
      return Promise.reject(new TypeError("Body has already been consumed"));
    }
    bodyUsed = true;
    return Promise.resolve(body.slice(0));
  };
  return {
    ok: response.status >= 200 && response.status < 300,
    status: response.status,
    statusText: response.statusText || "",
    ...metadata,
    headers: responseHeaders,
    get bodyUsed() {
      return bodyUsed;
    },
    arrayBuffer: () => consume(),
    text: () => consume().then((buffer) => new TextDecoder().decode(buffer)),
    json: () =>
      consume().then((buffer) => JSON.parse(new TextDecoder().decode(buffer))),
    blob: () =>
      consume().then(
        (buffer) =>
          new Blob([buffer], {
            type: responseHeaders.get("content-type") || "",
          }),
      ),
    clone() {
      if (bodyUsed) throw new TypeError("Cannot clone a consumed response");
      return _buildFetchResponse(
        { ...response, response: body.slice(0) },
        requestUrl,
      );
    },
  };
}

async function _normalizeFetchRequest(input, options) {
  if (typeof Request === "function") {
    const request = new Request(input, options);
    if (request.signal.aborted) throw _fetchAbortError();
    const method = request.method.toUpperCase();
    const data = ["GET", "HEAD"].includes(method)
      ? undefined
      : await request.clone().arrayBuffer();
    return {
      credentials: request.credentials,
      data,
      headers: Object.fromEntries(request.headers.entries()),
      method,
      signal: request.signal,
      url: request.url,
    };
  }

  const source =
    input && typeof input === "object" && !(input instanceof URL) ? input : {};
  const signal = options.signal || source.signal || null;
  if (signal?.aborted) throw _fetchAbortError();
  const headers = new Headers(
    options.headers !== undefined ? options.headers : source.headers || {},
  );
  return {
    credentials: options.credentials || source.credentials || "same-origin",
    data: options.body !== undefined ? options.body : source.body,
    headers: Object.fromEntries(headers.entries()),
    method: String(options.method || source.method || "GET").toUpperCase(),
    signal,
    url:
      typeof input === "string" || input instanceof URL
        ? String(input)
        : String(source.url),
  };
}

async function _fetch(input, options = {}) {
  let request;
  try {
    request = await _normalizeFetchRequest(input, options);
  } catch (error) {
    _error("_fetch request normalization error:", error);
    throw error;
  }

  return new Promise((resolve, reject) => {
    const requestMethod = _getGmMethod("xmlHttpRequest");
    if (!requestMethod) {
      reject(
        new Error("Required userscript API is unavailable: GM.xmlHttpRequest"),
      );
      return;
    }

    let requestHandle;
    let settled = false;
    let abortHandler = null;
    const settle = (callback, value) => {
      if (settled) return;
      settled = true;
      if (request.signal && abortHandler) {
        request.signal.removeEventListener("abort", abortHandler);
      }
      callback(value);
    };

    try {
      requestHandle = requestMethod({
        method: request.method,
        url: request.url,
        headers: request.headers,
        data: request.data,
        responseType: "arraybuffer",
        timeout: options.timeout || 0,
        anonymous: request.credentials === "omit",
        onload(response) {
          // Fetch resolves normally for HTTP error statuses such as 404 and 500.
          try {
            settle(resolve, _buildFetchResponse(response, request.url));
          } catch (error) {
            settle(reject, error);
          }
        },
        onerror(response) {
          settle(
            reject,
            new TypeError(
              `GM.xmlHttpRequest network error: ${
                response?.statusText || "Unknown Error"
              }`,
            ),
          );
        },
        onabort() {
          settle(reject, _fetchAbortError());
        },
        ontimeout() {
          settle(reject, new TypeError("GM.xmlHttpRequest timed out"));
        },
      });

      if (requestHandle && typeof requestHandle.catch === "function") {
        requestHandle.catch((error) => settle(reject, error));
      }

      if (request.signal) {
        abortHandler = () => {
          if (requestHandle && typeof requestHandle.abort === "function") {
            requestHandle.abort();
          }
          settle(reject, _fetchAbortError());
        };
        request.signal.addEventListener("abort", abortHandler, { once: true });
      }
    } catch (error) {
      _error("_fetch (GM.xmlHttpRequest) error:", error);
      settle(reject, error);
    }
  });
}

const _fallbackMenuCommands = new Map();
let _fallbackMenuHost = null;
let _fallbackMenuList = null;

function _ensureFallbackMenu() {
  if (_fallbackMenuHost?.isConnected) return;

  const host = document.createElement("div");
  const shadow = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = [
    ":host { all: initial; }",
    ".launcher { position: fixed; right: 12px; bottom: 12px;",
    "  z-index: 2147483645; border: 1px solid #777; border-radius: 8px;",
    "  padding: 7px 10px; color: CanvasText; background: Canvas;",
    "  font: 13px -apple-system, BlinkMacSystemFont, sans-serif;",
    "  cursor: pointer; box-shadow: 0 2px 10px rgba(0,0,0,.22); }",
    ".menu { position: fixed; right: 12px; bottom: 52px; z-index: 2147483645;",
    "  display: grid; min-width: 190px; padding: 5px; border: 1px solid #777;",
    "  border-radius: 9px; color: CanvasText; background: Canvas;",
    "  box-shadow: 0 6px 24px rgba(0,0,0,.25); }",
    ".menu[hidden] { display: none; }",
    ".menu button { border: 0; border-radius: 6px; padding: 8px 10px;",
    "  color: inherit; background: transparent; text-align: left;",
    "  font: 13px -apple-system, BlinkMacSystemFont, sans-serif; cursor: pointer; }",
    ".menu button:hover { background: color-mix(in srgb, CanvasText 10%, Canvas); }",
    "button:focus-visible { outline: 2px solid Highlight; outline-offset: 1px; }",
  ].join("\n");

  const launcher = document.createElement("button");
  launcher.type = "button";
  launcher.className = "launcher";
  launcher.textContent = SCRIPT_NAME;
  launcher.setAttribute("aria-label", SCRIPT_NAME + " actions");
  launcher.setAttribute("aria-expanded", "false");

  const list = document.createElement("div");
  list.className = "menu";
  list.hidden = true;
  list.setAttribute("role", "menu");

  launcher.addEventListener("click", () => {
    list.hidden = !list.hidden;
    launcher.setAttribute("aria-expanded", String(!list.hidden));
    if (!list.hidden) list.querySelector("button")?.focus();
  });
  shadow.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      list.hidden = true;
      launcher.setAttribute("aria-expanded", "false");
      launcher.focus();
    }
  });

  shadow.append(style, list, launcher);
  (document.documentElement || document.body).appendChild(host);
  _fallbackMenuHost = host;
  _fallbackMenuList = list;
}

function _renderFallbackMenuCommands() {
  _ensureFallbackMenu();
  _fallbackMenuList.replaceChildren();
  for (const [id, command] of _fallbackMenuCommands) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = command.name;
    button.setAttribute("role", "menuitem");
    button.dataset.commandId = id;
    button.addEventListener("click", () => {
      _fallbackMenuList.hidden = true;
      try {
        command.callback();
      } catch (error) {
        _error("In-page command failed:", error);
      }
    });
    _fallbackMenuList.appendChild(button);
  }
}

function _registerMenuCommand(name, callback) {
  if (typeof callback !== "function") {
    throw new TypeError("Menu command callback must be a function");
  }

  const id = "fallback-command-" + (_fallbackMenuCommands.size + 1);
  _fallbackMenuCommands.set(id, { name: String(name), callback });
  _renderFallbackMenuCommands();
  return id;
}
function _openTab(url, active) {
  const modernMethod = _getGmMethod("openInTab");
  if (modernMethod) {
    try {
      return modernMethod(url, !active);
    } catch (e) {
      _error("GM.openInTab failed:", e);
    }
  }

  _warn("Userscript tab API unavailable, using window.open as fallback.");
  return window.open(url, "_blank", "noopener");
}

async function _initStorage() {
  return Promise.resolve();
}
