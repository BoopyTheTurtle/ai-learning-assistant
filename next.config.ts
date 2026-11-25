import type { NextConfig } from "next";

const production = process.env.NODE_ENV === "production";

/**
 * Everything the pages load comes from the site itself: no third party, no
 * frame around the site, no form posted elsewhere. Next inlines its own
 * bootstrap scripts and KaTeX sets inline styles, hence 'unsafe-inline';
 * the development server also evaluates code, hence 'unsafe-eval' there
 * alone.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "img-src 'self' data:",
  "font-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  `script-src 'self' 'unsafe-inline'${production ? "" : " 'unsafe-eval'"}`,
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Nothing to another site. Not `no-referrer`: under it a browser sends a
  // form posted without JavaScript with `Origin: null`, and Next refuses
  // that server action as cross-site.
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // Only where the site is served over HTTPS: development runs on http.
  ...(production
    ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]
    : []),
];

const config: NextConfig = {
  // The production image runs the self-contained server `next build` writes
  // to .next/standalone (Dockerfile).
  output: "standalone",
  // The Postgres driver runs in Node only; keep it out of the bundler.
  serverExternalPackages: ["postgres"],
  // Programme documents are uploaded through a server action.
  experimental: { serverActions: { bodySizeLimit: "3mb" } },
  // Every browser gets the page's title with the page, in its head, never
  // streamed in afterwards: a screen reader announces it on arrival.
  htmlLimitedBots: /.*/,
  // No `X-Powered-By: Next.js`: the site names no framework to a scanner.
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default config;
