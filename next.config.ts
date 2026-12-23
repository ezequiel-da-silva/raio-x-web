import type { NextConfig } from "next";

// Os binários do Chromium serverless (bin/*.br) são carregados em runtime por
// caminho calculado — o trace estático não os captura sozinho.
const CHROMIUM_FILES = [
  "./node_modules/@sparticuz/chromium/bin/**/*",
  "./node_modules/playwright-core/browsers.json",
  "./node_modules/playwright-core/lib/**/*",
];

const nextConfig: NextConfig = {
  /* config options here */
  serverExternalPackages: ["playwright", "playwright-core", "@sparticuz/chromium"],
  outputFileTracingIncludes: {
    "/api/analyze": CHROMIUM_FILES,
    "/api/capture-chunk": CHROMIUM_FILES,
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
