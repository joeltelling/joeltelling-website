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

/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    return [
      { source: "/games/dart-score", destination: "/games/dart-score/index.html" },
      { source: "/games/overhead-sky", destination: "/games/overhead-sky/index.html" },
      { source: "/games/overhead-sky/api/:path*", destination: "/api/overhead-sky/:path*" },
    ];
  },
  async headers() {
    return [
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
    ];
  },
};

export default nextConfig;
