# Liquid glass menu bar, and gentle motion

Approved by the user on 2026-12-17 ("Build it"), after a look at diplomatmotors.com, whose menu bar is the inspiration.

**Why:** the website should feel as polished as a much bigger dealer's, without being a copy of one.

## Decisions
1. **Shape:** a rounded glass bar that floats just below the top edge. What passes behind it blurs, and bends at its edges. A thin bright rim. Once the page scrolls it gets a little narrower and lower.
2. **Layout:** name, links in the middle, then search, phone number and the main button "Apply for financing".
3. **Links:** a glass highlight slides to the link under the mouse and rests on the open page.
4. **Dropdowns:** Cars lists the types in stock. Visit has hours, directions, About and FAQ. They grow out of the bar.
5. **Phones:** the same bar. The menu button opens a glass panel with a search field, the links and the main button.
6. **The glass goes with what is behind it:** dark with white text over the home page's picture and over black sections, light with black text elsewhere. Added while building: light glass over black looked like grey plastic.
7. **Motion elsewhere:** the home page's headline, slogan and search ease in. Sections and car cards rise once as they are scrolled to. Nothing moves with reduced motion.
8. The black and white look stays (2026-12-16-black-and-white-look-design.md). This replaces its header, decision 7.

## Limits
- Only browsers built on Chromium can bend what is behind an element. Others get blur, shine and rim.
- The glass is frosted enough for text at 4.5:1 or more, whatever is behind it.

## Approaches considered
- **A full-width bar with blur** (as the inspiration has): simplest, but flat. Not glass.
- **A WebGL copy of the page behind the bar:** bends in every browser, but heavy, and it would have to redraw the page.
- **CSS blur plus an SVG lens where it works:** chosen. No new dependency.

## Not goals
No new fonts or colors, no page transitions, no changes to the portal.
