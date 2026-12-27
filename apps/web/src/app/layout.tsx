import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import { withBasePath } from '@/lib/base-path';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-jetbrains-mono',
});

export const metadata: Metadata = {
  title: 'SpecGate — Spec-to-Delta AI PR Review Cockpit',
  description:
    'Local-first Spec-to-Delta AI PR Review Cockpit & OS-Sandboxed Split-Brain Verifier with live WebCrypto Ed25519 verification receipts.',
  icons: {
    icon: [
      { url: withBasePath('/icon.svg'), type: 'image/svg+xml' },
      { url: withBasePath('/favicon.ico'), sizes: '32x32' },
    ],
  },
};

export const viewport: Viewport = {
  themeColor: '#09090B',
  colorScheme: 'dark',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${jetbrainsMono.variable} dark`}
      suppressHydrationWarning
    >
      <body className="bg-[#09090B] text-[#F4F4F5] font-sans antialiased selection:bg-[#27272F] selection:text-[#FAFAFA]">
        {children}
      </body>
    </html>
  );
}
