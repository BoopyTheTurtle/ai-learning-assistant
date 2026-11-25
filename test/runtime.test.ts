import { afterEach, describe, expect, test, vi } from "vitest";
import {
  baseUrlFromEnv,
  contactEmailFromEnv,
  emailFromEnv,
  mathsCheckerSecretFromEnv,
  publisherFromEnv,
} from "../src/server/runtime.ts";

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

describe("email through Brevo", () => {
  const brevo = (key: string, from: string) => {
    vi.stubEnv("EMAIL_TRANSPORT", "brevo");
    vi.stubEnv("BREVO_API_KEY", key);
    vi.stubEnv("EMAIL_FROM", from);
  };

  test("it refuses to start without the key", () => {
    brevo("", "no-reply@ecoleonline.fr");

    expect(() => emailFromEnv()).toThrow("BREVO_API_KEY");
  });

  test("it refuses to start without a sender address", () => {
    brevo("xkeysib-secret", "");

    expect(() => emailFromEnv()).toThrow("EMAIL_FROM");
  });

  test("it refuses a sender that is not an address", () => {
    brevo("xkeysib-secret", "École Online");

    expect(() => emailFromEnv()).toThrow("EMAIL_FROM");
  });

  test("with both, production gets a sender", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CONTACT_EMAIL", "contact@ecoleonline.fr");
    brevo("xkeysib-secret", "no-reply@ecoleonline.fr");

    expect(typeof emailFromEnv().send).toBe("function");
  });
});

describe("the maths checker's secret", () => {
  test("production refuses to start without one", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MATHS_CHECKER_SECRET", "");

    expect(() => mathsCheckerSecretFromEnv()).toThrow("MATHS_CHECKER_SECRET");
  });

  test("the secret given is used", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MATHS_CHECKER_SECRET", "a-long-shared-secret");

    expect(mathsCheckerSecretFromEnv()).toBe("a-long-shared-secret");
  });

  test("development starts without one", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("MATHS_CHECKER_SECRET", "");

    expect(mathsCheckerSecretFromEnv()).toBeUndefined();
  });
});

describe("the publisher named on the legal notice", () => {
  const publisher = {
    PUBLISHER_NAME: "Association École Online",
    PUBLISHER_ADDRESS: "1 rue de l'Exemple, 75001 Paris",
    PUBLISHER_PHONE: "01 23 45 67 89",
    PUBLISHER_REGISTRATION: "RNA W751234567",
    PUBLICATION_DIRECTOR: "Camille Exemple",
  };

  test.each(Object.keys(publisher))("production refuses a legal notice without %s", (name) => {
    vi.stubEnv("NODE_ENV", "production");
    for (const [key, value] of Object.entries(publisher)) vi.stubEnv(key, value);
    vi.stubEnv(name, "");

    expect(() => publisherFromEnv()).toThrow(name);
  });

  test("production takes the publisher given", () => {
    vi.stubEnv("NODE_ENV", "production");
    for (const [key, value] of Object.entries(publisher)) vi.stubEnv(key, value);

    expect(publisherFromEnv()).toEqual({
      name: "Association École Online",
      address: "1 rue de l'Exemple, 75001 Paris",
      phone: "01 23 45 67 89",
      registration: "RNA W751234567",
      director: "Camille Exemple",
      placeholder: false,
    });
  });

  test("in development a marked placeholder stands in", () => {
    vi.stubEnv("NODE_ENV", "development");
    for (const key of Object.keys(publisher)) vi.stubEnv(key, "");

    expect(publisherFromEnv()).toMatchObject({ placeholder: true });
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
