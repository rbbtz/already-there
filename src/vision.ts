/**
 * Finds what changed between two photos of the same object.
 *
 * 1. Find corners in both photos and describe each one with 256 yes or no questions.
 * 2. Match corners that got the same answers.
 * 3. Work out how the camera moved from the matches that agree with each other.
 * 4. Lay the second photo over the first and cancel out the change in light.
 * 5. Outline what is left, and sort marks from shadows.
 */
export type Picture = { width: number; height: number; data: Uint8ClampedArray };
export type Mark = { x: number; y: number; w: number; h: number; area: number; strength: number; kind: "mark" | "light" };
export type Report =
  | { ok: true; matched: number; tried: number; seen: number; marks: Mark[]; aligned: Picture; heat: Float32Array; h: number[] }
  | { ok: false; matched: number; tried: number; why: string };

type Plane = { w: number; h: number; v: Float32Array };

const plane = (w: number, h: number): Plane => ({ w, h, v: new Float32Array(w * h) });

export function gray(p: Picture): Plane {
  const out = plane(p.width, p.height);
  for (let i = 0; i < out.v.length; i++) out.v[i] = 0.299 * p.data[i * 4] + 0.587 * p.data[i * 4 + 1] + 0.114 * p.data[i * 4 + 2];
  return out;
}

/** Average over a square window. Run twice or more it is close to a Gaussian blur. */
export function box(p: Plane, r: number, times = 1): Plane {
  let a = p;
  for (let t = 0; t < times; t++) {
    const b = plane(p.w, p.h);
    const c = plane(p.w, p.h);
    for (let y = 0; y < p.h; y++) {
      let s = 0;
      let n = 0;
      const o = y * p.w;
      for (let x = 0; x < Math.min(r, p.w); x++) {
        s += a.v[o + x];
        n++;
      }
      for (let x = 0; x < p.w; x++) {
        if (x + r < p.w) {
          s += a.v[o + x + r];
          n++;
        }
        if (x - r - 1 >= 0) {
          s -= a.v[o + x - r - 1];
          n--;
        }
        b.v[o + x] = s / n;
      }
    }
    for (let x = 0; x < p.w; x++) {
      let s = 0;
      let n = 0;
      for (let y = 0; y < Math.min(r, p.h); y++) {
        s += b.v[y * p.w + x];
        n++;
      }
      for (let y = 0; y < p.h; y++) {
        if (y + r < p.h) {
          s += b.v[(y + r) * p.w + x];
          n++;
        }
        if (y - r - 1 >= 0) {
          s -= b.v[(y - r - 1) * p.w + x];
          n--;
        }
        c.v[y * p.w + x] = s / n;
      }
    }
    a = c;
  }
  return a;
}

function shrink(p: Plane, k: number): Plane {
  const out = plane(Math.round(p.w * k), Math.round(p.h * k));
  const src = k < 0.8 ? box(p, 1) : p;
  for (let y = 0; y < out.h; y++)
    for (let x = 0; x < out.w; x++) {
      const fx = Math.min(p.w - 1.001, x / k);
      const fy = Math.min(p.h - 1.001, y / k);
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const dx = fx - ix;
      const dy = fy - iy;
      const o = iy * p.w + ix;
      out.v[y * out.w + x] = (src.v[o] * (1 - dx) + src.v[o + 1] * dx) * (1 - dy) + (src.v[o + p.w] * (1 - dx) + src.v[o + p.w + 1] * dx) * dy;
    }
  return out;
}

/** Repeatable random numbers, so the same two photos always give the same answer. */
export function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PAIRS = (() => {
  const r = seeded(7);
  const g = () => Math.max(-13, Math.min(13, (r() + r() + r() + r() - 2) * 11));
  return Float32Array.from({ length: 256 * 4 }, g);
})();

type Corner = { x: number; y: number; score: number };
type Features = { x: Float32Array; y: Float32Array; bits: Uint32Array; n: number };

const EDGE = 20;

function corners(p: Plane, want: number): Corner[] {
  const { w, h, v } = p;
  const xx = plane(w, h);
  const yy = plane(w, h);
  const xy = plane(w, h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const dx = v[i + 1] - v[i - 1];
      const dy = v[i + w] - v[i - w];
      xx.v[i] = dx * dx;
      yy.v[i] = dy * dy;
      xy.v[i] = dx * dy;
    }
  const a = box(xx, 2, 2).v;
  const b = box(yy, 2, 2).v;
  const c = box(xy, 2, 2).v;
  const s = new Float32Array(w * h);
  // The smaller eigenvalue is high only where the picture changes in both directions.
  for (let i = 0; i < s.length; i++) s[i] = (a[i] + b[i]) / 2 - Math.sqrt(((a[i] - b[i]) / 2) ** 2 + c[i] * c[i]);
  // Take the best few from each cell, so one busy patch cannot use up all the corners.
  const cell = Math.max(24, Math.round(Math.sqrt((w * h) / want) * 2));
  const each = Math.ceil(want / Math.max(1, Math.floor(w / cell) * Math.floor(h / cell)));
  const out: Corner[] = [];
  for (let cy = EDGE; cy < h - EDGE; cy += cell)
    for (let cx = EDGE; cx < w - EDGE; cx += cell) {
      const found: Corner[] = [];
      for (let y = cy; y < Math.min(cy + cell, h - EDGE); y++)
        for (let x = cx; x < Math.min(cx + cell, w - EDGE); x++) {
          const i = y * w + x;
          const q = s[i];
          if (q < 12) continue;
          let top = true;
          for (let j = -3; j <= 3 && top; j++) for (let k = -3; k <= 3; k++) if (s[i + j * w + k] > q) top = false;
          if (top) found.push({ x, y, score: q });
        }
      found.sort((m, n) => n.score - m.score);
      out.push(...found.slice(0, each));
    }
  return out;
}

const LEVELS = [1, 0.8, 0.64, 0.5, 0.4];

function features(g: Plane, want: number): Features {
  const all: { x: number; y: number; bits: Uint32Array }[] = [];
  for (const k of LEVELS) {
    const p = k === 1 ? g : shrink(g, k);
    if (p.w < 80 || p.h < 80) continue;
    const soft = box(p, 2, 2);
    for (const c of corners(p, Math.round(want * k))) {
      // The corner's "up" is the direction from its middle to its center of brightness.
      let mx = 0;
      let my = 0;
      for (let j = -13; j <= 13; j++)
        for (let i = -13; i <= 13; i++) {
          if (i * i + j * j > 170) continue;
          const v = soft.v[(c.y + j) * p.w + c.x + i];
          mx += i * v;
          my += j * v;
        }
      const l = Math.hypot(mx, my) || 1;
      const co = mx / l;
      const si = my / l;
      const bits = new Uint32Array(8);
      for (let b = 0; b < 256; b++) {
        const at = (q: number) => {
          const px = PAIRS[b * 4 + q];
          const py = PAIRS[b * 4 + q + 1];
          return soft.v[Math.round(c.y + px * si + py * co) * p.w + Math.round(c.x + px * co - py * si)];
        };
        if (at(0) < at(2)) bits[b >> 5] |= 1 << (b & 31);
      }
      all.push({ x: c.x / k, y: c.y / k, bits });
    }
  }
  const out: Features = { n: all.length, x: new Float32Array(all.length), y: new Float32Array(all.length), bits: new Uint32Array(all.length * 8) };
  all.forEach((f, i) => {
    out.x[i] = f.x;
    out.y[i] = f.y;
    out.bits.set(f.bits, i * 8);
  });
  return out;
}

const ones = (x: number) => {
  let v = x - ((x >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
};

type Pair = { ax: number; ay: number; bx: number; by: number; d: number };

function match(a: Features, b: Features): Pair[] {
  const best = new Int32Array(a.n).fill(-1);
  const dist = new Int32Array(a.n).fill(999);
  const second = new Int32Array(a.n).fill(999);
  const back = new Int32Array(b.n).fill(-1);
  const backDist = new Int32Array(b.n).fill(999);
  for (let i = 0; i < a.n; i++)
    for (let j = 0; j < b.n; j++) {
      let d = 0;
      for (let k = 0; k < 8 && d < 90; k++) d += ones(a.bits[i * 8 + k] ^ b.bits[j * 8 + k]);
      if (d < dist[i]) {
        // A neighbor of the best match is the same corner at another size, not a rival.
        if (best[i] < 0 || Math.hypot(b.x[j] - b.x[best[i]], b.y[j] - b.y[best[i]]) > 6) second[i] = dist[i];
        dist[i] = d;
        best[i] = j;
      } else if (d < second[i] && Math.hypot(b.x[j] - b.x[best[i]], b.y[j] - b.y[best[i]]) > 6) second[i] = d;
      if (d < backDist[j]) {
        backDist[j] = d;
        back[j] = i;
      }
    }
  const out: Pair[] = [];
  for (let i = 0; i < a.n; i++) {
    const j = best[i];
    if (j < 0 || dist[i] > 72 || dist[i] > second[i] * 0.88 || back[j] !== i) continue;
    out.push({ ax: a.x[i], ay: a.y[i], bx: b.x[j], by: b.y[j], d: dist[i] });
  }
  return out.sort((p, q) => p.d - q.d);
}

/** Least squares camera move that carries points of the first photo onto the second. */
export function solve(ps: Pair[]): number[] | null {
  const n = ps.length;
  let cx = 0;
  let cy = 0;
  let ux = 0;
  let uy = 0;
  for (const p of ps) {
    cx += p.ax / n;
    cy += p.ay / n;
    ux += p.bx / n;
    uy += p.by / n;
  }
  let sa = 0;
  let sb = 0;
  for (const p of ps) {
    sa += Math.hypot(p.ax - cx, p.ay - cy) / n;
    sb += Math.hypot(p.bx - ux, p.by - uy) / n;
  }
  if (sa < 1e-6 || sb < 1e-6) return null;
  const M = Array.from({ length: 8 }, () => new Float64Array(9));
  const add = (r: number[], t: number) => {
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) M[i][j] += r[i] * r[j];
      M[i][8] += r[i] * t;
    }
  };
  for (const p of ps) {
    const x = (p.ax - cx) / sa;
    const y = (p.ay - cy) / sa;
    const u = (p.bx - ux) / sb;
    const v = (p.by - uy) / sb;
    add([x, y, 1, 0, 0, 0, -u * x, -u * y], u);
    add([0, 0, 0, x, y, 1, -v * x, -v * y], v);
  }
  for (let i = 0; i < 8; i++) {
    let p = i;
    for (let r = i + 1; r < 8; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    if (Math.abs(M[p][i]) < 1e-9) return null;
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = 0; r < 8; r++) {
      if (r === i) continue;
      const f = M[r][i] / M[i][i];
      for (let c = i; c < 9; c++) M[r][c] -= f * M[i][c];
    }
  }
  const q = M.map((r, i) => r[8] / r[i]);
  // Undo the scaling: first the source points, then the target points.
  const a = [q[0] / sa, q[1] / sa, q[2] - (q[0] * cx + q[1] * cy) / sa];
  const b = [q[3] / sa, q[4] / sa, q[5] - (q[3] * cx + q[4] * cy) / sa];
  const c = [q[6] / sa, q[7] / sa, 1 - (q[6] * cx + q[7] * cy) / sa];
  const H = [...a.map((v, i) => v * sb + ux * c[i]), ...b.map((v, i) => v * sb + uy * c[i]), ...c];
  return Math.abs(H[8]) < 1e-9 ? null : H.map((v) => v / H[8]);
}

export function move(H: number[], x: number, y: number): [number, number] {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}

function agree(H: number[], ps: Pair[], t: number) {
  return ps.filter((p) => {
    const [x, y] = move(H, p.ax, p.ay);
    return (x - p.bx) ** 2 + (y - p.by) ** 2 < t * t;
  });
}

function camera(ps: Pair[], size: number): { H: number[]; good: Pair[] } | null {
  if (ps.length < 8) return null;
  const r = seeded(ps.length);
  let top: Pair[] = [];
  let H: number[] | null = null;
  for (let t = 0; t < 2500; t++) {
    // Try the closest matches first, then widen the pool.
    const pool = Math.min(ps.length, 12 + Math.floor((t / 2500) * ps.length));
    const four = Array.from({ length: 4 }, () => ps[Math.floor(r() * pool)]);
    if (new Set(four).size < 4) continue;
    const h = solve(four);
    if (!h || !sane(h, size)) continue;
    const good = agree(h, ps, 5);
    if (good.length > top.length) {
      top = good;
      H = h;
    }
  }
  if (!H) return null;
  for (const t of [5, 4, 3]) {
    const h = solve(agree(H, ps, t));
    if (h && sane(h, size)) H = h;
  }
  return { H, good: agree(H, ps, 4) };
}

/** Rejects moves no camera could make, such as folding the photo over itself. */
function sane(H: number[], size: number) {
  const p = [move(H, 0, 0), move(H, size, 0), move(H, size, size), move(H, 0, size)];
  let turn = 0;
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const a = p[i];
    const b = p[(i + 1) % 4];
    const c = p[(i + 2) % 4];
    turn += Math.sign((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]));
    area += (a[0] * b[1] - b[0] * a[1]) / 2;
  }
  return turn === 4 && area > size * size * 0.12 && area < size * size * 8;
}

type Color = { w: number; h: number; c: Float32Array[]; mask: Uint8Array };

function warp(p: Picture, w: number, h: number, H: number[], flow?: Flow): Color {
  const c = [0, 1, 2].map(() => new Float32Array(w * h));
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [ox, oy] = flow ? drift(flow, x, y) : [0, 0];
      const [fx, fy] = move(H, x + ox, y + oy);
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      if (ix < 1 || iy < 1 || ix >= p.width - 2 || iy >= p.height - 2) continue;
      const i = y * w + x;
      const o = (iy * p.width + ix) * 4;
      const dx = fx - ix;
      const dy = fy - iy;
      const s = p.width * 4;
      mask[i] = 1;
      for (let k = 0; k < 3; k++)
        c[k][i] = (p.data[o + k] * (1 - dx) + p.data[o + 4 + k] * dx) * (1 - dy) + (p.data[o + s + k] * (1 - dx) + p.data[o + s + 4 + k] * dx) * dy;
    }
  return { w, h, c, mask };
}

type Flow = { step: number; w: number; h: number; x: Float32Array; y: Float32Array };

function drift(f: Flow, x: number, y: number): [number, number] {
  const gx = Math.min(f.w - 1.001, Math.max(0, x / f.step));
  const gy = Math.min(f.h - 1.001, Math.max(0, y / f.step));
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const dx = gx - ix;
  const dy = gy - iy;
  const o = iy * f.w + ix;
  const at = (v: Float32Array) => (v[o] * (1 - dx) + v[o + 1] * dx) * (1 - dy) + (v[o + f.w] * (1 - dx) + v[o + f.w + 1] * dx) * dy;
  return [at(f.x), at(f.y)];
}

/** Objects are not flat, so nudge each patch a few pixels to where it fits best. */
function nudge(a: Plane, b: Plane, mask: Uint8Array): Flow {
  const step = 24;
  const w = Math.ceil(a.w / step) + 1;
  const h = Math.ceil(a.h / step) + 1;
  const dx = new Float32Array(w * h);
  const dy = new Float32Array(w * h);
  const sure = new Uint8Array(w * h);
  const R = 15;
  const S = 6;
  for (let gy = 0; gy < h; gy++)
    for (let gx = 0; gx < w; gx++) {
      const cx = Math.min(a.w - R - S - 1, Math.max(R + S, gx * step));
      const cy = Math.min(a.h - R - S - 1, Math.max(R + S, gy * step));
      if (
        !mask[(cy - R - S) * a.w + cx - R - S] ||
        !mask[(cy + R + S) * a.w + cx + R + S] ||
        !mask[(cy - R - S) * a.w + cx + R + S] ||
        !mask[(cy + R + S) * a.w + cx - R - S]
      )
        continue;
      let ma = 0;
      let va = 0;
      let n = 0;
      for (let j = -R; j <= R; j += 2)
        for (let i = -R; i <= R; i += 2) {
          const q = a.v[(cy + j) * a.w + cx + i];
          ma += q;
          va += q * q;
          n++;
        }
      ma /= n;
      va = va / n - ma * ma;
      if (va < 60) continue;
      let top = -1;
      let still = 0;
      const score = (sx: number, sy: number) => {
        let mb = 0;
        let vb = 0;
        let ab = 0;
        for (let j = -R; j <= R; j += 2)
          for (let i = -R; i <= R; i += 2) {
            const q = b.v[(cy + j + sy) * a.w + cx + i + sx];
            mb += q;
            vb += q * q;
            ab += q * a.v[(cy + j) * a.w + cx + i];
          }
        mb /= n;
        vb = vb / n - mb * mb;
        return (ab / n - ma * mb) / Math.sqrt(va * vb + 1e-6);
      };
      let bx = 0;
      let by = 0;
      for (let sy = -S; sy <= S; sy++)
        for (let sx = -S; sx <= S; sx++) {
          const c = score(sx, sy);
          if (!sx && !sy) still = c;
          if (c > top) {
            top = c;
            bx = sx;
            by = sy;
          }
        }
      if (top < 0.6 || top < still + 0.01) {
        if (still > 0.6) sure[gy * w + gx] = 1;
        continue;
      }
      // Fit a parabola to land between pixels.
      const mid = (l: number, r: number) => (l + r - 2 * top < -1e-6 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * (l + r - 2 * top)))) : 0);
      const fx = Math.abs(bx) < S ? mid(score(bx - 1, by), score(bx + 1, by)) : 0;
      const fy = Math.abs(by) < S ? mid(score(bx, by - 1), score(bx, by + 1)) : 0;
      dx[gy * w + gx] = bx + fx;
      dy[gy * w + gx] = by + fy;
      sure[gy * w + gx] = 1;
    }
  // A patch that moved unlike its neighbors is more likely wrong than right.
  const x = new Float32Array(w * h);
  const y = new Float32Array(w * h);
  for (let gy = 0; gy < h; gy++)
    for (let gx = 0; gx < w; gx++) {
      const vx: number[] = [];
      const vy: number[] = [];
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const o = (gy + j) * w + gx + i;
          if (gy + j < 0 || gy + j >= h || gx + i < 0 || gx + i >= w || !sure[o]) continue;
          vx.push(dx[o]);
          vy.push(dy[o]);
        }
      if (vx.length < 2) continue;
      x[gy * w + gx] = median(vx);
      y[gy * w + gx] = median(vy);
    }
  return { step, w, h, x, y };
}

const median = (v: ArrayLike<number>) => {
  const s = Float32Array.from(v).sort();
  return s[s.length >> 1] ?? 0;
};

const mix = (c: Float32Array[], w: number, h: number): Plane => {
  const p = plane(w, h);
  for (let i = 0; i < p.v.length; i++) p.v[i] = 0.299 * c[0][i] + 0.587 * c[1][i] + 0.114 * c[2][i];
  return p;
};

const detail = (p: Plane, mask: Uint8Array) => {
  let s = 0;
  let n = 0;
  for (let y = 1; y < p.h - 1; y += 2)
    for (let x = 1; x < p.w - 1; x += 2) {
      const i = y * p.w + x;
      if (!mask[i]) continue;
      s += Math.abs(p.v[i] * 4 - p.v[i - 1] - p.v[i + 1] - p.v[i - p.w] - p.v[i + p.w]);
      n++;
    }
  return s / Math.max(1, n);
};

export type Options = { /** 0 finds only strong marks, 1 finds faint ones too. */ care: number };

export function compare(before: Picture, after: Picture, { care }: Options = { care: 0.5 }): Report {
  const W = before.width;
  const Hh = before.height;
  const a = gray(before);
  const fa = features(a, 700);
  const fb = features(gray(after), 700);
  const pairs = match(fa, fb);
  const cam = camera(pairs, Math.min(W, Hh));
  const matched = cam?.good.length ?? 0;
  const need = Math.max(14, Math.round(pairs.length * 0.12));
  if (!cam || matched < need)
    return {
      ok: false,
      matched,
      tried: pairs.length,
      why: "These two photos do not line up. They may show different things, or the surface may be too plain to match.",
    };

  let b = warp(after, W, Hh, cam.H);
  const flow = nudge(a, mix(b.c, W, Hh), b.mask);
  b = warp(after, W, Hh, cam.H, flow);
  const n = W * Hh;
  let seen = 0;
  for (let i = 0; i < n; i++) seen += b.mask[i];

  // If one photo is softer, soften the other to match, or every edge looks like a change.
  const ac = [0, 1, 2].map((k) => {
    const p = plane(W, Hh);
    for (let i = 0; i < n; i++) p.v[i] = before.data[i * 4 + k];
    return p;
  });
  const bc = b.c.map((v) => ({ w: W, h: Hh, v }) as Plane);
  const soften = (ps: Plane[]) => ps.map((p) => box(p, 1));
  let A = ac;
  let B = bc;
  for (let t = 0; t < 3; t++) {
    const da = detail(
      mix(
        A.map((p) => p.v),
        W,
        Hh,
      ),
      b.mask,
    );
    const db = detail(
      mix(
        B.map((p) => p.v),
        W,
        Hh,
      ),
      b.mask,
    );
    if (da > db * 1.35) A = soften(A);
    else if (db > da * 1.35) B = soften(B);
    else break;
  }
  A = soften(A);
  B = soften(B);

  // Light multiplies color, so compare on a log scale, where a change in light is a constant shift.
  const la = A.map((p) => p.v.map((v) => Math.log(v + 14)));
  const lb = B.map((p) => p.v.map((v) => Math.log(v + 14)));
  const inside = shrinkMask(b.mask, W, Hh, 7);
  // Near the border there is too little around a change to judge the light, so leave a margin.
  const judged = shrinkMask(b.mask, W, Hh, 18);
  // Relight the first photo to match the second. Black stays black in any light, so this is a multiplication.
  const relit = A.map((p, k) => {
    const g = smoothLight(p.v, B[k].v, inside, W, Hh);
    return p.v.map((v, i) => Math.log(v * Math.exp(g[i]) + 14));
  });

  // How far each new pixel falls outside the range of its old neighborhood.
  const off = [0, 1, 2].map(() => new Float32Array(n));
  for (let k = 0; k < 3; k++) {
    const lo = extreme(relit[k], W, Hh, -1);
    const hi = extreme(relit[k], W, Hh, 1);
    for (let i = 0; i < n; i++) {
      if (!inside[i]) continue;
      const q = lb[k][i];
      const d = q > hi[i] ? q - hi[i] : q < lo[i] ? q - lo[i] : 0;
      off[k][i] = d;
    }
  }
  const heat = new Float32Array(n);
  for (let i = 0; i < n; i++) heat[i] = Math.sqrt((off[0][i] ** 2 + off[1][i] ** 2 + off[2][i] ** 2) / 3);
  const calm = box({ w: W, h: Hh, v: heat }, 1);
  heat.set(calm.v);
  // Areas that are busy everywhere are misaligned, not damaged, so expect more there.
  const wide = box(calm, 28, 2).v;
  const sample: number[] = [];
  for (let i = 0; i < n; i += 7) if (inside[i]) sample.push(heat[i]);
  const usual = Float32Array.from(sample).sort()[Math.floor(sample.length * 0.9)] ?? 0;
  const cut = 0.2 - 0.12 * care + usual * (2.6 - 1.2 * care);
  const on = new Uint8Array(n);
  for (let i = 0; i < n; i++) on[i] = judged[i] && heat[i] > cut + wide[i] * 1.6 ? 1 : 0;

  const marks = outline(on, heat, W, Hh, cut).map((m) => ({ ...m, kind: isLight(m, la, lb, off, inside, W, Hh) ? ("light" as const) : ("mark" as const) }));
  const aligned: Picture = { width: W, height: Hh, data: new Uint8ClampedArray(n * 4) };
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) aligned.data[i * 4 + k] = b.c[k][i];
    aligned.data[i * 4 + 3] = b.mask[i] ? 255 : 0;
  }
  return { ok: true, matched, tried: pairs.length, seen: seen / n, marks, aligned, heat, h: cam.H };
}

function shrinkMask(m: Uint8Array, w: number, h: number, r: number) {
  const p = plane(w, h);
  p.v.set(m);
  const s = box(p, r).v;
  const out = new Uint8Array(m.length);
  for (let y = r; y < h - r; y++) for (let x = r; x < w - r; x++) out[y * w + x] = s[y * w + x] > 0.999 ? 1 : 0;
  return out;
}

/** The slow part of the difference is the light. Medians keep small marks out of it. */
function smoothLight(a: Float32Array, b: Float32Array, mask: Uint8Array, w: number, h: number) {
  const step = 20;
  const gw = Math.ceil(w / step) + 1;
  const gh = Math.ceil(h / step) + 1;
  const v = new Float32Array(gw * gh);
  const has = new Uint8Array(gw * gh);
  const all: number[] = [];
  for (let gy = 0; gy < gh; gy++)
    for (let gx = 0; gx < gw; gx++) {
      const s: number[] = [];
      for (let y = Math.max(0, gy * step - 30); y < Math.min(h, gy * step + 31); y += 3)
        for (let x = Math.max(0, gx * step - 30); x < Math.min(w, gx * step + 31); x += 3) {
          const i = y * w + x;
          // The darkest pixels are mostly noise and say little about the light.
          if (mask[i] && a[i] > 16) s.push(Math.log((b[i] + 1) / (a[i] + 1)));
        }
      if (s.length < 40) continue;
      v[gy * gw + gx] = median(s);
      has[gy * gw + gx] = 1;
      all.push(v[gy * gw + gx]);
    }
  const rest = median(all);
  for (let i = 0; i < v.length; i++) if (!has[i]) v[i] = rest;
  const f: Flow = { step, w: gw, h: gh, x: v, y: v };
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = drift(f, x, y)[0];
  return out;
}

/** Highest or lowest value within two pixels, which forgives a slightly loose fit. */
function extreme(v: Float32Array, w: number, h: number, sign: number) {
  const pick = sign > 0 ? Math.max : Math.min;
  const t = new Float32Array(v.length);
  const o = new Float32Array(v.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const l2 = Math.max(0, x - 2) + y * w;
      const r2 = Math.min(w - 1, x + 2) + y * w;
      t[i] = pick(v[l2], v[Math.min(i, l2 + 1)], v[i], v[Math.max(i, r2 - 1)], v[r2]);
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const at = (j: number) => t[Math.max(0, Math.min(h - 1, y + j)) * w + x];
      o[y * w + x] = pick(at(-2), at(-1), at(0), at(1), at(2));
    }
  return o;
}

function outline(on: Uint8Array, heat: Float32Array, w: number, h: number, cut: number): Omit<Mark, "kind">[] {
  // Join pieces of one scratch that sit within a few pixels of each other.
  const p = plane(w, h);
  p.v.set(on);
  const near = box(p, 4).v;
  const id = new Int32Array(on.length);
  const out: Omit<Mark, "kind">[] = [];
  const stack: number[] = [];
  let next = 0;
  for (let s = 0; s < on.length; s++) {
    if (!on[s] || id[s]) continue;
    next++;
    let x0 = w;
    let y0 = h;
    let x1 = 0;
    let y1 = 0;
    let area = 0;
    let sum = 0;
    let peak = 0;
    stack.push(s);
    id[s] = next;
    while (stack.length) {
      const i = stack.pop() as number;
      const x = i % w;
      const y = (i / w) | 0;
      if (on[i]) {
        area++;
        sum += heat[i];
        peak = Math.max(peak, heat[i]);
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = x + dx;
        const ny = y + dy;
        const j = ny * w + nx;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || id[j] || near[j] < 0.02) continue;
        id[j] = next;
        stack.push(j);
      }
    }
    if (area < 14 || peak < cut * 1.35) continue;
    out.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, area, strength: sum / area / cut });
  }
  return out.sort((a, b) => b.area * b.strength - a.area * a.strength).slice(0, 40);
}

/**
 * Decides whether a change is only light.
 * The edge of a shadow has two different light levels beside it, and the change sits between them. A scratch has the same light on both sides.
 * A whole shadow or bright patch is wide, shifts every color alike and leaves the pattern under it alone.
 */
function isLight(m: Omit<Mark, "kind">, la: Float32Array[], lb: Float32Array[], off: Float32Array[], inside: Uint8Array, w: number, h: number) {
  const inner: number[][] = [[], [], []];
  const ring: number[][] = [[], [], []];
  const level: number[] = [];
  const beside: number[] = [];
  let ma = 0;
  let mb = 0;
  let aa = 0;
  let bb = 0;
  let ab = 0;
  const G = 11;
  for (let y = Math.max(0, m.y - G); y < Math.min(h, m.y + m.h + G); y++)
    for (let x = Math.max(0, m.x - G); x < Math.min(w, m.x + m.w + G); x++) {
      const i = y * w + x;
      if (!inside[i]) continue;
      const part = [0, 1, 2].map((k) => lb[k][i] - la[k][i]);
      const l = (part[0] + part[1] + part[2]) / 3;
      if (off[0][i] || off[1][i] || off[2][i]) {
        if (x < m.x || y < m.y || x >= m.x + m.w || y >= m.y + m.h) continue;
        for (let k = 0; k < 3; k++) inner[k].push(part[k]);
        level.push(l);
        const p = (la[0][i] + la[1][i] + la[2][i]) / 3;
        const q = (lb[0][i] + lb[1][i] + lb[2][i]) / 3;
        ma += p;
        mb += q;
        aa += p * p;
        bb += q * q;
        ab += p * q;
      } else {
        for (let k = 0; k < 3; k++) ring[k].push(part[k]);
        beside.push(l);
      }
    }
  const n = level.length;
  if (n < 20 || beside.length < 30) return false;
  const shift = [0, 1, 2].map((k) => median(inner[k]) - median(ring[k]));
  const spread = Math.max(...shift) - Math.min(...shift);
  const s = Float32Array.from(beside).sort();
  const lo = s[Math.floor(s.length * 0.08)];
  const hi = s[Math.floor(s.length * 0.92)];
  const mid = median(level);
  if (hi - lo > 0.16 && mid > lo - 0.05 && mid < hi + 0.05 && spread < 0.14) return true;
  const va = aa / n - (ma / n) ** 2;
  const vb = bb / n - (mb / n) ** 2;
  const same = (ab / n - (ma / n) * (mb / n)) / Math.sqrt(va * vb + 1e-9);
  return m.area / Math.max(m.w, m.h) > 14 && same > 0.72 && va > 0.002 && spread < 0.1 + Math.abs(mid - median(beside)) * 0.2;
}
