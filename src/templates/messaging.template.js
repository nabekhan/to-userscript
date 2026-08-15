// -- Messaging implementation

const TO_USERSCRIPT_EVENT_BUSES = new Map();
let TO_USERSCRIPT_IFRAME_BRIDGE = null;

function _getToUserscriptChannelToken() {
  if (
    typeof TO_USERSCRIPT_CHANNEL_TOKEN === "string" &&
    TO_USERSCRIPT_CHANNEL_TOKEN.length >= 32
  ) {
    return TO_USERSCRIPT_CHANNEL_TOKEN;
  }
  throw new Error("A secure to-userscript channel token was not initialized");
}

// The sandboxed popup/options document has an opaque origin, so its only safe
// privileged transport is a MessagePort transferred by the trusted parent
// runtime. The host page can enumerate frames and can send messages that appear
// to come from `window.parent`; possession of a per-modal handoff secret is
// therefore required for the one-time port handoff. A separate per-run child
// authentication token is then sent over the port, so a page that navigates the
// iframe cannot turn an intercepted handoff into privileged access. Application
// traffic stays on the transferred port.
function _getToUserscriptIframeBridge() {
  if (TO_USERSCRIPT_IFRAME_BRIDGE) return TO_USERSCRIPT_IFRAME_BRIDGE;

  const listeners = new Set();
  const pendingMessages = [];
  let port = null;
  let closed = false;

  const dispatch = (event) => {
    const bridgeEvent = {
      data: event.data,
      origin: "null",
      source: TO_USERSCRIPT_IFRAME_BRIDGE,
    };
    for (const listener of [...listeners]) {
      try {
        listener(bridgeEvent);
      } catch (error) {
        _error("Iframe bridge listener failed:", error);
      }
    }
  };

  const handlePortMessage = (event) => dispatch(event);
  const handleInitialization = (event) => {
    const message = event.data;
    const receivedPort = event.ports?.[0];
    const accepted =
      !closed &&
      !port &&
      event.source === window.parent &&
      message &&
      message.__toUserscriptBridgeInit === true &&
      typeof TO_USERSCRIPT_BRIDGE_HANDSHAKE_TOKEN === "string" &&
      message.handshakeToken === TO_USERSCRIPT_BRIDGE_HANDSHAKE_TOKEN &&
      receivedPort &&
      typeof receivedPort.postMessage === "function";
    if (!accepted) {
      if (
        message?.__toUserscriptBridgeInit === true &&
        receivedPort &&
        typeof receivedPort.close === "function"
      ) {
        receivedPort.close();
      }
      return;
    }

    port = receivedPort;
    window.removeEventListener("message", handleInitialization);
    port.addEventListener("message", handlePortMessage);
    port.start?.();
    port.postMessage({
      __toUserscriptBridgeReady: true,
      channelToken: _getToUserscriptChannelToken(),
    });

    const queued = pendingMessages.splice(0);
    for (const entry of queued) {
      try {
        port.postMessage(entry.message, entry.transfer);
      } catch (error) {
        _error("Failed to flush an iframe bridge message:", error);
      }
    }
  };

  window.addEventListener("message", handleInitialization);

  TO_USERSCRIPT_IFRAME_BRIDGE = Object.freeze({
    addEventListener(type, listener) {
      if (type !== "message" || typeof listener !== "function") return;
      listeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type !== "message") return;
      listeners.delete(listener);
    },
    postMessage(message, transfer = []) {
      if (closed) throw new Error("The iframe bridge is closed");
      if (port) {
        port.postMessage(message, transfer);
      } else {
        pendingMessages.push({ message, transfer });
      }
    },
    close() {
      if (closed) return;
      closed = true;
      pendingMessages.length = 0;
      listeners.clear();
      window.removeEventListener("message", handleInitialization);
      if (port) {
        port.removeEventListener("message", handlePortMessage);
        port.close();
        port = null;
      }
    },
  });
  return TO_USERSCRIPT_IFRAME_BRIDGE;
}

function createEventBus(
  scopeId,
  type = "page",
  { channelToken = _getToUserscriptChannelToken(), parentWindow = null } = {},
) {
  if (!scopeId) throw new Error("createEventBus requires a scopeId");
  if (type !== "page" && type !== "iframe") {
    throw new Error(`Unsupported event-bus type: ${type}`);
  }

  const handlers = new Map();
  const trustedChildren = new Set();
  const trustedPorts = new Map();
  const iframeBridge =
    type === "iframe" ? _getToUserscriptIframeBridge() : null;
  const expectedParent = iframeBridge || parentWindow || window.parent;

  function dispatch(event, payload, metadata) {
    const listeners = handlers.get(event);
    if (!listeners) return;
    for (const listener of [...listeners]) {
      try {
        listener(payload, metadata);
      } catch (error) {
        _error("Event-bus listener failed:", error);
      }
    }
  }

  function isTrustedMessage(event, message) {
    if (
      !message ||
      message.__toUserscriptEventBus !== true ||
      message.scopeId !== scopeId ||
      message.channelToken !== channelToken
    ) {
      return false;
    }

    if (type === "iframe") {
      return event.source === expectedParent;
    }
    return trustedChildren.has(event.source);
  }

  function handleIncoming(event) {
    const message = event.data;
    if (!isTrustedMessage(event, message)) return;
    dispatch(message.event, message.payload, {
      origin: event.origin,
      source: event.source,
    });
  }

  if (type === "iframe") {
    iframeBridge.addEventListener("message", handleIncoming);
  } else {
    window.addEventListener("message", handleIncoming);
  }

  function emitTo(targetWindow, event, payload) {
    if (!targetWindow || typeof targetWindow.postMessage !== "function") return;
    const message = {
      __toUserscriptEventBus: true,
      scopeId,
      channelToken,
      event,
      payload,
    };
    if (targetWindow === iframeBridge || trustedPorts.has(targetWindow)) {
      targetWindow.postMessage(message);
    } else {
      targetWindow.postMessage(message, "*");
    }
  }

  function addTrustedPort(port) {
    if (type !== "page") {
      throw new Error("Only the page event bus can register child ports");
    }
    if (
      !port ||
      typeof port.postMessage !== "function" ||
      typeof port.addEventListener !== "function"
    ) {
      throw new TypeError("A child MessagePort is required");
    }
    if (trustedPorts.has(port)) return;

    const listener = (event) => {
      const message = event.data;
      if (
        !message ||
        message.__toUserscriptEventBus !== true ||
        message.scopeId !== scopeId ||
        message.channelToken !== channelToken
      ) {
        return;
      }
      dispatch(message.event, message.payload, {
        origin: "null",
        source: port,
      });
    };
    trustedPorts.set(port, listener);
    port.addEventListener("message", listener);
    port.start?.();
  }

  function removeTrustedPort(port) {
    const listener = trustedPorts.get(port);
    if (!listener) return;
    port.removeEventListener("message", listener);
    trustedPorts.delete(port);
  }

  return {
    on(event, listener) {
      const listeners = handlers.get(event) || new Set();
      listeners.add(listener);
      handlers.set(event, listeners);
    },
    off(event, listener) {
      const listeners = handlers.get(event);
      if (!listeners) return;
      listeners.delete(listener);
      if (listeners.size === 0) handlers.delete(event);
    },
    emit(event, payload, { to } = {}) {
      if (to) {
        if (to === window) {
          dispatch(event, payload, { origin: location.origin, source: window });
        } else if (
          (type === "page" &&
            (trustedChildren.has(to) || trustedPorts.has(to))) ||
          (type === "iframe" && to === expectedParent)
        ) {
          emitTo(to, event, payload);
        }
        return;
      }

      dispatch(event, payload, { origin: location.origin, source: window });
      if (type === "page") {
        for (const child of [...trustedChildren]) emitTo(child, event, payload);
        for (const port of trustedPorts.keys()) emitTo(port, event, payload);
      } else {
        emitTo(expectedParent, event, payload);
      }
    },
    addTrustedChild(childWindow) {
      if (type !== "page") {
        throw new Error("Only the page event bus can register child windows");
      }
      if (!childWindow || typeof childWindow.postMessage !== "function") {
        throw new TypeError("A child WindowProxy is required");
      }
      trustedChildren.add(childWindow);
    },
    removeTrustedChild(childWindow) {
      trustedChildren.delete(childWindow);
    },
    addTrustedPort,
    removeTrustedPort,
    acceptsSource(source) {
      return type === "page"
        ? trustedChildren.has(source) || trustedPorts.has(source)
        : source === expectedParent;
    },
    destroy() {
      if (type === "iframe") {
        iframeBridge.removeEventListener("message", handleIncoming);
      } else {
        window.removeEventListener("message", handleIncoming);
      }
      handlers.clear();
      trustedChildren.clear();
      for (const port of [...trustedPorts.keys()]) removeTrustedPort(port);
    },
  };
}
function createRuntime(
  type = "background",
  bus,
  { extensionId = "converted-extension", tabId = 1, url = "" } = {},
) {
  const runtimeContextId = `${type}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
  let nextId = 1;
  const pending = {};
  const msgListeners = [];

  let nextPortId = 1;
  const ports = {};
  const onConnectListeners = [];

  function looksLikeOptions(value) {
    if (value === null) return true;
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return false;
    }
    return Object.keys(value).every((key) => key === "includeTlsChannelId");
  }

  function parseArgs(args) {
    let target, message, options, callback;
    const arr = [...args];
    if (arr.length && typeof arr[arr.length - 1] === "function") {
      callback = arr.pop();
    }
    if (arr.length === 0 || arr.length > 3) {
      throw new TypeError("runtime.sendMessage received invalid arguments");
    }

    if (arr.length === 1) {
      [message] = arr;
    } else if (arr.length === 2) {
      if (typeof arr[0] === "string" && !looksLikeOptions(arr[1])) {
        [target, message] = arr;
      } else {
        [message, options] = arr;
      }
    } else {
      [target, message, options] = arr;
    }

    if (target !== undefined && typeof target !== "string") {
      throw new TypeError("runtime.sendMessage extension ID must be a string");
    }
    if (options !== undefined && !looksLikeOptions(options)) {
      throw new TypeError("runtime.sendMessage options are invalid");
    }
    return { target, message, options, callback };
  }

  if (type === "background") {
    bus.on("__REQUEST__", ({ id, message, senderContextId }, { source }) => {
      let responded = false,
        isAsync = false;
      function sendResponse(resp, error) {
        if (responded) return;
        responded = true;
        // Target the response directly back to the window that sent the request.
        bus.emit(
          "__RESPONSE__",
          {
            id,
            response: resp,
            error,
            recipientContextId: senderContextId,
          },
          { to: source },
        );
      }

      const sender = {
        id: extensionId,
        url,
        tab: { id: tabId, url },
      };
      for (const listener of [...msgListeners]) {
        try {
          const result = listener(message, sender, sendResponse);
          if (result === true) {
            isAsync = true;
          } else if (result && typeof result.then === "function") {
            isAsync = true;
            Promise.resolve(result).then(
              (value) => sendResponse(value),
              (error) =>
                sendResponse(undefined, {
                  name: error?.name || "Error",
                  message: error?.message || String(error),
                }),
            );
          } else if (result !== undefined) {
            sendResponse(result);
          }
        } catch (error) {
          sendResponse(undefined, {
            name: error?.name || "Error",
            message: error?.message || String(error),
          });
        }
        if (responded) break;
      }

      if (!responded && !isAsync) sendResponse(undefined);
    });
  }

  bus.on("__RESPONSE__", ({ id, response, error, recipientContextId }) => {
    if (recipientContextId !== runtimeContextId) return;
    const entry = pending[id];
    if (!entry) return;
    clearTimeout(entry.timeout);
    delete pending[id];
    if (error) {
      const responseError = new Error(
        error.message || "Runtime message failed",
      );
      responseError.name = error.name || "Error";
      entry.reject(responseError);
      return;
    }
    entry.resolve(response);
  });

  function sendMessage(...args) {
    if (type === "background") {
      throw new Error(
        "Background-originated runtime.sendMessage is unsupported in the page-scoped runtime",
      );
    }
    const { target, message, callback } = parseArgs(args);
    if (target !== undefined && target !== extensionId) {
      throw new Error(`External extension messaging is unsupported: ${target}`);
    }
    const id = nextId++;
    const promise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        delete pending[id];
        reject(new Error("runtime.sendMessage timed out"));
      }, 15000);
      pending[id] = { resolve, reject, timeout };
      bus.emit("__REQUEST__", {
        id,
        message,
        target,
        senderContextId: runtimeContextId,
      });
    });
    if (callback) {
      promise.then(
        (response) => callback(response),
        (error) => {
          _error("runtime.sendMessage failed:", error);
          callback(undefined);
        },
      );
    }
    return promise;
  }

  bus.on("__PORT_CONNECT__", ({ portId, name }, { source }) => {
    if (type !== "background") return;
    const backgroundPort = makePort("background", portId, name, source);
    ports[portId] = backgroundPort;

    onConnectListeners.forEach((fn) => fn(backgroundPort));

    // send back a CONNECT_ACK so the client can
    // start listening on its end:
    bus.emit("__PORT_CONNECT_ACK__", { portId, name }, { to: source });
  });

  // Clients handle the ACK and finalize their Port object by learning the remote window.
  bus.on("__PORT_CONNECT_ACK__", ({ portId, name }, { source }) => {
    if (type === "background") return; // ignore
    const p = ports[portId];
    if (!p) return;
    // Call the port's internal finalize method to complete the handshake
    if (p._finalize) {
      p._finalize(source);
    }
  });

  // Any port message travels via "__PORT_MESSAGE__"
  bus.on("__PORT_MESSAGE__", (envelope, { source }) => {
    const { portId } = envelope;
    const p = ports[portId];
    if (!p) return;
    p._receive(envelope, source);
  });

  // Any port disconnect:
  bus.on("__PORT_DISCONNECT__", ({ portId }) => {
    const p = ports[portId];
    if (!p) return;
    p._disconnect();
    delete ports[portId];
  });

  // Refactored makePort to correctly manage internal state and the connection handshake.
  function makePort(side, portId, name, remoteWindow) {
    let onMessageHandlers = [];
    let onDisconnectHandlers = [];
    let buffer = [];
    // Unique instance ID for this port instance
    const instanceId = Math.random().toString(36).slice(2) + Date.now();
    // These state variables are part of the closure and are updated by _finalize
    let _ready = side === "background";

    function _drainBuffer() {
      buffer.forEach((m) => _post(m));
      buffer = [];
    }

    function _post(msg) {
      // Always use the 'to' parameter for port messages, making them directional.
      // Include senderInstanceId
      bus.emit(
        "__PORT_MESSAGE__",
        { portId, msg, senderInstanceId: instanceId },
        { to: remoteWindow },
      );
    }

    function postMessage(msg) {
      if (!_ready) {
        buffer.push(msg);
      } else {
        _post(msg);
      }
    }

    function _receive(envelope, source) {
      // envelope: { msg, senderInstanceId }
      if (envelope.senderInstanceId === instanceId) return; // Don't dispatch to self
      onMessageHandlers.forEach((fn) =>
        fn(envelope.msg, { id: extensionId, tab: { id: tabId, url } }),
      );
    }

    function disconnect() {
      // Also use the 'to' parameter for disconnect messages
      bus.emit("__PORT_DISCONNECT__", { portId }, { to: remoteWindow });
      _disconnect();
      delete ports[portId];
    }

    function _disconnect() {
      onDisconnectHandlers.forEach((fn) => fn());
      onMessageHandlers = [];
      onDisconnectHandlers = [];
    }

    // This function is called on the client port when the ACK is received from background.
    // It updates the port's state, completing the connection.
    function _finalize(win) {
      remoteWindow = win; // <-- This is the crucial part: learn the destination
      _ready = true;
      _drainBuffer();
    }

    return {
      name,
      sender: {
        id: extensionId,
        url,
        tab: { id: tabId, url },
      },
      onMessage: {
        addListener(fn) {
          onMessageHandlers.push(fn);
        },
        removeListener(fn) {
          onMessageHandlers = onMessageHandlers.filter((x) => x !== fn);
        },
        hasListener(fn) {
          return onMessageHandlers.includes(fn);
        },
      },
      onDisconnect: {
        addListener(fn) {
          onDisconnectHandlers.push(fn);
        },
        removeListener(fn) {
          onDisconnectHandlers = onDisconnectHandlers.filter((x) => x !== fn);
        },
        hasListener(fn) {
          return onDisconnectHandlers.includes(fn);
        },
      },
      postMessage,
      disconnect,
      // Internal methods used by the runtime
      _receive,
      _disconnect,
      _finalize, // Expose the finalizer for the ACK handler
    };
  }

  function connect(extensionIdOrInfo = {}, suppliedConnectInfo) {
    const target =
      typeof extensionIdOrInfo === "string" ? extensionIdOrInfo : undefined;
    const connectInfo = target ? suppliedConnectInfo || {} : extensionIdOrInfo;
    if (target !== undefined && target !== extensionId) {
      throw new Error(`External extension messaging is unsupported: ${target}`);
    }
    if (!connectInfo || typeof connectInfo !== "object") {
      throw new TypeError("runtime.connect options must be an object");
    }
    if (type === "background") {
      throw new Error("Background must use onConnect, not connect()");
    }
    const name = connectInfo.name || "";
    const portId = `${runtimeContextId}:${nextPortId++}`;
    // create the client side port
    // remoteWindow is initially null; it will be set by _finalize upon ACK.
    const clientPort = makePort("client", portId, name, null);
    ports[portId] = clientPort;

    // fire the connect event across the bus
    bus.emit("__PORT_CONNECT__", { portId, name });
    return clientPort;
  }

  function onConnect(fn) {
    if (type !== "background") {
      throw new Error("connect event only fires in background");
    }
    onConnectListeners.push(fn);
  }

  return {
    // rpc:
    sendMessage,
    onMessage: {
      addListener(fn) {
        msgListeners.push(fn);
      },
      removeListener(fn) {
        const i = msgListeners.indexOf(fn);
        if (i >= 0) msgListeners.splice(i, 1);
      },
      hasListener(fn) {
        return msgListeners.includes(fn);
      },
    },

    // port API:
    connect,
    onConnect: {
      addListener(fn) {
        onConnect(fn);
      },
      removeListener(fn) {
        const i = onConnectListeners.indexOf(fn);
        if (i >= 0) onConnectListeners.splice(i, 1);
      },
      hasListener(fn) {
        return onConnectListeners.includes(fn);
      },
    },
  };
}
