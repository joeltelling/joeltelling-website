// Overhead Sky (unlisted): the app is generated into public/games/overhead-sky and
// pages/api/overhead-sky by `scripts/sync-to-site.mjs` in the overhead-sky project.
// Nothing on the site links to it, and it is served noindex.
const OVERHEAD_SKY_CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob: https://*.tile.openstreetmap.org https://*.basemaps.cartocdn.com https://server.arcgisonline.com",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'none'",
].join("; ");

// PriceCheck (public, listed on /games): the Compare Deals calculator, a static
// Expo web export copied into public/games/pricecheck/play by
// `node scripts/sync-pricecheck.mjs`, which also checks the inline-script hash
// below still matches the build. No network calls, no keys; state stays in
// the visitor's browser.
const PRICECHECK_CSP = [
  "default-src 'self'",
  "script-src 'self' 'sha256-67fhrP0+BkBqmgGGXTtgiVO/9EQs3QruYNU/7fnRkI8='",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'none'",
].join("; ");
const PRICECHECK_PAGES = ["compare", "scan", "photo", "manual", "results"];
// The CSP goes on the app's own pages only, so unknown paths under /play get
// the site's normal 404 page (whose inline scripts this CSP would block).
const PRICECHECK_PAGE_PATTERN = [
  ...PRICECHECK_PAGES,
  ...["index", ...PRICECHECK_PAGES].map((page) => `${page}\\.html`),
].join("|");

/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    return [
      { source: "/piprally", destination: "/piprally/index.html" },
      { source: "/piprally/support", destination: "/piprally/support.html" },
      { source: "/piprally/privacy", destination: "/piprally/privacy.html" },
      // Keep unlisted scorekeeper links out of the public route manifest.
      { source: "/play/:preview", destination: "/play/:preview/index.html" },
      // Unlisted Savor build. Keep the preview identifier out of the route manifest.
      { source: "/savor/:preview", destination: "/savor/:preview/index.html" },
      { source: "/games/dart-score", destination: "/games/dart-score/index.html" },
      { source: "/games/overhead-sky", destination: "/games/overhead-sky/index.html" },
      { source: "/games/overhead-sky/api/:path*", destination: "/api/overhead-sky/:path*" },
      { source: "/games/pricecheck/play", destination: "/games/pricecheck/play/index.html" },
      ...PRICECHECK_PAGES.map((page) => ({
        source: `/games/pricecheck/play/${page}`,
        destination: `/games/pricecheck/play/${page}.html`,
      })),
    ];
  },
  async headers() {
    return [
      {
        source: "/piprally/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive, nosnippet" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Permissions-Policy", value: "screen-wake-lock=(self)" },
          {
            key: "Content-Security-Policy",
            value: "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
          },
        ],
      },
      {
        source: "/play/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive, nosnippet" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          {
            key: "Content-Security-Policy",
            value: "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
          },
        ],
      },
      {
        source: "/savor/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive, nosnippet" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Permissions-Policy", value: "camera=(self), screen-wake-lock=(self)" },
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'wasm-unsafe-eval'",
              "worker-src 'self' blob:",
              "connect-src 'self' data: blob:",
              "img-src 'self' data: blob:",
              "style-src 'self' 'unsafe-inline'",
              "base-uri 'none'",
              "object-src 'none'",
              "frame-ancestors 'none'",
              "form-action 'none'",
            ].join("; "),
          },
        ],
      },
      {
        source: "/savor/:preview/save-to-savor.shortcut",
        headers: [
          { key: "Content-Type", value: "application/octet-stream" },
          { key: "Content-Disposition", value: 'attachment; filename="Save to Savor.shortcut"' },
        ],
      },
      // Unlisted static build from the dart-score project.
      {
        source: "/games/dart-score/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
          {
            key: "Content-Security-Policy",
            value: "default-src 'self'; connect-src 'self' https://ep-fragrant-silence-bfptoaz5.apirest.c-5.us-west-2.aws.neon.tech; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'; base-uri 'self'; form-action 'none'",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Permissions-Policy", value: "screen-wake-lock=(self)" },
        ],
      },
      {
        source: "/games/overhead-sky/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
          { key: "Content-Security-Policy", value: OVERHEAD_SKY_CSP },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Permissions-Policy", value: "geolocation=(self), fullscreen=(self), screen-wake-lock=(self)" },
        ],
      },
      ...["/games/pricecheck/play", `/games/pricecheck/play/:page(${PRICECHECK_PAGE_PATTERN})`].map((source) => ({
        source,
        headers: [{ key: "Content-Security-Policy", value: PRICECHECK_CSP }],
      })),
      {
        source: "/games/pricecheck/play/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      {
        // File names carry a content hash, so they never change.
        source: "/games/pricecheck/play/_expo/static/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },
};

export default nextConfig;
