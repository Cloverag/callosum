"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { useMemoLook } from "@/lib/look";
import { cn } from "@/lib/utils";

/**
 * Memo, the elephant that never forgets. One animal in two drawings with the same proportions: flat, and built
 * of blocks that can be turned round. It wears the ribbon colour of the chosen combination (`--memo`).
 */

/** Flat, face on. `face` is the head alone, for the size of an icon. */
export function MemoFlat({ className, face = false }: { className?: string; face?: boolean }) {
  return (
    <svg viewBox={face ? "0 0 20 13" : "0 0 20 18"} shapeRendering={face ? "auto" : "crispEdges"} className={cn("memo", className)} aria-hidden>
      <g className="fill-memo-shade">
        <rect x="4" y="9" width="12" height="6" />
        <rect x="0" y="2" width="5" height="8" />
        <rect x="15" y="2" width="5" height="8" />
      </g>
      <g className="fill-memo-light">
        <rect x="1" y="4" width="3" height="4" />
        <rect x="16" y="4" width="3" height="4" />
      </g>
      <g className="fill-memo">
        <rect x="4.5" y="13" width="3" height="5" />
        <rect x="12.5" y="13" width="3" height="5" />
      </g>
      <rect x="8" y="0" width="4" height="1" className="fill-memo-shade" />
      <rect x="4" y="1" width="12" height="10" className="fill-memo" />
      <g className="fill-memo-ink">
        <rect x="6" y="4" width="1.5" height="2.5" />
        <rect x="12.5" y="4" width="1.5" height="2.5" />
      </g>
      <g className="fill-white">
        <rect x="6" y="10" width="1" height="2" />
        <rect x="13" y="10" width="1" height="2" />
      </g>
      {/* The trunk, in the colour of the head and with a dark edge, as on the one made of blocks. */}
      <g className="fill-memo-shade">
        <rect x="8" y="7" width="4" height="10" />
        <rect x="8" y="14" width="6" height="3" />
      </g>
      <g className="fill-memo">
        <rect x="8.5" y="6.5" width="3" height="10" />
        <rect x="8.5" y="14.5" width="5" height="2" />
      </g>
    </svg>
  );
}

/** Middle, size and colour of each block, in em. y points down and z points at the reader. */
type Block = [x: number, y: number, z: number, w: number, h: number, d: number, colour?: string, turn?: number];
const BODY: Block[] = [
  [0, 1, -5, 9, 8, 10],
  [0, 0.2, -5.9, 9.7, 8.4, 5.6, "var(--memo-cloth)"],
  ...[-2.8, 2.8].flatMap((x) => [-1.8, -8.2].map((z): Block => [x, 6.6, z, 2.8, 3.4, 2.8])),
  [0, 0.6, -10.3, 0.8, 4, 0.6],
];
const HEAD: Block[] = [
  [0, -3, 3, 9, 8, 7],
  [0, -7.3, 3.4, 2.4, 1, 2.4],
  [-6.4, -3.2, 1.8, 5.4, 7.4, 1.2, undefined, 24],
  [6.4, -3.2, 1.8, 5.4, 7.4, 1.2, undefined, -24],
  [-6.2, -3, 2.45, 3.4, 4.8, 0.2, "var(--memo-light)", 24],
  [6.2, -3, 2.45, 3.4, 4.8, 0.2, "var(--memo-light)", -24],
  [-2.8, -3.6, 6.55, 1.2, 1.8, 0.3, "var(--memo-ink)"],
  [2.8, -3.6, 6.55, 1.2, 1.8, 0.3, "var(--memo-ink)"],
  [-2.5, -4.1, 6.75, 0.45, 0.45, 0.1, "white"],
  [3.1, -4.1, 6.75, 0.45, 0.45, 0.1, "white"],
  [-2.4, 1.4, 6.6, 0.9, 1.8, 1.2, "white"],
  [2.4, 1.4, 6.6, 0.9, 1.8, 1.2, "white"],
  [0, 0.2, 7.3, 2.9, 3, 1.8],
  [0, 2.8, 7.6, 2.6, 2.6, 1.8],
  [0, 4.8, 8.4, 2.5, 1.8, 3.2],
  [0, 3.9, 10.3, 2.4, 2.2, 1.4],
];

/** Which way each side of a block faces, and how much light it gets. */
const SIDES = [
  ["", "front", 0],
  ["rotateY(180deg)", "front", -26],
  ["rotateY(90deg)", "side", -20],
  ["rotateY(-90deg)", "side", -10],
  ["rotateX(90deg)", "flat", 22],
  ["rotateX(-90deg)", "flat", -34],
] as const;

function Blocks({ of }: { of: Block[] }) {
  return of.map(([x, y, z, w, h, d, colour = "var(--memo)", turn = 0], i) => (
    <span key={i} className="absolute transform-3d" style={{ transform: `translate3d(${x}em, ${y}em, ${z}em) rotateY(${turn}deg)` }}>
      {SIDES.map(([way, face, light], n) => {
        const [wide, tall, out] = face === "front" ? [w, h, d] : face === "side" ? [d, h, w] : [w, d, h];
        const style: CSSProperties = {
          width: `${wide}em`,
          height: `${tall}em`,
          marginLeft: `${-wide / 2}em`,
          marginTop: `${-tall / 2}em`,
          transform: `${way} translateZ(${out / 2}em)`,
          background: `color-mix(in srgb, ${colour}, ${light < 0 ? "black" : "white"} ${Math.abs(light)}%)`,
        };
        return <span key={n} className="absolute backface-hidden" style={style} />;
      })}
    </span>
  ));
}

const FRONT = -34;
const TRICKS = ["memo-nod", "memo-hop", "memo-spin"];
/** What Memo can say, and what pressing "Show me" asks the panel. */
export type MemoLine = { text: string; ask?: string };

/**
 * Memo to play with. A press: a trick, and the next thing it has to say. A drag, or the arrow keys, turns the
 * one made of blocks. Size it with the font size: it is about 20em wide and 18em tall.
 */
export function Memo({ lines = [], say, className, figure, small = false, bubble = "right-full top-0 mr-3", tail = "before:top-4 before:-right-1.5" }: {
  lines?: MemoLine[];
  say?: (text: string) => void;
  className?: string;
  /** Where the animal stands, when not where its words do. */
  figure?: string;
  /** Too few pixels for blocks on a narrow page: there it is flat. */
  small?: boolean;
  /** Where the words go. */
  bubble?: string;
  /** Which side of them points at the animal. */
  tail?: string;
}) {
  const look = useMemoLook();
  const [presses, setPresses] = useState(0);
  const [turn, setTurn] = useState(FRONT);
  const [quiet, setQuiet] = useState(true);
  const drag = useRef<{ x: number; from: number } | null>(null);
  const dragged = useRef(false);
  const back = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(back.current), []);
  if (look === "off") return null;

  const trick = presses ? TRICKS[(presses - 1) % TRICKS.length] : undefined;
  const line = !quiet && lines.length > 0 ? lines[(presses - 1) % lines.length] : undefined;

  function press() {
    if (dragged.current) return void (dragged.current = false); // the end of a turn is not a press
    setPresses((n) => n + 1);
    setTurn(FRONT); // it talks to the reader, not away from them
    setQuiet(false);
  }
  function move(e: PointerEvent) {
    const d = drag.current;
    if (!d || look !== "3d") return;
    if (Math.abs(e.clientX - d.x) > 4) dragged.current = true;
    if (dragged.current) setTurn(d.from + (e.clientX - d.x) * 0.8);
  }
  /** Let go: it looks away for a moment, then turns to the reader again. */
  function release() {
    drag.current = null;
    if (dragged.current) back.current = setTimeout(() => setTurn(FRONT), 2000);
  }
  function key(e: KeyboardEvent) {
    if (e.key === "Escape" && line) {
      e.stopPropagation();
      setQuiet(true);
    }
    if (look === "3d" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      setTurn((t) => t + (e.key === "ArrowLeft" ? -20 : 20));
    }
  }

  return (
    <div className={cn("memo relative w-fit text-[0.5rem]", className)} onKeyDown={key} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setQuiet(true)}>
      <button
        type="button"
        aria-label={`Memo the elephant${lines.length ? ", says something" : ""}`}
        title={look === "3d" ? "Press me, or drag to turn me" : "Press me"}
        onClick={press}
        onPointerDown={(e) => {
          dragged.current = false;
          clearTimeout(back.current);
          drag.current = { x: e.clientX, from: turn };
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        data-memo
        onPointerMove={move}
        onPointerUp={release}
        onPointerCancel={release}
        className={cn("relative block h-[18em] w-[20em] cursor-pointer touch-pan-y rounded-(--radius-card) select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current", figure)}
      >
        {look === "2d" && <span className="absolute inset-x-[4em] bottom-0 h-[1.4em] rounded-full bg-black/20 blur-[0.3em]" aria-hidden />}
        {/* A new key plays the trick again. */}
        <span key={presses} className={cn("absolute inset-0 transform-3d", trick !== "memo-nod" && trick)} aria-hidden>
          {look === "2d" ? (
            <MemoFlat className={cn("absolute inset-x-[1em] bottom-[0.8em] h-[16.2em] w-[18em]", trick === "memo-nod" && trick)} />
          ) : (
            <>
            {small && <MemoFlat className="absolute inset-x-[1em] bottom-[0.8em] h-[16.2em] w-[18em] @3xl:hidden" />}
            <span className={cn("absolute inset-0 perspective-[60em]", small && "@max-3xl:hidden")}>
              <span className={cn("absolute top-[8.6em] left-1/2 transform-3d", turn === FRONT && "transition-transform duration-(--duration-reveal) ease-(--ease-out-quart)")} style={{ transform: `rotateX(-14deg) rotateY(${turn}deg) scale(0.92)` }}>
                {/* On the ground under all four feet, so it turns with them. */}
                <span className="absolute h-[15em] w-[11em] rounded-[4em] bg-black/30 blur-[0.8em]" style={{ transform: "translate3d(-5.5em, 0.8em, -4em) rotateX(90deg)" }} />
                <Blocks of={BODY} />
                <span className={cn("absolute transform-3d", trick === "memo-nod" && trick)}><Blocks of={HEAD} /></span>
              </span>
            </span>
            </>
          )}
        </span>
      </button>
      <div aria-live="polite" className={cn("absolute z-10 w-60 max-w-[70vw]", bubble)}>
        {line && (
          <div key={presses} className={cn("rise-in relative rounded-(--radius-card) border border-border bg-surface-raised p-3 text-left text-sm text-foreground", "before:absolute before:size-3 before:rotate-45 before:border-t before:border-r before:border-border before:bg-surface-raised", tail)}>
            <p className="text-pretty">{line.text}</p>
            {line.ask && say && (
              <button
                type="button"
                onClick={() => {
                  setQuiet(true);
                  say(line.ask!);
                }}
                className="mt-1 -mb-1 min-h-8 font-semibold text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                Show me
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
