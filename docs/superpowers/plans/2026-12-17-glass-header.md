# Glass Header Implementation Plan

**Goal:** A floating liquid glass menu bar with dropdowns and search, and gentle motion on the home page.

**Spec:** `docs/superpowers/specs/2026-12-17-glass-header-design.md`

**Architecture:** The glass is a layer of its own (`.glass`) beside the content, never around it: an element inside one with `backdrop-filter` can't see the page. `HeaderBar` holds the scroll state, `GlassLens` the SVG filter for Chromium. The server counts the types in stock.

## Global Constraints
- Text at 4.5:1 on any picture. Every link works without JavaScript, and no dead buttons there.
- `prefers-reduced-motion` respected. No new dependency. `src/middleware.ts` and `prisma/` untouched.

## Review Focus
1. The database is down: pages that need no cars still open, without types in the menu → Task 2
2. Escape, a click elsewhere and Tab out close a dropdown → Task 2
3. A part-filled credit application and a search from the header: asked once before leaving → Task 2
4. A long dealer name and a 320 px phone: nothing overflows → Task 1
5. Black sections behind the light glass: text stays readable → Task 1

### Task 1: The bar
`globals.css`, `Header.tsx`, `HeaderBar.tsx`, `GlassLens.tsx`. Tests in `e2e/look.spec.ts`.
### Task 2: Links, dropdowns, search, phone menu
`HeaderNav.tsx`, `HeaderFlyout.tsx`, `HeaderSearch.tsx`, `MobileMenu.tsx`, `nav.ts`, `useLeaveWarning.ts`, site layout. Tests in `e2e/header.spec.ts`.
### Task 3: Motion
`Rise.tsx`, `Hero.tsx`, home page, `InventoryGrid.tsx`. Tests in `e2e/header.spec.ts`.
