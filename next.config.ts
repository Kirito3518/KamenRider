import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  distDir: process.env.NEXT_DIST_DIR || ".next-local",
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "cdn.cloudflare.steamstatic.com",
      },
      {
        protocol: "https",
        hostname: "img.icons8.com",
      },
      {
        protocol: "https",
        hostname: "pngimg.com",
      },
      // pic.in.th
      {
        protocol: "https",
        hostname: "pic.in.th",
        pathname: "/**",
      },
      // Pinterest - ครอบคลุมทุก subdomain ของ CDN
      {
        protocol: "https",
        hostname: "**.pinimg.com",
        pathname: "/**",
      },
    ],
  },
  // SQLite databases, WAL files and runtime locks are machine-local and must
  // never be pulled into a production trace (a locked DB would abort the build).
  outputFileTracingExcludes: {
    "/*": ["./data/**/*", "./data/*"],
    "/**": ["./data/**/*", "./data/*"],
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
