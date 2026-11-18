import type { Metadata, Viewport } from 'next';
import { Inter, Sora } from 'next/font/google';
import { Providers } from '@/components/app/providers';
import { themeInitScript } from '@/components/app/theme-script';
import { THEME_COLOR } from '@/styles/theme-color';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const sora = Sora({ subsets: ['latin'], variable: '--font-sora', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'Fareja.AI', template: '%s · Fareja.AI' },
  description: 'Prospecção B2B, CRM e conversas assistidas por IA local.',
  icons: {
    icon: [
      { url: '/fareja-favicon-64.webp', sizes: '64x64', type: 'image/webp' },
      { url: '/fareja-favicon-512.webp', sizes: '512x512', type: 'image/webp' },
    ],
    apple: '/fareja-app-502x502.webp',
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: THEME_COLOR.light },
    { media: '(prefers-color-scheme: dark)', color: THEME_COLOR.dark },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" suppressHydrationWarning className={`${inter.variable} ${sora.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
