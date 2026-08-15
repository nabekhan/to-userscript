// --- Privileged abstraction bridge for sandboxed extension pages
const TO_USERSCRIPT_ABSTRACTION_PORTS = new WeakMap();

function _registerToUserscriptAbstractionPort(port, channelToken) {
  if (
    !port ||
    typeof port.postMessage !== "function" ||
    typeof port.addEventListener !== "function"
  ) {
    throw new TypeError("A trusted iframe MessagePort is required");
  }
  if (typeof channelToken !== "string" || channelToken.length < 32) {
    throw new TypeError("A secure abstraction-bridge token is required");
  }
  if (TO_USERSCRIPT_ABSTRACTION_PORTS.has(port)) return;

  const listener = (event) =>
    _handleToUserscriptAbstractionMessage(port, channelToken, event.data);
  TO_USERSCRIPT_ABSTRACTION_PORTS.set(port, { channelToken, listener });
  port.addEventListener("message", listener);
  port.start?.();
}

function _unregisterToUserscriptAbstractionPort(port) {
  const registration = TO_USERSCRIPT_ABSTRACTION_PORTS.get(port);
  if (!registration) return;
  port.removeEventListener("message", registration.listener);
  TO_USERSCRIPT_ABSTRACTION_PORTS.delete(port);
}

async function serializeFetchResponse(response) {
  const body = await response.arrayBuffer();
  return {
    __toUserscriptFetchResponse: true,
    status: response.status,
    statusText: response.statusText,
    url: response.url,
    redirected: response.redirected,
    headers: Array.from(response.headers.entries()),
    body,
  };
}

async function invoke(method, args) {
  switch (method) {
    case "_storageSet":
      return _storageSet(args[0]);
    case "_storageGet":
      return _storageGet(args[0]);
    case "_storageRemove":
      return _storageRemove(args[0]);
    case "_storageClear":
      return _storageClear();
    case "_fetch":
      return serializeFetchResponse(await _fetch(args[0], args[1]));
    case "_openTab":
      return _openTab(args[0], args[1]);
    case "_initStorage":
      return _initStorage();
    case "_registerMenuCommand":
      throw new Error(
        "Menu-command callbacks cannot cross the sandboxed iframe bridge",
      );
    default:
      throw new Error(`Unknown abstraction method: ${method}`);
  }
}

async function _handleToUserscriptAbstractionMessage(
  port,
  channelToken,
  message,
) {
  if (
    !message ||
    message.__toUserscriptAbstraction !== true ||
    message.type !== "request" ||
    message.channelToken !== channelToken
  ) {
    return;
  }

  const requestId = message.requestId;
  if (
    (typeof requestId !== "number" && typeof requestId !== "string") ||
    typeof message.method !== "string" ||
    !Array.isArray(message.args)
  ) {
    return;
  }

  const response = {
    __toUserscriptAbstraction: true,
    type: "response",
    channelToken: message.channelToken,
    requestId,
    success: false,
  };
  const transfer = [];

  try {
    response.result = await invoke(message.method, message.args);
    response.success = true;
    if (response.result?.__toUserscriptFetchResponse) {
      transfer.push(response.result.body);
    }
  } catch (error) {
    response.error = {
      name: error?.name || "Error",
      message: error?.message || String(error),
    };
  }

  try {
    port.postMessage(response, transfer);
  } catch (error) {
    _error("Failed to send abstraction response:", error);
  }
}
