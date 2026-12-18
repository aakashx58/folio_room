import type { Metadata } from 'next';
import { Inter, Inter_Tight } from 'next/font/google';
import './globals.css';

const interTight = Inter_Tight({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-display',
  display: 'swap',
});

const inter = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-sans',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Folio Room — A Digital Library of Design Books',
  description: 'A digital library of design books for curious creatives.',
  openGraph: {
    title: 'Folio Room — A Digital Library of Design Books',
    description: 'A digital library of design books for curious creatives.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Folio Room — A Digital Library of Design Books',
    description: 'A digital library of design books for curious creatives.',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${interTight.variable} ${inter.variable}`}>
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
