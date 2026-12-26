import { Suspense } from 'react';
import './globals.css';
import Nav from '@/components/nav';

export const metadata = {
  title: 'TaulCam v7 — Poultry Farm SaaS Platform',
  description: 'World-class poultry flock management: AI photo analysis, Poop Scan disease screening, audio health monitoring, egg production, FCR & cost, vaccines, multi-farm SaaS.',
  icons: { icon: '/icon.svg' },
};

export const viewport = { width: 'device-width', initialScale: 1, themeColor: '#1a73e8' };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <Nav />
        <main className="page-wrap">
          <Suspense fallback={null}>{children}</Suspense>
        </main>
      </body>
    </html>
  );
}
