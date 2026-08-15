const {
  convertMatchPatternToRegExp,
  convertMatchPatternToRegExpString,
  escapeRegex,
} = require("../../src/utils");

const matches = (pattern, url) =>
  convertMatchPatternToRegExp(pattern).test(url);

it("escapes literal text for use in a regular expression", () => {
  const expression = new RegExp(`^${escapeRegex("a.b+c?")}$`);
  expect(expression.test("a.b+c?")).toBe(true);
  expect(expression.test("axbccc")).toBe(false);
});

describe("WebExtension match patterns", () => {
  describe("<all_urls>", () => {
    it.each([
      "http://example.com/",
      "https://example.com/path?query=yes#fragment",
      "ws://example.com/socket",
      "wss://example.com/socket",
      "ftp://example.com/file.txt",
      "file:///Users/example/file.txt",
      "data:text/plain,hello",
    ])("matches a supported URL: %s", (url) => {
      expect(matches("<all_urls>", url)).toBe(true);
    });

    it.each([
      "javascript:alert(1)",
      "about:blank",
      "blob:https://example.com/id",
      "resource://example/file",
      "nothttps://example.com/",
    ])("does not match an unsupported scheme: %s", (url) => {
      expect(matches("<all_urls>", url)).toBe(false);
    });
  });

  describe("schemes", () => {
    it("limits the wildcard scheme to HTTP and HTTPS", () => {
      const pattern = "*://example.com/*";

      expect(matches(pattern, "http://example.com/")).toBe(true);
      expect(matches(pattern, "https://example.com/path")).toBe(true);
      expect(matches(pattern, "ftp://example.com/path")).toBe(false);
      expect(matches(pattern, "file://example.com/path")).toBe(false);
      expect(matches(pattern, "ws://example.com/path")).toBe(false);
    });

    it("keeps scheme alternatives inside the start and end anchors", () => {
      const pattern = "*://example.com/*";

      expect(matches(pattern, "prefixhttps://example.com/")).toBe(false);
      expect(matches(pattern, "x-file://example.com/")).toBe(false);
      expect(matches(pattern, "ftp://unrelated.example/path")).toBe(false);
      expect(matches(pattern, "https://example.com/suffix\nanything")).toBe(
        false,
      );
    });

    it("supports explicit WebExtension network schemes", () => {
      expect(matches("wss://example.com/*", "wss://example.com/socket")).toBe(
        true,
      );
      expect(matches("ftp://example.com/*", "ftp://example.com/file")).toBe(
        true,
      );
      expect(matches("wss://example.com/*", "https://example.com/socket")).toBe(
        false,
      );
    });
  });

  describe("hosts", () => {
    it("matches an exact host, case-insensitively, on any port", () => {
      const pattern = "https://Example.COM/*";

      expect(matches(pattern, "https://example.com/")).toBe(true);
      expect(matches(pattern, "https://EXAMPLE.com:8443/path")).toBe(true);
      expect(matches(pattern, "https://sub.example.com/")).toBe(false);
      expect(matches(pattern, "https://example.com.evil.test/")).toBe(false);
      expect(matches(pattern, "https://notexample.com/")).toBe(false);
    });

    it("matches a wildcard host at the apex and at any subdomain depth", () => {
      const pattern = "https://*.example.com/*";

      expect(matches(pattern, "https://example.com/")).toBe(true);
      expect(matches(pattern, "https://www.example.com/")).toBe(true);
      expect(matches(pattern, "https://a.b.example.com:444/path")).toBe(true);
      expect(matches(pattern, "https://notexample.com/")).toBe(false);
      expect(matches(pattern, "https://example.com.evil.test/")).toBe(false);
    });

    it("supports any host without allowing an empty authority", () => {
      const pattern = "https://*/*";

      expect(matches(pattern, "https://example.com/")).toBe(true);
      expect(matches(pattern, "https://localhost:3000/path")).toBe(true);
      expect(matches(pattern, "https:///missing-host")).toBe(false);
    });

    it("respects an explicit port", () => {
      const pattern = "https://example.com:8443/*";

      expect(matches(pattern, "https://example.com:8443/path")).toBe(true);
      expect(matches(pattern, "https://example.com/path")).toBe(false);
      expect(matches(pattern, "https://example.com:8444/path")).toBe(false);
    });
  });

  describe("file URLs", () => {
    it("matches triple-slash file patterns", () => {
      const pattern = "file:///Users/example/*";

      expect(matches(pattern, "file:///Users/example/file.txt")).toBe(true);
      expect(matches(pattern, "file:///Users/example/a/b.txt#preview")).toBe(
        true,
      );
      expect(matches(pattern, "file:///Users/other/file.txt")).toBe(false);
      expect(
        matches(pattern, "https://example.com/Users/example/file.txt"),
      ).toBe(false);
    });

    it("supports the conventional all-file-URLs pattern", () => {
      expect(matches("file:///*", "file:///tmp/example.txt")).toBe(true);
      expect(matches("file:///*", "file:///Users/example/file.txt?raw=1")).toBe(
        true,
      );
    });
  });

  describe("paths, query strings, and fragments", () => {
    it("matches the path and query as one case-sensitive value", () => {
      const pattern = "https://example.com/Search?term=*";

      expect(
        matches(pattern, "https://example.com/Search?term=webextensions"),
      ).toBe(true);
      expect(
        matches(pattern, "https://example.com/Search?term=one&page=2"),
      ).toBe(true);
      expect(
        matches(pattern, "https://example.com/search?term=webextensions"),
      ).toBe(false);
      expect(matches(pattern, "https://example.com/Search")).toBe(false);
    });

    it("requires an exact path without a wildcard", () => {
      const pattern = "https://example.com/path";

      expect(matches(pattern, "https://example.com/path")).toBe(true);
      expect(matches(pattern, "https://example.com/path?query=yes")).toBe(
        false,
      );
      expect(matches(pattern, "https://example.com/path/child")).toBe(false);
    });

    it("ignores URL fragments instead of letting wildcards consume them", () => {
      expect(
        matches("https://example.com/path", "https://example.com/path#section"),
      ).toBe(true);
      expect(
        matches(
          "https://example.com/foo*bar",
          "https://example.com/foo/inside/bar#section",
        ),
      ).toBe(true);
      expect(
        matches("https://example.com/foo*bar", "https://example.com/foo#bar"),
      ).toBe(false);
    });

    it("escapes regex alternation and other path metacharacters", () => {
      const pattern = "https://example.com/a|b/(item)+.js";

      expect(matches(pattern, "https://example.com/a|b/(item)+.js")).toBe(true);
      expect(matches(pattern, "https://example.com/a")).toBe(false);
      expect(matches(pattern, "https://example.com/b/(item)+.js")).toBe(false);
    });
  });

  describe("invalid patterns", () => {
    it.each([
      null,
      undefined,
      "",
      "<all_url>",
      "resource://example.com/*",
      "http*://example.com/*",
      "https://example.com",
      "https:///missing-host",
      "https://foo.*.example.com/*",
      "https://*foo.example.com/*",
      "https://example.com:70000/*",
      "https://example.com/path#fragment",
      "file://*",
    ])("fails closed for %j", (pattern) => {
      const source = convertMatchPatternToRegExpString(pattern);

      expect(() => new RegExp(source)).not.toThrow();
      expect(new RegExp(source).test("https://example.com/path")).toBe(false);
      expect(
        convertMatchPatternToRegExp(pattern).test("file:///tmp/file"),
      ).toBe(false);
    });
  });
});
