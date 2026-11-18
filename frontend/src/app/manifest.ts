import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Fareja.AI',
    short_name: 'Fareja.AI',
    start_url: '/dashboard',
    display: 'standalone',
    lang: 'pt-BR',
    icons: [
      { src: '/fareja-app-502x502.webp', sizes: '502x502', type: 'image/webp' },
      { src: '/fareja-favicon-512.webp', sizes: '512x512', type: 'image/webp' },
    ],
  };
}
