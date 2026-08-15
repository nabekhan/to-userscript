const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { getRequiredGmGrants } = require("../../src/abstractionLayer");

const template = fs.readFileSync(
  path.join(
    __dirname,
    "../../src/templates/abstractionLayer.userscript.template.js",
  ),
  "utf8",
);

function loadAdapter(GM) {
  const context = vm.createContext({
    GM,
    URL,
    Headers,
    Request,
    Response,
    FormData,
    Blob,
    ArrayBuffer,
    TextEncoder,
    TextDecoder,
    DOMException,
    Promise,
    Map,
    Set,
    console,
    setTimeout,
    clearTimeout,
    _error: () => {},
    _warn: () => {},
    SCRIPT_NAME: "Fixture",
  });
  vm.runInContext(
    `${template}\nglobalThis.__adapter = { _storageSet, _storageGet, _storageRemove, _storageClear, _fetch };`,
    context,
  );
  return context.__adapter;
}

describe("quoid-compatible userscript adapter", () => {
  it("uses asynchronous GM.* storage and follows chrome.storage get forms", async () => {
    const values = new Map([["existing", 1]]);
    const adapter = loadAdapter({
      setValue: async (key, value) => values.set(key, value),
      getValue: async (key, fallback) =>
        values.has(key) ? values.get(key) : fallback,
      deleteValue: async (key) => values.delete(key),
      listValues: async () => [...values.keys()],
    });

    expect(await adapter._storageGet([])).toEqual({});
    expect(await adapter._storageGet("missing")).toEqual({});
    expect(
      await adapter._storageGet({ existing: 0, missing: "fallback" }),
    ).toEqual({ existing: 1, missing: "fallback" });

    await adapter._storageSet({ added: { nested: true } });
    expect(await adapter._storageGet(null)).toEqual({
      existing: 1,
      added: { nested: true },
    });

    await adapter._storageRemove(["existing"]);
    expect(await adapter._storageGet(null)).toEqual({
      added: { nested: true },
    });

    await adapter._storageClear();
    expect(await adapter._storageGet(null)).toEqual({});
  });

  it("provides fetch response semantics and resolves HTTP error statuses", async () => {
    const adapter = loadAdapter({
      xmlHttpRequest(details) {
        queueMicrotask(() =>
          details.onload({
            status: 404,
            statusText: "Not Found",
            finalUrl: "https://api.example/missing",
            responseHeaders:
              "Content-Type: application/json\r\nX-Test: yes\r\n",
            response: new TextEncoder().encode('{"missing":true}').buffer,
          }),
        );
        return { abort() {} };
      },
    });

    const response = await adapter._fetch("https://api.example/missing");

    expect(response).toBeInstanceOf(Response);
    expect(response.ok).toBe(false);
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("x-test")).toBe("yes");
    expect(await response.json()).toEqual({ missing: true });
    await expect(response.text()).rejects.toThrow(
      /already been (?:consumed|read)/i,
    );
  });

  it("normalizes Request inputs, bodies, headers, and credentials", async () => {
    let captured;
    const adapter = loadAdapter({
      xmlHttpRequest(details) {
        captured = details;
        queueMicrotask(() =>
          details.onload({
            status: 201,
            statusText: "Created",
            finalUrl: details.url,
            responseHeaders: "Content-Type: text/plain\r\n",
            response: new TextEncoder().encode("saved").buffer,
          }),
        );
        return { abort() {} };
      },
    });
    const request = new Request("https://api.example/items", {
      method: "POST",
      headers: { "X-Request": "yes" },
      body: "payload",
      credentials: "omit",
    });

    const response = await adapter._fetch(request);

    expect(captured.method).toBe("POST");
    expect(captured.headers["x-request"]).toBe("yes");
    expect(captured.anonymous).toBe(true);
    expect(new TextDecoder().decode(captured.data)).toBe("payload");
    expect(response).toBeInstanceOf(Response);
    expect(response.status).toBe(201);
    expect(await response.text()).toBe("saved");
  });

  it("serializes FormData through the native Request implementation", async () => {
    let captured;
    const adapter = loadAdapter({
      xmlHttpRequest(details) {
        captured = details;
        queueMicrotask(() =>
          details.onload({
            status: 204,
            statusText: "No Content",
            finalUrl: details.url,
            responseHeaders: "",
            response: new ArrayBuffer(0),
          }),
        );
        return { abort() {} };
      },
    });
    const body = new FormData();
    body.set("name", "fixture");

    const response = await adapter._fetch("https://api.example/form", {
      method: "POST",
      body,
    });

    expect(captured.headers["content-type"]).toMatch(
      /^multipart\/form-data; boundary=/,
    );
    expect(new TextDecoder().decode(captured.data)).toContain("fixture");
    expect(response).toBeInstanceOf(Response);
    expect(response.status).toBe(204);
  });

  it("does not issue a privileged request for an already-aborted fetch", async () => {
    const xmlHttpRequest = vi.fn();
    const adapter = loadAdapter({ xmlHttpRequest });
    const controller = new AbortController();
    controller.abort();

    await expect(
      adapter._fetch("https://api.example/aborted", {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(xmlHttpRequest).not.toHaveBeenCalled();
  });

  it("emits no GM grants when extension use has not been detected", () => {
    expect(getRequiredGmGrants("userscript")).toEqual([]);
  });
});
