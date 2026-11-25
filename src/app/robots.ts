import type { MetadataRoute } from "next";
import { getApp } from "../server/runtime.ts";

/**
 * `/robots.txt`. While sign-up is closed, search engines are kept out of
 * everything. Once it opens, they may index the home page and the public
 * notices, and nothing else: a page added later stays out until it is named
 * here. (`$` anchors the home page alone, for the engines that read it.)
 */

// Read on every request: an admin opening sign-up changes it at once.
export const dynamic = "force-dynamic";

const INDEXED = ["/$", "/confidentialite", "/mentions-legales"];

export default async function robots(): Promise<MetadataRoute.Robots> {
  const { indexable } = await getApp().searchIndexing();
  return {
    rules: indexable
      ? { userAgent: "*", allow: INDEXED, disallow: "/" }
      : { userAgent: "*", disallow: "/" },
  };
}
