/** @type {import('next').NextConfig} */
const nextConfig = {
  // Don't advertise the framework in the X-Powered-By header
  poweredByHeader: false,
  reactStrictMode: true,
  // Defensive defaults applied at the server level (middleware adds more).
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-DNS-Prefetch-Control', value: 'off' },
        ],
      },
    ];
  },
};

export default nextConfig;
