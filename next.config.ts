import type { NextConfig } from "next";

const config: NextConfig = {
  // The Postgres driver runs in Node only; keep it out of the bundler.
  serverExternalPackages: ["postgres"],
  // Programme documents are uploaded through a server action.
  experimental: { serverActions: { bodySizeLimit: "3mb" } },
  // Every browser gets the page's title with the page, in its head, never
  // streamed in afterwards: a screen reader announces it on arrival.
  htmlLimitedBots: /.*/,
};

export default config;
