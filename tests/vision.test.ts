import { readFileSync } from "node:fs";
import jpeg from "jpeg-js";
import { describe, expect, it } from "vitest";
import { hurt, reshoot } from "../src/scene.ts";
import score from "../src/score.json" with { type: "json" };
import { compare, move, type Picture, solve } from "../src/vision.ts";

const load = (id: string): Picture => {
  const p = jpeg.decode(readFileSync(`bench/${id}.jpg`), { useTArray: true });
  return { width: p.width, height: p.height, data: new Uint8ClampedArray(p.data) };
};
const cabinet = load("148803");
const shot = { angle: 0.8, light: 0.8, shadow: true, noise: 1, seed: 5 };

describe("camera move", () => {
  it("recovers a known move from its own points", () => {
    const H = [1.05, 0.04, 12, -0.03, 0.97, -8, 0.00005, -0.00003, 1];
    const ps = [
      [0, 0],
      [700, 10],
      [690, 500],
      [20, 480],
      [350, 260],
    ].map(([ax, ay]) => {
      const [bx, by] = move(H, ax, ay);
      return { ax, ay, bx, by, d: 0 };
    });
    solve(ps)?.forEach((v, i) => {
      expect(v).toBeCloseTo(H[i], 5);
    });
  });
  it("gives up on points that all sit in one place", () => {
    const p = { ax: 1, ay: 1, bx: 1, by: 1, d: 0 };
    expect(solve([p, p, p, p])).toBeNull();
  });
});

describe("compare", () => {
  it("finds a new chip after the camera and light change, and nothing else", () => {
    const worn = hurt(cabinet, { kind: "chip", points: [[520, 190]], size: 9, dark: true });
    const r = compare(cabinet, reshoot(worn, shot).photo);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const marks = r.marks.filter((m) => m.kind === "mark");
    expect(marks).toHaveLength(1);
    expect(marks[0].x).toBeLessThan(520);
    expect(marks[0].x + marks[0].w).toBeGreaterThan(520);
  });
  it("reports nothing on an undamaged object under a shadow", () => {
    const r = compare(cabinet, reshoot(cabinet, shot).photo);
    expect(r.ok && r.marks.filter((m) => m.kind === "mark")).toEqual([]);
  });
  it("recovers the true camera move to within two pixels", () => {
    const { photo, H } = reshoot(cabinet, shot);
    const r = compare(cabinet, photo);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const [ax, ay] = move(H, 360, 270);
    const [bx, by] = move(r.h, 360, 270);
    expect(Math.hypot(ax - bx, ay - by)).toBeLessThan(2);
  });
  it("refuses to compare two different things", () => {
    expect(compare(cabinet, load("161699")).ok).toBe(false);
  });
  it("refuses a blank wall instead of guessing", () => {
    const blank: Picture = { width: 400, height: 300, data: new Uint8ClampedArray(400 * 300 * 4).fill(200) };
    expect(compare(blank, blank).ok).toBe(false);
  });
  it("gives the same answer twice", () => {
    const { photo } = reshoot(cabinet, shot);
    const a = compare(cabinet, photo);
    const b = compare(cabinet, photo);
    expect(a.ok && a.h).toEqual(b.ok && b.h);
  });
});

it("publishes a scorecard that adds up", () => {
  const sum = score.kinds.reduce((a, k) => [a[0] + k.found[0], a[1] + k.found[1]], [0, 0]);
  expect(sum).toEqual(score.found);
  expect(score.found[1] + score.clean[1]).toBe(score.lined[1]);
});
