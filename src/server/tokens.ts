import { createHash, randomBytes } from "node:crypto";

/** A fresh, unguessable token for a link or a session. */
export const newToken = () => randomBytes(32).toString("base64url");

/** Tokens are stored hashed, so a database leak yields nothing usable. */
export const hashOf = (token: string) =>
  createHash("sha256").update(token).digest("hex");

/**
 * One form for the addresses that reach the same mailbox, as far as can be
 * told: a normalised address without its `+tag`, and for Gmail without the
 * dots of its local part, under one domain. For comparing and counting only:
 * the address stored and written to is the one given.
 */
export function canonicalEmail(address: string): string {
  const at = address.lastIndexOf("@");
  let local = address.slice(0, at);
  let domain = address.slice(at + 1);
  const plus = local.indexOf("+");
  if (plus !== -1) local = local.slice(0, plus);
  if (domain === "gmail.com" || domain === "googlemail.com") {
    local = local.replaceAll(".", "");
    domain = "gmail.com";
  }
  return `${local}@${domain}`;
}

/** Trimmed and lower-cased, or null when it cannot be an email address. */
export function normaliseEmail(input: string): string | null {
  const address = input.trim().toLowerCase();
  if (address.length > 254) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? address : null;
}
