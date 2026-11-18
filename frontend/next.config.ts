import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // docker/frontend/Dockerfile copia .next/standalone (imagem enxuta).
  output: 'standalone',
  reactStrictMode: true,
  poweredByHeader: false,
  images: { formats: ['image/avif', 'image/webp'] },
  async redirects() {
    return [{ source: '/', destination: '/dashboard', permanent: false }];
  },
};

export default nextConfig;
