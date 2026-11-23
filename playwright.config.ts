import { defineConfig } from "@playwright/test";

const port = 3100;

export default defineConfig({
  testDir: "e2e",
  use: { baseURL: `http://localhost:${port}` },
  webServer: {
    command: "npm run dev",
    url: `http://localhost:${port}`,
    timeout: 180_000,
    reuseExistingServer: false,
    env: {
      // Empty, so the dev script always uses its own e2e database.
      DATABASE_URL: "",
      BASE_URL: "",
      PORT: String(port),
      DEV_PG_DIR: ".data/e2e-pg",
      DEV_PG_PORT: "54330",
      EMAIL_TRANSPORT: "file",
      FIRST_ADMIN_EMAIL: "admin-e2e@example.test",
      EMAIL_OUTBOX_DIR: ".outbox/e2e",
    },
  },
});
