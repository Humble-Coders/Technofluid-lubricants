// File: frontend/next.config.ts
import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

// Content-Security-Policy (30 Dec 2026, security review M6). The site loads only its own files
// and Firebase. Sent as Report-Only first (the browser warns, blocks nothing) until it is seen
// working on the live site; then switch the key to "Content-Security-Policy".
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data: https://firebasestorage.googleapis.com https://*.googleusercontent.com",
  "media-src 'self' blob: https://firebasestorage.googleapis.com",
  "font-src 'self' data:",
  `connect-src 'self' https://*.googleapis.com https://*.firebaseio.com wss://*.firebaseio.com https://*.cloudfunctions.net https://*.run.app https://firebasestorage.googleapis.com${isDev ? " http://127.0.0.1:* ws://127.0.0.1:* http://localhost:* ws://localhost:*" : ""}`,
  "frame-src 'self' https://*.firebaseapp.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const SECURITY_HEADERS = [
  // No other site may show these pages in a frame (clickjacking).
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Camera and location only for this site's own pages (visit logging); nothing else.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(self), payment=(), usb=(), interest-cohort=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Content-Security-Policy-Report-Only", value: csp },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/(.*)", headers: SECURITY_HEADERS }];
  },

  // Product pages are addressed by slugify(series title), so renaming a series moves its
  // page. Keep the old addresses working (links, search results, bookmarks).
  async redirects() {
    return [
      {
        // Renamed 15 Oct 2026: Megacut 150 added as a second grade.
        source: "/products/neat-cutting-oil-technofluid-neat-cutting-oil-55",
        destination: "/products/neat-cutting-oils-technofluid-neat-cutting-oil-55-megacut-150",
        permanent: true,
      },
      {
        // Renamed 15 Oct 2026 to Gaurav's product name.
        source: "/products/technofluid-girth-gear-grease",
        destination: "/products/technofluid-girth-gear-lubricant",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
