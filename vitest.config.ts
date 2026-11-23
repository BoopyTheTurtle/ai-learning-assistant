import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/global-setup.ts"],
    hookTimeout: 60_000,
    // Each worker holds Postgres connections; a few is plenty.
    maxWorkers: 4,
  },
});
