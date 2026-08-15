// This is intentionally a narrow manager emulator. It exercises the async GM
// surface expected from Quoid/Userscripts 4.8, but it is not Quoid and does not
// turn Playwright WebKit into a real Safari integration test.
function installQuoid48ManagerEmulation() {
  const storageKey = "__to_userscript_quoid_4_8_emulated_values__";
  const nativeFetch = window.fetch.bind(window);

  window.addEventListener("message", (event) => {
    if (event.data?.__fixtureOptionsLoaded === true) {
      window.__fixtureOptionsMessage = {
        ...event.data,
        origin: event.origin,
      };
    }
  });

  const clone = (value) => {
    if (value === undefined) return undefined;
    return JSON.parse(JSON.stringify(value));
  };
  const readValues = () => {
    try {
      return JSON.parse(localStorage.getItem(storageKey) || "{}");
    } catch {
      return {};
    }
  };
  const writeValues = (values) => {
    localStorage.setItem(storageKey, JSON.stringify(values));
  };

  const GM = Object.freeze({
    async getValue(key, defaultValue) {
      const values = readValues();
      return Object.prototype.hasOwnProperty.call(values, key)
        ? clone(values[key])
        : clone(defaultValue);
    },
    async setValue(key, value) {
      const values = readValues();
      values[key] = clone(value);
      writeValues(values);
    },
    async deleteValue(key) {
      const values = readValues();
      delete values[key];
      writeValues(values);
    },
    async listValues() {
      return Object.keys(readValues());
    },
    async addStyle(cssText) {
      const style = document.createElement("style");
      style.textContent = String(cssText);
      (document.head || document.documentElement).appendChild(style);
      return style;
    },
    xmlHttpRequest(details) {
      const controller = new AbortController();
      nativeFetch(details.url, {
        method: details.method || "GET",
        headers: details.headers,
        body: details.data,
        credentials: details.anonymous ? "omit" : "same-origin",
        signal: controller.signal,
      })
        .then(async (response) => {
          const responseBody = await response.arrayBuffer();
          details.onload?.({
            status: response.status,
            statusText: response.statusText,
            finalUrl: response.url,
            response: responseBody,
            responseHeaders: Array.from(response.headers.entries())
              .map(([name, value]) => `${name}: ${value}`)
              .join("\r\n"),
          });
        })
        .catch((error) => {
          if (error?.name === "AbortError") details.onabort?.();
          else
            details.onerror?.({ statusText: error?.message || String(error) });
        });
      return { abort: () => controller.abort() };
    },
  });

  Object.defineProperty(globalThis, "GM", {
    configurable: true,
    value: GM,
  });
  Object.defineProperty(globalThis, "__QUOID_4_8_MANAGER_EMULATION__", {
    configurable: true,
    value: Object.freeze({
      emulated: true,
      manager: "Quoid/Userscripts",
      version: "4.8",
      realSafari: false,
    }),
  });
  Object.defineProperty(globalThis, "__runEmulatedUserscriptAtDocumentStart", {
    configurable: true,
    value(callback) {
      if (document.documentElement) {
        callback();
        return;
      }

      const observer = new MutationObserver(() => {
        if (!document.documentElement) return;
        observer.disconnect();
        callback();
      });
      observer.observe(document, { childList: true });
    },
  });
}

const quoid48ManagerEmulatorSource = `;(${installQuoid48ManagerEmulation.toString()})();`;

function buildManagerEmulatedInitScript(userscriptSource) {
  return `${quoid48ManagerEmulatorSource}
globalThis.__runEmulatedUserscriptAtDocumentStart(() => {
${userscriptSource}
});`;
}

module.exports = {
  buildManagerEmulatedInitScript,
  quoid48ManagerEmulatorSource,
};
