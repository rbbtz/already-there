/**
 * Measures the detector on photos it was not tuned on. Run with: npm run bench
 * Every trial takes a real museum photo, adds a mark at a known spot or leaves it alone,
 * moves the camera, changes the light, saves it as a JPEG and asks the detector what changed.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import jpeg from "jpeg-js";
import { type Hit, hurt, type Kind, reshoot } from "../src/scene.ts";
import { compare, move, type Picture, seeded } from "../src/vision.ts";

const dir = process.argv[2] ?? "bench";
const out = process.argv[3];
const each = Number(process.argv[4] ?? 10);
const load = (f: string): Picture => {
  const p = jpeg.decode(readFileSync(f), { useTArray: true });
  return { width: p.width, height: p.height, data: new Uint8ClampedArray(p.data) };
};
const again = (p: Picture): Picture => {
  const q = jpeg.decode(jpeg.encode({ width: p.width, height: p.height, data: Buffer.from(p.data) }, 82).data, { useTArray: true });
  return { width: q.width, height: q.height, data: new Uint8ClampedArray(q.data) };
};
type Row = { file: string; kind: Kind | "none"; big: boolean; shadow: boolean; found: boolean; extra: number; lined: boolean; plain: number; ms: number };
const rows: Row[] = [];
for (const file of readdirSync(dir)
  .filter((f) => f.endsWith(".jpg"))
  .sort()) {
  const p = load(`${dir}/${file}`);
  const lum = (x: number, y: number) => {
    const o = (Math.round(y) * p.width + Math.round(x)) * 4;
    return (p.data[o] + p.data[o + 1] + p.data[o + 2]) / 3;
  };
  for (let t = 0; t < each; t++) {
    const seed = Number.parseInt(file, 10) + t * 101;
    const r = seeded(seed);
    const kind = (["none", "scratch", "chip", "stain"] as const)[t % 4];
    const big = t % 8 >= 4;
    const shadow = r() < 0.35;
    const x = p.width * (0.3 + r() * 0.4);
    const y = p.height * (0.3 + r() * 0.4);
    let hit: Hit | null = null;
    if (kind !== "none") {
      const a = r() * Math.PI;
      const len = big ? 70 : 32;
      const points: [number, number][] =
        kind === "scratch"
          ? [
              [x, y],
              [x + Math.cos(a) * len, y + Math.sin(a) * len],
            ]
          : [[x, y]];
      hit = { kind, points, size: kind === "scratch" ? (big ? 1.8 : 1.1) : big ? 13 : 6, dark: lum(x, y) > 110 };
    }
    const { photo, H } = reshoot(hit ? hurt(p, hit, seed) : p, { angle: 0.4 + r() * 0.6, light: 0.4 + r() * 0.6, shadow, noise: 1, seed });
    const after = again(photo);
    const start = performance.now();
    const rep = compare(p, after);
    const ms = performance.now() - start;
    const marks = rep.ok ? rep.marks.filter((m) => m.kind === "mark") : [];
    const mid: [number, number] = hit
      ? [(hit.points[0][0] + (hit.points.at(-1) as number[])[0]) / 2, (hit.points[0][1] + (hit.points.at(-1) as number[])[1]) / 2]
      : [0, 0];
    const pad = 14;
    const on = (m: { x: number; y: number; w: number; h: number }) =>
      mid[0] > m.x - pad && mid[0] < m.x + m.w + pad && mid[1] > m.y - pad && mid[1] < m.y + m.h + pad;
    // What a plain pixel by pixel comparison would mark, for scale.
    let off = 0;
    for (let i = 0; i < p.data.length; i += 4) if (Math.abs(p.data[i + 1] - after.data[i + 1]) > 30) off++;
    let err = 99;
    if (rep.ok) {
      const [ax, ay] = move(H, p.width / 2, p.height / 2);
      const [bx, by] = move(rep.h, p.width / 2, p.height / 2);
      err = Math.hypot(ax - bx, ay - by);
    }
    rows.push({
      file,
      kind,
      big,
      shadow,
      found: !!hit && marks.some(on),
      extra: marks.filter((m) => !hit || !on(m)).length,
      lined: err < 6,
      plain: off / (p.data.length / 4),
      ms,
    });
  }
}
const pct = (a: Row[], f: (r: Row) => boolean) => `${a.filter(f).length}/${a.length} ${Math.round((100 * a.filter(f).length) / a.length)}%`;
const hits = rows.filter((r) => r.kind !== "none");
console.log(
  "lined up",
  pct(rows, (r) => r.lined),
);
for (const k of ["scratch", "chip", "stain"])
  for (const b of [false, true])
    console.log(
      k,
      b ? "big" : "small",
      pct(
        hits.filter((r) => r.kind === k && r.big === b),
        (r) => r.found,
      ),
    );
console.log(
  "found",
  pct(hits, (r) => r.found),
);
console.log(
  "clean photo left alone",
  pct(
    rows.filter((r) => r.kind === "none"),
    (r) => r.extra === 0,
  ),
);
console.log(
  "no extra marks",
  pct(rows, (r) => r.extra === 0),
  "shadow only",
  pct(
    rows.filter((r) => r.shadow),
    (r) => r.extra === 0,
  ),
);
console.log(
  "plain comparison marks",
  Math.round((100 * rows.reduce((a, r) => a + r.plain, 0)) / rows.length),
  "% of the photo;",
  Math.round(rows.reduce((a, r) => a + r.ms, 0) / rows.length),
  "ms each",
);
for (const f of new Set(rows.map((r) => r.file))) {
  const q = rows.filter((r) => r.file === f);
  console.log(
    f,
    "lined",
    q.filter((r) => r.lined).length,
    "found",
    q.filter((r) => r.found).length,
    "/",
    q.filter((r) => r.kind !== "none").length,
    "extra",
    q.map((r) => r.extra).join(","),
  );
}
if (out) {
  const share = (a: Row[], f: (r: Row) => boolean) => [a.filter(f).length, a.length];
  const clean = rows.filter((r) => r.kind === "none");
  writeFileSync(
    out,
    `${JSON.stringify(
      {
        photos: new Set(rows.map((r) => r.file)).size,
        lined: share(rows, (r) => r.lined),
        found: share(hits, (r) => r.found),
        clean: share(clean, (r) => r.extra === 0),
        extra: share(rows, (r) => r.extra > 0),
        shadow: share(
          rows.filter((r) => r.shadow),
          (r) => r.extra === 0,
        ),
        kinds: (["scratch", "chip", "stain"] as const).flatMap((k) =>
          [false, true].map((b) => ({
            kind: k,
            big: b,
            found: share(
              hits.filter((r) => r.kind === k && r.big === b),
              (r) => r.found,
            ),
          })),
        ),
        plain: Math.round((100 * rows.reduce((a, r) => a + r.plain, 0)) / rows.length),
      },
      null,
      2,
    )}\n`,
  );
}
