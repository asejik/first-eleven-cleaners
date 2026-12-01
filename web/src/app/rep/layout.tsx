import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Rep Page',
  robots: {
    index: false,
    follow: false,
  },
};

export default function RepLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
