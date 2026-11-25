import { expect, test } from "@playwright/test";

// What the uptime check and the deploy script read: the status, a word per
// part, and a response no cache keeps. No session is needed.

test("the health route answers 200 while the database and the maths checker answer", async ({
  request,
}) => {
  const response = await request.get("/api/sante");

  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toBe("no-store");
  expect(await response.json()).toEqual({ database: "ok", mathsChecker: "ok" });
});
