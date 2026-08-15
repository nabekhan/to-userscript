// --- Abstraction client for an opaque-origin sandboxed extension page
let nextRequestId = 1;
const pendingRequests = new Map();
const TO_USERSCRIPT_ABSTRACTION_BRIDGE = _getToUserscriptIframeBridge();

function sendAbstractionRequest(method, args = []) {
  return new Promise((resolve, reject) => {
    const requestId = nextRequestId++;
    const timeout = setTimeout(() => {
      pendingRequests.delete(requestId);
      reject(new Error(`Abstraction request timed out: ${method}`));
    }, 10000);

    pendingRequests.set(requestId, { resolve, reject, timeout });
    TO_USERSCRIPT_ABSTRACTION_BRIDGE.postMessage({
      __toUserscriptAbstraction: true,
      type: "request",
      channelToken: _getToUserscriptChannelToken(),
      requestId,
      method,
      args,
    });
  });
}

TO_USERSCRIPT_ABSTRACTION_BRIDGE.addEventListener("message", (event) => {
  const message = event.data;
  if (
    !message ||
    message.__toUserscriptAbstraction !== true ||
    message.type !== "response" ||
    message.channelToken !== _getToUserscriptChannelToken()
  ) {
    return;
  }

  const pending = pendingRequests.get(message.requestId);
  if (!pending) return;
  clearTimeout(pending.timeout);
  pendingRequests.delete(message.requestId);

  if (message.success) {
    pending.resolve(message.result);
  } else {
    const error = new Error(
      message.error?.message || "Abstraction request failed",
    );
    error.name = message.error?.name || "Error";
    pending.reject(error);
  }
});

async function _storageSet(items) {
  return sendAbstractionRequest("_storageSet", [items]);
}

async function _storageGet(keys) {
  return sendAbstractionRequest("_storageGet", [keys]);
}

async function _storageRemove(keysToRemove) {
  return sendAbstractionRequest("_storageRemove", [keysToRemove]);
}

async function _storageClear() {
  return sendAbstractionRequest("_storageClear");
}

function createBridgedFetchResponse(record) {
  if (!record?.__toUserscriptFetchResponse) {
    throw new TypeError("Invalid fetch response from abstraction bridge");
  }
  const bytes =
    record.body instanceof ArrayBuffer
      ? record.body
      : new Uint8Array(record.body || []).buffer;
  const headers = new Headers(record.headers || []);
  let bodyUsed = false;

  const consume = () => {
    if (bodyUsed) {
      return Promise.reject(new TypeError("Body has already been consumed"));
    }
    bodyUsed = true;
    return Promise.resolve(bytes.slice(0));
  };

  return {
    ok: record.status >= 200 && record.status < 300,
    status: record.status,
    statusText: record.statusText || "",
    url: record.url || "",
    redirected: Boolean(record.redirected),
    type: "basic",
    headers,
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
          new Blob([buffer], { type: headers.get("content-type") || "" }),
      ),
    clone() {
      if (bodyUsed) throw new TypeError("Cannot clone a consumed response");
      return createBridgedFetchResponse({ ...record, body: bytes.slice(0) });
    },
  };
}

async function _fetch(url, options) {
  if (options?.signal?.aborted) {
    throw new DOMException("The operation was aborted", "AbortError");
  }
  const safeOptions = options
    ? {
        ...options,
        signal: undefined,
        headers:
          options.headers instanceof Headers
            ? Object.fromEntries(options.headers.entries())
            : options.headers,
      }
    : undefined;
  const record = await sendAbstractionRequest("_fetch", [url, safeOptions]);
  return createBridgedFetchResponse(record);
}

function _registerMenuCommand() {
  throw new Error(
    "Menu commands are unavailable inside embedded extension pages",
  );
}

function _openTab(url, active) {
  return sendAbstractionRequest("_openTab", [url, active]);
}

async function _initStorage() {
  return sendAbstractionRequest("_initStorage");
}
