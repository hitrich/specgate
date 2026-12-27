import type { Metadata } from 'next';
import { Archivo } from 'next/font/google';
import './overview.css';

const archivo = Archivo({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
  variable: '--font-ov-sans',
});

export const metadata: Metadata = {
  title: 'SpecGate: Catch Agents Cheating CI',
  description:
    'Local-first AI PR intent slicer and OS read-only split-brain verifier. Catch weakened test assertions, isolate unmapped scope creep, and verify every run with Ed25519.',
};

export default function OverviewLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <div className={`ov-root ${archivo.variable}`}>{children}</div>;
}
