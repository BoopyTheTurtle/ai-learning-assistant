import type { NextConfig } from "next";

const config: NextConfig = {
  // The Postgres driver runs in Node only; keep it out of the bundler.
  serverExternalPackages: ["postgres"],
};

export default config;
