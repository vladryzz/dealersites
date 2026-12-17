# Black and white look with a video on the home page

Approved by the user on 2026-12-16, from a mockup: "Just simple black and white would be the move. Also a hero video would be cool for the pages", then "yes build it, video on the home page only". Earlier wishes still hold: clean, authentic, sleek, easy to use.

**Why:** the orange and the warm dark page put the user off. The cars' own photos should be the only color. This replaces the palette and home page in 2026-12-14-dealer-sites-design.md; everything else there still binds.

## Goals
- Public site: white page, near-black ink, neutral greys (no warm or blue tint). Buttons black with white text, white on black or on the video. Red and amber stay for errors and delays only.
- Home page opens with a video across the full width, the headline, the slogan and the search box on it.
- Shoppers can search by make, model, trim or year.

## Not goals
- No video on any other page; they get a plain black and white top.
- No video upload page for dealers, no sound, no new fonts.

## Approaches considered
Off-white with green, white with blue, black with red, and black and white with video. The user chose the last.

## Decisions
1. **Always light.** The public site looks as approved, whatever the phone's theme. The portal and admin keep light and dark, in the same neutral greys, with black (light) or white (dark) as the accent.
2. **Accent.** `brand.accent` becomes optional. Without it the accent is black and white. A&A leaves it out. A later dealer can still have a color.
3. **Video per dealer.** Optional `heroVideo` in the config: mp4 (H.264, needed by iPhones), optional webm, a still picture, and an optional credit line. Without it the home page shows the newest car's photo across the full width in the same layout; without any photo, a black area. A&A has no clip yet, so it gets the photo.
4. **Sample clip on the owner's test copy only:** an address in an environment variable, used only outside production. Never in a production build, never in the repository.
5. **Video is light on people:** muted, inline, repeating, no sound track needed; the still shows first and is what the page is measured by; the video loads after the page. Not loaded with reduced motion, with data saving, or on a 2G or 3G connection; then the still stays, and the button can start it. It stops when scrolled away. A pause button is always there. If it fails, the still stays and nothing is said.
6. **In black and white**, with a dark veil so that white text has at least 4.5:1 on any picture, also on snow.
7. **Header** lies clear on the video with white text and turns white when the page scrolls. On other pages it is white from the start. Without JavaScript it is readable everywhere.
8. **Search** is a plain GET form (`/?q=`), answered by the server, together with type and sort. It works without JavaScript. No hit: say so and offer all cars.
9. **Home order:** video, "For sale now" with the types and sorting, cars, then selling a car (black) beside financing (light grey), then hours and address.

## Left to the builder
Component names, breakpoints, exact greys (text at least 4.5:1, form edges 3:1), file layout.
