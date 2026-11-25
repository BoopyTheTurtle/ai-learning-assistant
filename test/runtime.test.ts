import { afterEach, describe, expect, test, vi } from "vitest";
import { baseUrlFromEnv, contactEmailFromEnv } from "../src/server/runtime.ts";

// What the deployment must provide, read from the environment.

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the site's address", () => {
  test("production refuses one that is not https: links and cookies would travel in clear", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("BASE_URL", "http://assistant.example");

    expect(() => baseUrlFromEnv()).toThrow("BASE_URL");
  });

  test("production takes an https address, without its final slash", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("BASE_URL", "https://assistant.example/");

    expect(baseUrlFromEnv()).toBe("https://assistant.example");
  });

  test("development may run on http", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("BASE_URL", "http://localhost:3000");

    expect(baseUrlFromEnv()).toBe("http://localhost:3000");
  });
});

describe("the contact address", () => {
  test("production refuses to start without one", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CONTACT_EMAIL", "");

    expect(() => contactEmailFromEnv()).toThrow("CONTACT_EMAIL");
  });

  test("production refuses one that is not an address", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CONTACT_EMAIL", "pas une adresse");

    expect(() => contactEmailFromEnv()).toThrow("CONTACT_EMAIL");
  });

  test("the address given is used, trimmed and lower-cased", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CONTACT_EMAIL", " Contact@Association.example ");

    expect(contactEmailFromEnv()).toBe("contact@association.example");
  });

  test("in development a placeholder that receives nothing stands in", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("CONTACT_EMAIL", "");

    expect(contactEmailFromEnv()).toBe("contact@exemple.invalid");
  });
});
