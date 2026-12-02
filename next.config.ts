import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // Uploads are up to 4 MB (Vercel rejects bodies over 4.5 MB); server actions default to 1 MB (R5 #3).
  experimental: { serverActions: { bodySizeLimit: "4mb" } },
  // The render step reads the bundled Inter files from disk; make sure they ship with the functions.
  outputFileTracingIncludes: {
    "/api/chat": ["./src/server/render/fonts/**/*"],
    "/brands/*": ["./src/server/render/fonts/**/*"],
  },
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
