import { createHash, randomBytes } from "node:crypto";

/** A fresh, unguessable token for a link or a session. */
export const newToken = () => randomBytes(32).toString("base64url");

/** Tokens are stored hashed, so a database leak yields nothing usable. */
export const hashOf = (token: string) =>
  createHash("sha256").update(token).digest("hex");

/** Trimmed and lower-cased, or null when it cannot be an email address. */
export function normaliseEmail(input: string): string | null {
  const address = input.trim().toLowerCase();
  if (address.length > 254) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? address : null;
}
