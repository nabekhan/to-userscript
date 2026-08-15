const fs = require("node:fs");
const path = require("node:path");

function loadMessagingRuntime() {
  const source = fs.readFileSync(
    path.join(__dirname, "../../src/templates/messaging.template.js"),
    "utf8",
  );
  const listeners = new Map();
  const fakeWindow = {
    parent: null,
    addEventListener(type, listener) {
      const entries = listeners.get(type) || new Set();
      entries.add(listener);
      listeners.set(type, entries);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    postMessage() {},
  };
  fakeWindow.parent = fakeWindow;

  const factory = new Function(
    "window",
    "location",
    "_error",
    "TO_USERSCRIPT_CHANNEL_TOKEN",
    `${source}\nreturn { createEventBus, createRuntime };`,
  );
  return factory(
    fakeWindow,
    { origin: "https://example.test" },
    () => {},
    "a".repeat(64),
  );
}

describe("runtime messaging", () => {
  it("round-trips a content message through the local pseudo-background", async () => {
    const { createEventBus, createRuntime } = loadMessagingRuntime();
    const bus = createEventBus("fixture", "page");
    const runtimeOptions = {
      extensionId: "fixture",
      tabId: 77,
      url: "https://example.test/",
    };
    const background = createRuntime("background", bus, runtimeOptions);
    const content = createRuntime("tab", bus, runtimeOptions);

    background.onMessage.addListener((message) => ({ echoed: message.value }));

    await expect(content.sendMessage({ value: 42 })).resolves.toEqual({
      echoed: 42,
    });
  });

  it("keeps colliding numeric request ids isolated by runtime context", async () => {
    const { createEventBus, createRuntime } = loadMessagingRuntime();
    const bus = createEventBus("fixture", "page");
    const background = createRuntime("background", bus, {
      extensionId: "fixture",
    });
    const first = createRuntime("tab", bus, { extensionId: "fixture" });
    const second = createRuntime("tab", bus, { extensionId: "fixture" });

    background.onMessage.addListener(async (message) => {
      await Promise.resolve();
      return message.client;
    });

    await expect(
      Promise.all([
        first.sendMessage({ client: "first" }),
        second.sendMessage({ client: "second" }),
      ]),
    ).resolves.toEqual(["first", "second"]);
  });

  it("supports the callback form without losing its promise response", async () => {
    const { createEventBus, createRuntime } = loadMessagingRuntime();
    const bus = createEventBus("fixture", "page");
    const background = createRuntime("background", bus, {
      extensionId: "fixture",
    });
    const content = createRuntime("tab", bus, { extensionId: "fixture" });
    const callback = vi.fn();

    background.onMessage.addListener((message) => message);
    const promise = content.sendMessage({ ok: true }, callback);

    await expect(promise).resolves.toEqual({ ok: true });
    expect(callback).toHaveBeenCalledOnce();
    expect(callback).toHaveBeenCalledWith({ ok: true });
  });

  it("preserves object messages in targeted calls and reports a stable sender", async () => {
    const { createEventBus, createRuntime } = loadMessagingRuntime();
    const bus = createEventBus("fixture", "page");
    const options = {
      extensionId: "fixture",
      tabId: 77,
      url: "https://example.test/thread",
    };
    const background = createRuntime("background", bus, options);
    const content = createRuntime("tab", bus, options);

    background.onMessage.addListener((message, sender) => ({
      message,
      sender,
    }));
    const response = await content.sendMessage("fixture", { value: 42 });

    expect(response).toEqual({
      message: { value: 42 },
      sender: {
        id: "fixture",
        url: "https://example.test/thread",
        tab: { id: 77, url: "https://example.test/thread" },
      },
    });
    expect(() => content.sendMessage("some-other-extension", "hello")).toThrow(
      /External extension messaging is unsupported/,
    );
  });

  it("fails background-originated messages instead of routing them back to background", () => {
    const { createEventBus, createRuntime } = loadMessagingRuntime();
    const bus = createEventBus("fixture", "page");
    const background = createRuntime("background", bus, {
      extensionId: "fixture",
    });
    const listener = vi.fn();
    background.onMessage.addListener(listener);

    expect(() => background.sendMessage({ direction: "outbound" })).toThrow(
      /Background-originated runtime\.sendMessage is unsupported/,
    );
    expect(listener).not.toHaveBeenCalled();
  });
});
