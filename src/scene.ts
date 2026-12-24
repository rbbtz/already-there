/** Makes a believable "after" photo from a real one: new marks, a moved camera and different light. */
import { move, type Picture, seeded, solve } from "./vision.ts";

export type Kind = "scratch" | "chip" | "stain";
export type Hit = { kind: Kind; points: [number, number][]; size: number; dark: boolean };

const copy = (p: Picture): Picture => ({ width: p.width, height: p.height, data: new Uint8ClampedArray(p.data) });

/** Draws one mark into the photo. Points are in pixels of that photo. */
export function hurt(p: Picture, hit: Hit, seed = 1): Picture {
  const out = copy(p);
  const r = seeded(seed);
  const wob = Array.from({ length: 12 }, () => 0.75 + r() * 0.5);
  const R = hit.kind === "scratch" ? hit.size : hit.size * 1.4;
  const segs = hit.points.length > 1 ? hit.points.slice(1).map((q, i) => [hit.points[i], q]) : [[hit.points[0], hit.points[0]]];
  const xs = hit.points.map((q) => q[0]);
  const ys = hit.points.map((q) => q[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs) - R - 2));
  const x1 = Math.min(p.width - 1, Math.ceil(Math.max(...xs) + R + 2));
  const y0 = Math.max(0, Math.floor(Math.min(...ys) - R - 2));
  const y1 = Math.min(p.height - 1, Math.ceil(Math.max(...ys) + R + 2));
  // A chip or scratch shows new material, so it takes the surface color but not its pattern.
  const around = [0, 0, 0];
  let n = 0;
  for (let y = y0; y <= y1; y += 2)
    for (let x = x0; x <= x1; x += 2) {
      for (let c = 0; c < 3; c++) around[c] += p.data[(y * p.width + x) * 4 + c];
      n++;
    }
  for (let c = 0; c < 3; c++) around[c] /= Math.max(1, n);
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      let d = 1e9;
      for (const [a, b] of segs) {
        const vx = b[0] - a[0];
        const vy = b[1] - a[1];
        const t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / (vx * vx + vy * vy || 1)));
        d = Math.min(d, Math.hypot(x - a[0] - t * vx, y - a[1] - t * vy));
      }
      let size = hit.size;
      if (hit.kind !== "scratch") {
        const g = ((Math.atan2(y - hit.points[0][1], x - hit.points[0][0]) / Math.PI + 1) / 2) * 12;
        const i = Math.floor(g) % 12;
        size *= wob[i] * (1 - (g % 1)) + wob[(i + 1) % 12] * (g % 1);
      }
      const k = Math.max(0, Math.min(1, size - d + 0.5));
      if (!k) continue;
      const o = (y * p.width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const v = p.data[o + c];
        // A stain tints what is under it and leaves the pattern.
        const to = hit.kind === "stain" ? v * [0.62, 0.5, 0.38][c] : hit.dark ? around[c] * 0.3 + 6 : around[c] * 0.35 + [150, 143, 132][c];
        const grain = hit.kind === "chip" ? (r() - 0.5) * 26 : 0;
        out.data[o + c] = v + (to + grain - v) * k * (hit.kind === "scratch" ? 0.92 : 1);
      }
    }
  return out;
}

export type Shot = { /** 0 is the same spot, 1 is a clearly different one. */ angle: number; light: number; shadow: boolean; noise: number; seed: number };

/** Photographs the picture again from another spot. Returns the photo and the true camera move. */
export function reshoot(p: Picture, s: Shot): { photo: Picture; H: number[] } {
  const r = seeded(s.seed);
  const { width: w, height: h } = p;
  const j = () => (r() - 0.5) * 2;
  const turn = j() * 0.09 * s.angle;
  const zoom = 1 + j() * 0.07 * s.angle;
  const corner = (x: number, y: number) => {
    const dx = (x - w / 2) * zoom;
    const dy = (y - h / 2) * zoom;
    return {
      ax: x,
      ay: y,
      bx: w / 2 + dx * Math.cos(turn) - dy * Math.sin(turn) + j() * w * 0.05 * s.angle,
      by: h / 2 + dx * Math.sin(turn) + dy * Math.cos(turn) + j() * h * 0.05 * s.angle,
      d: 0,
    };
  };
  const ps = [corner(0, 0), corner(w, 0), corner(w, h), corner(0, h)];
  const H = solve(ps) as number[];
  const back = solve(ps.map((q) => ({ ax: q.bx, ay: q.by, bx: q.ax, by: q.ay, d: 0 }))) as number[];
  const gain = 1 + j() * 0.28 * s.light;
  const tint = [1 + j() * 0.07 * s.light, 1, 1 + j() * 0.09 * s.light];
  const gx = j() * 0.4 * s.light;
  const gy = j() * 0.4 * s.light;
  // The shadow is a soft-edged half of the picture.
  const a = r() * Math.PI * 2;
  const cut = (0.12 + r() * 0.16) * Math.min(w, h);
  const photo: Picture = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [fx, fy] = move(back, x, y);
      const ex = Math.max(0, Math.min(w - 1.001, fx));
      const ey = Math.max(0, Math.min(h - 1.001, fy));
      const ix = Math.floor(ex);
      const iy = Math.floor(ey);
      const dx = ex - ix;
      const dy = ey - iy;
      const o = (iy * w + ix) * 4;
      const t = (y * w + x) * 4;
      let l = gain * (1 + gx * (x / w - 0.5) + gy * (y / h - 0.5));
      if (s.shadow) {
        const q = (x - w / 2) * Math.cos(a) + (y - h / 2) * Math.sin(a) - cut;
        l *= 1 - 0.38 * Math.max(0, Math.min(1, q / 14 + 0.5));
      }
      for (let c = 0; c < 3; c++) {
        const v = (p.data[o + c] * (1 - dx) + p.data[o + 4 + c] * dx) * (1 - dy) + (p.data[o + w * 4 + c] * (1 - dx) + p.data[o + w * 4 + 4 + c] * dx) * dy;
        photo.data[t + c] = v * l * tint[c] + (r() + r() - 1) * 9 * s.noise;
      }
      photo.data[t + 3] = 255;
    }
  return { photo, H };
}
