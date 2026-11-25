import { defineConfig } from "@playwright/test";

const port = 3100;

export default defineConfig({
  testDir: "e2e",
  // The spec files share one database, one outbox, and the admin account:
  // run them one after the other.
  workers: 1,
  use: { baseURL: `http://localhost:${port}` },
  projects: [
    // Opens sign-up, which is by invitation until an admin opens it.
    { name: "setup", testMatch: /\.setup\.ts$/ },
    { name: "e2e", testMatch: /\.spec\.ts$/, dependencies: ["setup"] },
  ],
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
      // Empty, so the dev script starts its own maths checker, on a port a
      // developer's running site does not use.
      MATHS_CHECKER_URL: "",
      MATHS_CHECKER_PORT: "8191",
      // The scripted model of development: the browser tests need no key.
      TUTOR_MODEL: "fake",
      ANTHROPIC_API_KEY: "",
      // The specs sign the admin in many times an hour; the server tests
      // cover the limits on emails.
      SEND_LIMITS: "off",
      MISTRAL_API_KEY: "",
    },
  },
});
