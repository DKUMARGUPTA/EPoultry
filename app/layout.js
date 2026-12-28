import { Suspense } from 'react';
import './globals.css';
import Nav from '@/components/nav';

export const metadata = {
  title: 'EPoultry — AI Poultry Farm Management',
  description: 'Run every poultry batch on data, not guesswork: AI weight scans, Poop Scan disease screening, audio health monitoring, daily playbook, egg production, FCR & cost analytics, vaccines, multi-farm SaaS.',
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
