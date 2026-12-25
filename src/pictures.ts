import type { Mark, Picture } from "./vision.ts";

const LONG = 720;

/** Reads a photo file and shrinks it to a size the detector is tuned for. */
export async function read(src: Blob | string): Promise<Picture> {
  const blob = typeof src === "string" ? await (await fetch(src)).blob() : src;
  const img = await createImageBitmap(blob, { imageOrientation: "from-image" });
  const k = Math.min(1, LONG / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * k);
  c.height = Math.round(img.height * k);
  const g = c.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
  g.imageSmoothingQuality = "high";
  g.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  return g.getImageData(0, 0, c.width, c.height);
}
export function toCanvas(p: Picture) {
  const c = document.createElement("canvas");
  c.width = p.width;
  c.height = p.height;
  (c.getContext("2d") as CanvasRenderingContext2D).putImageData(new ImageData(new Uint8ClampedArray(p.data), p.width, p.height), 0, 0);
  return c;
}
/** A square around the mark with enough of its surroundings to recognize the spot. */
export function around(m: Pick<Mark, "x" | "y" | "w" | "h">, p: Picture) {
  const s = Math.min(p.width, p.height, Math.max(72, Math.max(m.w, m.h) * 1.9));
  const x = Math.max(0, Math.min(p.width - s, m.x + m.w / 2 - s / 2));
  const y = Math.max(0, Math.min(p.height - s, m.y + m.h / 2 - s / 2));
  return { x, y, s };
}

/** One picture with both photos, every mark side by side and the person's decision. */
export function sheet(title: string, before: Picture, after: Picture, rows: { mark: Mark; call: string }[]): Promise<Blob> {
  const a = toCanvas(before);
  const b = toCanvas(after);
  const W = 1400;
  const M = 50;
  const half = (W - M * 3) / 2;
  const ph = (half * before.height) / before.width;
  const cell = 300;
  const H = M + 90 + ph + 50 + rows.length * (cell + 24) + 90;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d") as CanvasRenderingContext2D;
  const font = (n: number, w = 800) => {
    g.font = `${w} ${n}px "Schibsted Grotesk Variable", sans-serif`;
  };
  g.fillStyle = "#fff";
  g.fillRect(0, 0, W, H);
  g.fillStyle = "#253122";
  font(44);
  g.fillText(title, M, M + 40);
  const top = M + 90;
  g.drawImage(a, M, top, half, ph);
  g.drawImage(b, M * 2 + half, top, half, ph);
  font(24);
  g.fillText("Before", M, top - 12);
  g.fillText("After, lined up with the first", M * 2 + half, top - 12);
  const k = half / before.width;
  rows.forEach(({ mark: m }, i) => {
    const q = around(m, before);
    for (const x of [M, M * 2 + half]) {
      g.strokeStyle = "#f48067";
      g.lineWidth = 4;
      g.strokeRect(x + q.x * k, top + q.y * k, q.s * k, q.s * k);
      g.fillStyle = "#f48067";
      g.fillRect(x + q.x * k, top + q.y * k - 30, 30, 30);
      g.fillStyle = "#253122";
      font(20);
      g.fillText(String(i + 1), x + q.x * k + 9, top + q.y * k - 8);
    }
  });
  rows.forEach(({ mark: m, call }, i) => {
    const y = top + ph + 50 + i * (cell + 24);
    const q = around(m, before);
    g.drawImage(a, q.x, q.y, q.s, q.s, M, y, cell, cell);
    g.drawImage(b, q.x, q.y, q.s, q.s, M + cell + 12, y, cell, cell);
    g.fillStyle = "#253122";
    font(40);
    g.fillText(`Mark ${i + 1}`, M + cell * 2 + 50, y + 44);
    font(26, 500);
    g.fillText(call, M + cell * 2 + 50, y + 88);
  });
  font(20, 500);
  g.fillText("Made with Already There. The software finds changes. A person decides what they mean.", M, H - 34);
  return new Promise((ok, no) => c.toBlob((v) => (v ? ok(v) : no(new Error("no picture"))), "image/png"));
}
