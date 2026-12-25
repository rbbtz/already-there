# Already There

**Compare two photos of the same thing and see which marks are new. It ignores shadows and a moved camera.**

[Open the live page](https://rbbtz.github.io/already-there/)

[![Test and publish](https://github.com/rbbtz/already-there/actions/workflows/deploy.yml/badge.svg)](https://github.com/rbbtz/already-there/actions/workflows/deploy.yml)

![A cabinet framed by a checkered ruler, with two new marks boxed in coral and the headline Found both marks](public/screenshot.png)

## The problem

Rental companies now scan cars with cameras and bill customers for the damage the software finds. In December 2026 a US senator [pressed Hertz](https://www.yahoo.com/news/us/articles/christmas-drivers-warned-hertz-ai-195310431.html) about charges that customers called false. A consumer advocate said the scanners mistake shadows and mud for dents.

The same question comes up when anyone lends something: an apartment, a camera, a painting on loan. Was that mark already there?

## What it does

1. Takes a first photo and a second photo of the same object.
2. Lines them up, even when the camera moved.
3. Cancels out the change in light.
4. Shows each new mark at the same spot in both photos.
5. Asks a person to decide what each one is, then saves a report.

You can try it on a museum photo by drawing your own scratch, or use two photos of your own. They stay on your device.

## How well it works

| Test on 16 photos it was not tuned on           | Result             |
| ----------------------------------------------- | ------------------ |
| Photo pairs lined up                            | 256 of 256         |
| New marks found                                 | 179 of 192, or 93% |
| Undamaged objects left alone                    | 64 of 64           |
| Runs that also boxed a spot that was not damage | 7 of 256           |

A plain pixel by pixel comparison of the same pairs would have flagged 31% of the picture.

**What this does not prove:** software made the marks, camera moves and shadows in this test, on top of real photographs. Glossy cars in a parking lot are harder, and I have not tested those.

## Who it is for

- **A rental host or equipment lender** who needs evidence both sides can check.
- **A customer** who wants to show a mark was there before.
- **A registrar** who writes condition reports for artworks on loan.

## Decisions worth explaining

- **It shows evidence, not a verdict.** Every mark comes with both close-ups, and nothing is called damage until a person says so.
- **It can refuse.** If too few points match, it says the photos do not line up. A guess here could cost someone money.
- **Shadows get their own test.** The edge of a shadow has different light on each side. A scratch has the same light on both sides.
- **No image library and no upload.** The vision code is under 800 lines of TypeScript that anyone can read, and it runs in the browser.

## How the design works

Conservators and investigators photograph a checkered ruler beside an object to prove its size. That ruler frames the photo here. Coral appears only where the software is pointing at something or where you act.

The colors come from one set in _A Dictionary of Color Combinations_, which Sanzo Wada began in the 1930s. Every project of mine uses the same set.

## How it works

1. [`src/vision.ts`](src/vision.ts) finds corners at five sizes, describes each with 256 brightness questions and matches them between photos. This follows the idea behind ORB (Rublee and others, 2011).
2. It finds the one camera move that most matches agree on, using RANSAC (Fischler and Bolles, 1981), then nudges small patches because objects are not flat.
3. It relights the first photo to match the second and looks for pixels that fall outside their old neighborhood.
4. [`src/scene.ts`](src/scene.ts) adds the marks and takes the second photo for the demo and the test.
5. [`tools/bench.ts`](tools/bench.ts) runs the accuracy test and writes the scorecard the page shows.

## Next

- Test on real before and after photos of cars and apartments.
- Take several photos of one object and require a mark to show up in more than one.

## Built with

| Part                            | Tool                                                                 |
| ------------------------------- | -------------------------------------------------------------------- |
| Interface                       | React 19 and TypeScript                                              |
| Computer vision                 | Written from scratch in TypeScript, in a web worker                  |
| Build                           | Vite 8                                                               |
| Unit tests                      | Vitest                                                               |
| Browser and accessibility tests | Playwright and axe                                                   |
| Code style                      | Biome                                                                |
| Publishing                      | GitHub Actions, which releases the page only after every test passes |

## Run it

Needs Node 22 or later.

```
npm install
npm run dev
```

```
npm run lint
npm test
npm run build
npm run e2e
```

To repeat the accuracy test, which takes about five minutes:

```
npm run bench
```

## About

I'm [Rob Betz](https://github.com/rbbtz), a product manager in Brooklyn. More of my projects are on [my GitHub profile](https://github.com/rbbtz).

The photographs are from the Cleveland Museum of Art, released to the public domain (CC0):

- [Drum (ngoma)](https://clevelandart.org/art/1929.343), by 1928
- Royal Savonnerie Manufactory, Chaillot Workshops, [Louis XV Savonnerie Carpet with Royal Arms](https://clevelandart.org/art/1950.8), c. 1740 to 50
- [Front Cover for a Gospel Book of French Cardinal Jean La Balou (1421 to 1491)](https://clevelandart.org/art/1952.109), c. 1467 to 68
- [Side Table with Everted Ends](https://clevelandart.org/art/1955.42), late 1500s to 1600s
- Louis Majorelle, [Cabinet](https://clevelandart.org/art/1976.53), c. 1910
- Carlo Bugatti, [Cabinet](https://clevelandart.org/art/1984.177), c. 1895
- [Leather Casket with Scenes of Courtly Love](https://clevelandart.org/art/1999.211), c. 1350 to 1400
- Louisa Joiner, [Crazy Quilt](https://clevelandart.org/art/2000.63), c. 1887 to 1900
- Hans Burgkmair the Elder, [Coffret with Woodcut of Saint Veronica's Vernicle](https://clevelandart.org/art/2020.228), Coffret: c. 1515; Woodcut: c. 1509
- [Painted Drum](https://clevelandart.org/art/2022.37), 500 to 1000
- André-Charles Boulle, [Side Drawer for Cabinet](https://clevelandart.org/art/1949.539.l), c. 1690
- Tani Bunchō, [Textile Cover for Shazanrō Picture Book](https://clevelandart.org/art/1985.375.a), 1816
- [Globe Work Table (Globustisch)](https://clevelandart.org/art/2020.199), c. 1810 to 15
- [Wall Tile](https://clevelandart.org/art/1915.638), 1300s
- Class of London B 524, [Black-Figure Oinochoe (Wine Jug): Boxers](https://clevelandart.org/art/1916.1062), c. 550 to 540 BCE
- [Guitar](https://clevelandart.org/art/1918.336), late 1700s

The code is under the MIT License.
