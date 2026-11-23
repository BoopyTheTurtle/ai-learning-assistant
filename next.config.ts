import type { NextConfig } from "next";

const config: NextConfig = {
  // The Postgres driver runs in Node only; keep it out of the bundler.
  serverExternalPackages: ["postgres"],
  // Programme documents are uploaded through a server action.
  experimental: { serverActions: { bodySizeLimit: "3mb" } },
};

export default config;
