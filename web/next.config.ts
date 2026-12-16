import type { NextConfig } from "next";

// Every number on the site comes from the Python planner (FastAPI). The browser calls /api/* on this
// site and Next.js forwards it there, so the API needs no CORS. Set BIJLI_API_URL when building for
// production (on Vercel: a project environment variable); it defaults to a planner on this computer.
const API_URL = (process.env.BIJLI_API_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");

const nextConfig: NextConfig = {
  // The Docker image runs Next's standalone server; Vercel builds without it.
  output: process.env.BIJLI_STANDALONE === "1" ? "standalone" : undefined,
  poweredByHeader: false,
  reactStrictMode: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_URL}/api/:path*` }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
