import { afterEach, describe, expect, test, vi } from "vitest";
import { contactEmailFromEnv } from "../src/server/runtime.ts";

// What the deployment must provide, read from the environment.

afterEach(() => {
  vi.unstubAllEnvs();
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
