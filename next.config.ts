import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  serverExternalPackages: ["playwright", "playwright-core", "@sparticuz/chromium"],
  // Os binários do Chromium serverless (bin/*.br) são carregados em runtime por
  // caminho calculado — o trace estático não os captura sozinho.
  outputFileTracingIncludes: {
    "/api/analyze": [
      "./node_modules/@sparticuz/chromium/bin/**/*",
      "./node_modules/playwright-core/browsers.json",
      "./node_modules/playwright-core/lib/**/*",
    ],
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
