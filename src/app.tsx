import "@fontsource-variable/schibsted-grotesk";
import "./style.css";
import { type PointerEvent, StrictMode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { around, read, sheet, toCanvas } from "./pictures.ts";
import { samples } from "./samples.ts";
import { type Hit, hurt, type Kind, reshoot } from "./scene.ts";
import score from "./score.json" with { type: "json" };
import type { Mark, Picture, Report } from "./vision.ts";

const TOOLS: { kind: Kind; name: string }[] = [
  { kind: "scratch", name: "Scratch" },
  { kind: "chip", name: "Chip" },
  { kind: "stain", name: "Stain" },
];
const START: Record<string, Hit[]> = {
  "148803": [
    {
      kind: "scratch",
      points: [
        [250, 345],
        [282, 325],
        [318, 322],
      ],
      size: 1.8,
      dark: false,
    },
    { kind: "chip", points: [[520, 190]], size: 8, dark: true },
  ],
};
const count = (n: number, one: string) =>
  `${["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"][n] ?? n} ${one}${n === 1 ? "" : "s"}`;
const share = ([a, b]: number[]) => `${Math.round((100 * a) / b)}%`;

/** Runs the detector off the main thread and drops answers to old questions. */
function useDetector() {
  const worker = useRef<Worker | null>(null);
  const latest = useRef(0);
  const waiting = useRef<((r: Report) => void) | null>(null);
  useEffect(() => {
    const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<{ id: number; report: Report }>) => {
      if (e.data.id === latest.current) waiting.current?.(e.data.report);
    };
    worker.current = w;
    return () => w.terminate();
  }, []);
  return useCallback((before: Picture, after: Picture, care: number, then: (r: Report) => void) => {
    waiting.current = then;
    worker.current?.postMessage({ id: ++latest.current, before, after, care });
  }, []);
}

function App() {
  const [own, setOwn] = useState(false);
  const [id, setId] = useState<string>(samples[0].id);
  const [hits, setHits] = useState<Hit[]>(START[samples[0].id]);
  const [tool, setTool] = useState<Kind>("scratch");
  const [shadow, setShadow] = useState(true);
  const [seed, setSeed] = useState(11);
  const [before, setBefore] = useState<Picture | null>(null);
  const [after, setAfter] = useState<Picture | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [busy, setBusy] = useState(true);
  const [care, setCare] = useState(0.5);
  const [split, setSplit] = useState(26);
  const [calls, setCalls] = useState<Record<number, string>>({});
  const [said, setSaid] = useState("");
  const detect = useDetector();
  const sample = samples.find((s) => s.id === id) ?? samples[0];

  const run = useCallback(
    (a: Picture, b: Picture, c: number) => {
      setBusy(true);
      setCalls({});
      detect(a, b, c, (r) => {
        setReport(r);
        setBusy(false);
      });
    },
    [detect],
  );
  const shoot = useCallback(
    (a: Picture, marks: Hit[], s: number, dark: boolean, c: number) => {
      const worn = marks.reduce((p, h, i) => hurt(p, h, i + 3), a);
      const { photo } = reshoot(worn, { angle: 0.75, light: 0.7, shadow: dark, noise: 1, seed: s });
      setAfter(photo);
      setDrawing(false);
      run(a, photo, c);
    },
    [run],
  );
  // Opens a museum photo, then takes the second photo of it.
  const open = useCallback(
    async (next: string, marks: Hit[]) => {
      setOwn(false);
      setId(next);
      setHits(marks);
      setBusy(true);
      setReport(null);
      const p = await read(`./samples/${next}.jpg`);
      setBefore(p);
      if (marks.length) shoot(p, marks, 11, true, 0.5);
      else {
        setAfter(null);
        setDrawing(true);
        setBusy(false);
      }
    },
    [shoot],
  );
  useEffect(() => {
    open(samples[0].id, START[samples[0].id]);
  }, [open]);

  const pick = async (which: "before" | "after", f?: File) => {
    if (!f) return;
    setSaid("");
    try {
      const p = await read(f);
      const a = which === "before" ? p : before;
      const b = which === "after" ? p : after;
      if (which === "before") setBefore(p);
      else setAfter(p);
      setReport(null);
      if (a && b) run(a, b, care);
    } catch {
      setSaid("That file could not be opened as a photo. Try a JPEG or PNG.");
    }
  };
  const marks = useMemo(() => (report?.ok ? report.marks.filter((m) => m.kind === "mark").slice(0, 9) : []), [report]);
  const lights = report?.ok ? report.marks.filter((m) => m.kind === "light").length : 0;
  const near = (h: Hit, m: Mark) => h.points.some(([x, y]) => x > m.x - 14 && x < m.x + m.w + 14 && y > m.y - 14 && y < m.y + m.h + 14);
  const got = hits.filter((h) => marks.some((m) => near(h, m))).length;

  let title = "Looking for changes";
  let note = "Matching the two photos and canceling out the light.";
  if (own && !(before && after)) {
    title = "Add your two photos";
    note = "Photograph the same thing from about the same spot. Your photos stay on this device.";
  } else if (drawing) {
    title = hits.length ? `${count(hits.length, "mark")} added` : `Damage this ${sample.name.toLowerCase()}`;
    note = "Drag on the photo to add a mark. Then take the second photo and see if the computer finds it.";
  } else if (!busy && report && !report.ok) {
    title = "These photos do not match";
    note = report.why;
  } else if (!busy && report?.ok) {
    if (own) {
      title = marks.length ? `${count(marks.length, "new mark")} found` : "Nothing new here";
      note = marks.length
        ? "Check each one below. The software finds changes, and you decide what they mean."
        : "No change was strong enough to report. A plain or glossy surface can hide faint marks.";
    } else {
      title =
        hits.length === 0
          ? marks.length
            ? "A false alarm"
            : "Nothing new, and it knows"
          : got === hits.length
            ? `Found ${hits.length === 1 ? "the mark" : hits.length === 2 ? "both marks" : `all ${hits.length} marks`}`
            : `Found ${got} of ${hits.length} marks`;
      const wrong = marks.filter((m) => !hits.some((h) => near(h, m))).length;
      note = `The camera moved${shadow ? " and a shadow fell across the photo" : ""}. ${wrong ? `${count(wrong, "spot")} here ${wrong === 1 ? "was" : "were"} not real damage.` : `Nothing else was flagged${shadow ? ", not even the shadow" : ""}.`}`;
    }
  }
  const exportSheet = async () => {
    if (!before || !report?.ok) return;
    await document.fonts.ready;
    const blob = await sheet(
      own ? "Condition report" : sample.credit,
      before,
      report.aligned,
      marks.map((mark, i) => ({ mark, call: calls[i] ?? "Not reviewed yet" })),
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "condition-report.png";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    setSaid("Report saved");
  };
  const oneForMe = () => {
    if (!before) return;
    const r = () => 0.3 + Math.random() * 0.4;
    const x = before.width * r();
    const y = before.height * r();
    add(
      tool === "scratch"
        ? [
            [x, y],
            [x + 34, y + 18],
          ]
        : [[x, y]],
    );
  };
  const add = (points: [number, number][]) => {
    if (!before || hits.length >= 6) return;
    const [x, y] = points[0].map(Math.round);
    const o = (y * before.width + x) * 4;
    const dark = before.data[o] + before.data[o + 1] + before.data[o + 2] > 330;
    setHits([...hits, { kind: tool, points, size: tool === "scratch" ? 1.7 : 9, dark }]);
  };

  return (
    <>
      <main>
        <Stage
          before={before}
          after={report?.ok ? report.aligned : null}
          raw={after}
          hits={own ? [] : hits}
          marks={marks}
          split={split}
          setSplit={setSplit}
          drawing={drawing && !own}
          tool={tool}
          onDraw={add}
          busy={busy}
        />
        <section className="say">
          <h1>{title}</h1>
          <p className="lede" aria-live="polite">
            {note}
          </p>
          {!own && drawing && (
            <div className="tools">
              <fieldset className="choice">
                <legend>What kind of mark?</legend>
                {TOOLS.map((t) => (
                  <button key={t.kind} type="button" aria-pressed={tool === t.kind} onClick={() => setTool(t.kind)}>
                    {t.name}
                  </button>
                ))}
              </fieldset>
              <div className="row">
                <button type="button" onClick={oneForMe} disabled={hits.length >= 6}>
                  Add one for me
                </button>
                <button type="button" onClick={() => setHits(hits.slice(0, -1))} disabled={!hits.length}>
                  Undo
                </button>
              </div>
              <label className="check">
                <input type="checkbox" checked={shadow} onChange={(e) => setShadow(e.target.checked)} />
                <span>Cast a shadow on the second photo</span>
              </label>
              <button
                type="button"
                className="main"
                onClick={() => {
                  const s = seed + 1;
                  setSeed(s);
                  if (before) shoot(before, hits, s, shadow, care);
                }}
              >
                Take the second photo
              </button>
            </div>
          )}
          {!own && !drawing && (
            <div className="row">
              <button
                type="button"
                className="main"
                disabled={!report}
                onClick={() => {
                  setHits([]);
                  setDrawing(true);
                  setReport(null);
                }}
              >
                Make your own marks
              </button>
              <button
                type="button"
                disabled={!report}
                onClick={() => {
                  const s = seed + 1;
                  setSeed(s);
                  if (before) shoot(before, hits, s, shadow, care);
                }}
              >
                Move the camera again
              </button>
            </div>
          )}
          {own && (
            <div className="files">
              {(["before", "after"] as const).map((w) => (
                <label key={w} className="file">
                  <span>{w === "before" ? "First photo" : "Second photo"}</span>
                  <input type="file" accept="image/*" onChange={(e) => pick(w, e.target.files?.[0])} />
                </label>
              ))}
              <p role="alert">{said}</p>
            </div>
          )}
          <fieldset className="choice things">
            <legend>Photo</legend>
            {samples.map((s) => (
              <button key={s.id} type="button" aria-pressed={!own && s.id === id} onClick={() => open(s.id, START[s.id] ?? [])}>
                {s.name}
              </button>
            ))}
            <button
              type="button"
              aria-pressed={own}
              onClick={() => {
                setOwn(true);
                setDrawing(false);
                setHits([]);
                setBefore(null);
                setAfter(null);
                setReport(null);
                setBusy(false);
              }}
            >
              Use my own two photos
            </button>
          </fieldset>
          {(report?.ok || (!own && !drawing)) && (
            <label className="slider">
              <span>How faint a mark to report</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.25}
                value={care}
                aria-valuetext={["Only strong marks", "Clear marks", "Balanced", "Faint marks", "Everything"][care * 4]}
                onChange={(e) => {
                  const c = Number(e.target.value);
                  setCare(c);
                  if (before && after) run(before, after, c);
                }}
              />
              <small>
                {["Only strong marks", "Clear marks", "Balanced", "Faint marks, with more false alarms", "Everything, with the most false alarms"][care * 4]}
              </small>
            </label>
          )}
        </section>
      </main>
      {report?.ok && before && marks.length > 0 && (
        <section className="proof" aria-labelledby="proof">
          <h2 id="proof">Look before you charge anyone</h2>
          <p>Each change is shown at the same spot in both photos. Decide what it is, then save the report.</p>
          <ol>
            {marks.map((m, i) => (
              <li key={`${m.x}-${m.y}`}>
                <Crop p={before} m={m} name={`Mark ${i + 1}, before`} />
                <Crop p={report.aligned} m={m} name={`Mark ${i + 1}, after`} />
                <fieldset className="choice">
                  <legend>Mark {i + 1}</legend>
                  {["New damage", "Already there", "Not damage"].map((c) => (
                    <button key={c} type="button" aria-pressed={calls[i] === c} onClick={() => setCalls({ ...calls, [i]: c })}>
                      {c}
                    </button>
                  ))}
                </fieldset>
              </li>
            ))}
          </ol>
          <div className="row">
            <button type="button" className="main" onClick={exportSheet}>
              Save the report
            </button>
            <span role="status">{said || (lights ? `${count(lights, "change")} in the light ${lights === 1 ? "was" : "were"} set aside.` : "")}</span>
          </div>
        </section>
      )}
      {!own && !drawing && !report && <div className="proof hold" />}
      <Score />
      <section className="how" aria-labelledby="how">
        <h2 id="how">How it sees</h2>
        <ol>
          <li>
            <h3>Find corners</h3>
            <p>It picks up to a few thousand small, busy spots in each photo and describes each with 256 yes or no questions about brightness.</p>
          </li>
          <li>
            <h3>Match them</h3>
            <p>
              {report?.ok
                ? `In this pair, ${report.matched} spots agreed on one camera move.`
                : "Spots with the same answers are the same place on the object."}{" "}
              If too few agree, it says so and stops.
            </p>
          </li>
          <li>
            <h3>Undo the move</h3>
            <p>It lays the second photo over the first, then nudges each small patch, because real objects are not flat.</p>
          </li>
          <li>
            <h3>Subtract the light</h3>
            <p>A shadow is darker on one side only. A scratch has the same light on both sides. That difference tells them apart.</p>
          </li>
        </ol>
      </section>
      <footer>
        <p>
          Every photo is processed on your device and is never uploaded. Sample photo: <a href={sample.url}>{sample.credit}</a>, from the Cleveland Museum of
          Art, public domain.
        </p>
        <p>
          By <a href="https://github.com/rbbtz">Rob Betz</a>. <a href="https://github.com/rbbtz/already-there">See the code</a>.
        </p>
      </footer>
    </>
  );
}

function Stage(p: {
  before: Picture | null;
  after: Picture | null;
  raw: Picture | null;
  hits: Hit[];
  marks: Mark[];
  split: number;
  setSplit: (v: number) => void;
  drawing: boolean;
  tool: Kind;
  onDraw: (q: [number, number][]) => void;
  busy: boolean;
}) {
  const left = useRef<HTMLCanvasElement>(null);
  const right = useRef<HTMLCanvasElement>(null);
  const [line, setLine] = useState<[number, number][]>([]);
  const w = p.before?.width ?? 720;
  const h = p.before?.height ?? 551;
  const shown = useMemo(() => (p.before && p.drawing ? p.hits.reduce((a, x, i) => hurt(a, x, i + 3), p.before) : p.before), [p.before, p.drawing, p.hits]);
  useEffect(() => {
    const c = left.current;
    if (!c || !shown) return;
    c.width = shown.width;
    c.height = shown.height;
    c.getContext("2d")?.drawImage(toCanvas(shown), 0, 0);
  }, [shown]);
  useEffect(() => {
    const c = right.current;
    const q = p.after ?? null;
    if (!c || !q) return;
    c.width = q.width;
    c.height = q.height;
    c.getContext("2d")?.drawImage(toCanvas(q), 0, 0);
  }, [p.after]);
  const at = (e: PointerEvent<HTMLElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * w, ((e.clientY - r.top) / r.height) * h];
  };
  const both = p.after && !p.drawing;
  return (
    <div className="stage" style={{ aspectRatio: `${w} / ${h}`, ["--ratio" as string]: w / h }}>
      <div
        className={p.drawing ? "photo pen" : "photo"}
        onPointerDown={(e) => {
          if (!p.drawing) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setLine([at(e)]);
        }}
        onPointerMove={(e) => line.length > 0 && setLine([...line, at(e)])}
        onPointerUp={() => {
          if (!line.length) return;
          const a = line[0];
          const end = line[line.length - 1];
          const long = Math.hypot(end[0] - a[0], end[1] - a[1]);
          // Keep a handful of points: enough for a curve, few enough to stay smooth.
          const few = line.filter((_, i) => i % Math.ceil(line.length / 8) === 0).concat([end]);
          p.onDraw(p.tool === "scratch" ? (long < 6 ? [a, [a[0] + 26, a[1] + 14]] : few) : [a]);
          setLine([]);
        }}
        onPointerCancel={() => setLine([])}
      >
        <canvas ref={left} role="img" aria-label={p.drawing ? "The object, ready for you to add marks" : "The first photo"} />
        {both && <canvas ref={right} role="img" aria-label="The second photo, lined up with the first" style={{ clipPath: `inset(0 0 0 ${p.split}%)` }} />}
        <svg viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
          {line.length > 1 && <polyline points={line.map((q) => q.join(",")).join(" ")} />}
          {both &&
            p.marks.map((m, i) => {
              const g = 9;
              return (
                <g key={`${m.x}-${m.y}`}>
                  <rect x={m.x - g} y={m.y - g} width={m.w + g * 2} height={m.h + g * 2} />
                  <circle cx={m.x - g} cy={m.y - g} r="15" />
                  <text x={m.x - g} y={m.y - g + 7}>
                    {i + 1}
                  </text>
                </g>
              );
            })}
          {both && <line x1={(p.split / 100) * w} x2={(p.split / 100) * w} y1="0" y2={h} />}
        </svg>
        {both && (
          <>
            <span className="tag" style={{ left: 0, opacity: p.split > 16 ? 1 : 0 }}>
              Before
            </span>
            <span className="tag" style={{ right: 0, opacity: p.split < 84 ? 1 : 0 }}>
              After
            </span>
            <input
              className="wipe"
              type="range"
              min={0}
              max={100}
              value={p.split}
              aria-label="Slide between the first and second photo"
              onChange={(e) => p.setSplit(Number(e.target.value))}
            />
          </>
        )}
        {p.busy && <span className="wait">Comparing</span>}
      </div>
    </div>
  );
}

function Crop({ p, m, name }: { p: Picture; m: Mark; name: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const g = ref.current?.getContext("2d");
    if (!g) return;
    const q = around(m, p);
    g.imageSmoothingQuality = "high";
    g.drawImage(toCanvas(p), q.x, q.y, q.s, q.s, 0, 0, 320, 320);
  }, [p, m]);
  return (
    <figure>
      <canvas ref={ref} width={320} height={320} role="img" aria-label={name} />
      <figcaption>{name.split(", ")[1] === "before" ? "Before" : "After"}</figcaption>
    </figure>
  );
}

function Score() {
  const kinds = ["scratch", "chip", "stain"] as const;
  return (
    <section className="score" aria-labelledby="score">
      <h2 id="score">
        It found {share(score.found)} of marks and raised {score.clean[1] - score.clean[0] === 0 ? "no" : score.clean[1] - score.clean[0]} false alarms on
        undamaged objects
      </h2>
      <p>
        I tested it on {score.photos} photos it was not tuned on, {score.lined[1]} times. Each time the camera moved and the light changed. {score.clean[1]} of
        those had no new damage, and it stayed quiet on {score.clean[0] === score.clean[1] ? "every one" : score.clean[0]}. Comparing the same photos pixel by
        pixel would have flagged {score.plain}% of the picture. In {score.extra[0]} runs it also boxed one or two spots that were not damage.
      </p>
      <table>
        <caption>Marks found, out of {score.kinds[0].found[1]} each</caption>
        <thead>
          <tr>
            <th scope="col">Kind</th>
            <th scope="col">Small</th>
            <th scope="col">Large</th>
          </tr>
        </thead>
        <tbody>
          {kinds.map((k) => (
            <tr key={k}>
              <th scope="row">{TOOLS.find((t) => t.kind === k)?.name}</th>
              {[false, true].map((b) => {
                const f = score.kinds.find((q) => q.kind === k && q.big === b)?.found ?? [0, 1];
                return (
                  <td key={String(b)}>
                    <span className="bar" style={{ ["--v" as string]: `${(100 * f[0]) / f[1]}%` }}>
                      {f[0]}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="fine">
        The marks, camera moves and shadows in this test were made by software on real photographs. Glossy cars in a parking lot are harder, and I have not
        tested those.
      </p>
    </section>
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
