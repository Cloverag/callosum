import type { Metadata } from 'next';
import { Literata, Schibsted_Grotesk } from 'next/font/google';
import './globals.css';
import { AppShell } from '@/components/app-shell';
import { SessionGate } from '@/components/session-gate';
import { readSession } from '@/lib/server-session';
import { TooltipProvider } from '@/components/vendor/tooltip';
import { THEME_SCRIPT } from '@/components/theme';

// Two voices: the app's, and the record's. See DESIGN.md §3.
const app = Schibsted_Grotesk({ subsets: ['latin'], display: 'swap', variable: '--font-app' });
const record = Literata({ subsets: ['latin'], display: 'swap', variable: '--font-literata', preload: false });

export const metadata: Metadata = {
  // Each page names itself (`PageHeader`); a title here would win over it.
  description: 'Your board’s record: what was said, what was decided, and who owes what.',
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${app.variable} ${record.variable}`} suppressHydrationWarning>
      <head>
        {/*
          Resolves the stored theme before first paint. Inline and synchronous
          on purpose: anything deferred runs after the document has already
          painted with the light tokens, which is the flash of wrong theme.
          It only ever writes an attribute this app defines.
        */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="h-full font-sans" suppressHydrationWarning>
        {/*
          The shell renders only for a session that has a principal AND a workspace.
          Showing navigation to a signed-out visitor invites them to click through
          fifteen surfaces that will each fail on their own — see `session-gate.tsx`.
          `children` stays a Server Component: it is passed through as rendered output,
          not imported into the gate's module graph.
        */}
        {/*
          Base UI's tooltip reads its delay from a provider, where the Animate UI
          component it replaced wrapped each `<Tooltip>` in its own. One provider
          at the root is the same behaviour with one instance instead of N.
          `children` still passes through as rendered output, so it stays a
          Server Component across both client boundaries.
        */}
        <TooltipProvider>
          <SessionGate initial={await readSession()}>
            <AppShell>{children}</AppShell>
          </SessionGate>
        </TooltipProvider>
      </body>
    </html>
  );
}
