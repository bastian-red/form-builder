import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import type { ReactNode } from 'react';

import './globals.css';
import './build.css';
import './respond.css';

/**
 * The document, the three typefaces, and the skip link.
 *
 * **`auth()` is not called here, and must not be.** A root layout that awaits the
 * session opts every route into dynamic rendering, including the public form,
 * which has no session to read. Pages read it themselves (`lib/session.ts`).
 *
 * The faces (docs/DESIGN.md 3):
 *
 * - **Lora** asks the questions: question titles on the respond surface, form
 *   titles in the builder. A text serif with calligraphic roots, warm at display
 *   sizes, which is what a question asked by a person should feel like.
 * - **Hanken Grotesk** is every piece of chrome and every answer a respondent
 *   types. Open apertures, legible at 13px in the dense builder and at 18px on a
 *   phone.
 * - **Geist Mono** carries field ids, logic, counts in tables: where columns of
 *   digits must not shuffle and an id must read as an id.
 *
 * The faces are self-hosted latin-subset woff2 files, committed in
 * `app/fonts/<Face>/` beside their SIL Open Font License. `next/font/google`
 * downloads them during `next build` instead, and CI failed on that fetch
 * intermittently: a build that depends on a third party is not reproducible.
 * `lib/identity.test.ts` and `web/scripts/identity-distinct.mjs` read the face
 * names from the single-quoted `./fonts/<Face>/` paths below, so keep that shape.
 */
const question = localFont({
  src: [
    { path: './fonts/Lora/lora-latin-wght-normal.woff2', weight: '400 700', style: 'normal' },
    { path: './fonts/Lora/lora-latin-wght-italic.woff2', weight: '400 700', style: 'italic' },
  ],
  display: 'swap',
  variable: '--font-question',
  // A serif, so its metric-matched fallback is one too.
  adjustFontFallback: 'Times New Roman',
});

const ui = localFont({
  src: [
    {
      path: './fonts/Hanken_Grotesk/hanken-grotesk-latin-wght-normal.woff2',
      weight: '100 900',
      style: 'normal',
    },
  ],
  display: 'swap',
  variable: '--font-ui',
});

const mono = localFont({
  src: [
    {
      path: './fonts/Geist_Mono/geist-mono-latin-wght-normal.woff2',
      weight: '100 900',
      style: 'normal',
    },
  ],
  display: 'swap',
  variable: '--font-mono',
});

export const metadata: Metadata = {
  title: { default: 'form-builder', template: '%s | form-builder' },
  description:
    'Build forms whose branching you can see, collect answers one question at a time, and read ' +
    'the results per version.',
};

/**
 * `color-scheme` makes the browser paint its own furniture (scrollbars, form
 * controls, the native date picker) in the scheme the stylesheet is using.
 */
export const viewport: Viewport = {
  colorScheme: 'light dark',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${question.variable} ${ui.variable} ${mono.variable}`}>
      <body>
        {/* First focusable element on every page. Every page renders a
            `<main id="main">`, so the target always exists. */}
        <a className="skip-link" href="#main">
          Skip to main content
        </a>
        {children}
      </body>
    </html>
  );
}
