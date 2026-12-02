import path from "node:path";
import type { NextConfig } from "next";

// The browser calls /api/* on this origin; Next forwards it to the FastAPI service (no CORS, one URL to deploy).
const API_URL = process.env.API_URL ?? "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  // a second build (e.g. a preview next to the running app) can go to its own folder
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // no Next.js dev badge in the corner of the preview (it is not part of the app)
  devIndicators: false,
  cacheComponents: true,
  // a run on a full workbook (10 stores, several forecast models) can take longer than the 30 s default
  experimental: { proxyTimeout: 120_000 },
  partialPrefetching: true,
  turbopack: {
    root: path.resolve(__dirname),   // watch only this app, not a stray lockfile further up
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async redirects() {
    return [{ source: "/rules", destination: "/settings", permanent: false }];
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_URL}/api/:path*` }];
  },
};

export default nextConfig;
