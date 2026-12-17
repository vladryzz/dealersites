import type { DealerConfig } from "./schema";

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (character) => ENTITIES[character]);

/**
 * The whole website of a dealer who is paused. The middleware sends it as it is, so it has its own styles, which
 * follow globals.css and SiteMessage.tsx, and a plain font of the visitor's system. Without `noindex` on purpose:
 * its status 503 tells search engines to come back later, and `noindex` would take the website out of them.
 */
export function pausedPage(dealer: DealerConfig): string {
  const name = escapeHtml(dealer.name);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name}</title>
<style>
:root { color-scheme: light; }
* { box-sizing: border-box; margin: 0; }
body { background: #fff; color: #0a0a0a; font: 1rem/1.5 system-ui, sans-serif; -webkit-text-size-adjust: 100%; overflow-wrap: anywhere; }
header { border-bottom: 1px solid #e3e3e3; }
header p, main { max-width: 80rem; margin: 0 auto; padding: 0 1.25rem; }
header p { padding-block: 1.25rem; font-size: 1.25rem; line-height: 1.5rem; font-weight: 700; letter-spacing: -0.02em; }
main { padding-block: 5rem; }
h1 { max-width: 14em; font-size: 2.5rem; line-height: 1.05; font-weight: 600; letter-spacing: -0.03em; text-wrap: balance; }
main p { margin-top: 1rem; color: #595959; font-size: 1.125rem; }
@media (width >= 40rem) {
  header p, main { padding-inline: 2rem; }
  header p { padding-block: 1.5rem; }
  h1 { font-size: 3.25rem; }
}
@media (width >= 64rem) {
  main { padding-block: 8rem; }
  h1 { font-size: 3.75rem; }
}
</style>
</head>
<body>
<header><p>${name}</p></header>
<main>
<h1>This website is currently unavailable.</h1>
<p>Please check back later.</p>
</main>
</body>
</html>
`;
}
