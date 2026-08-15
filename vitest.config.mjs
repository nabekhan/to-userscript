import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.js"],
    globals: true,
    restoreMocks: true,
    clearMocks: true,
    testTimeout: 10_000,
  },
});
