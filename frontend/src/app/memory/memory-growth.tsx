import type { MemoryGrowthPoint } from "@/lib/insights";

/**
 * How the record grew, one document at a time: a bar for what each document added, and a line for
 * the total. The order is the order they were added in, not time, because the graph has no dates.
 *
 * The SVG holds marks only. Text inside it would scale with the page, so every label is HTML.
 */
const VIEW_W = 720;
const VIEW_H = 180;
/** So the last point and the top of the line are not clipped. */
const PAD = { top: 8, right: 8, bottom: 4, left: 4 };

export function MemoryGrowth({ growth: points }: { growth: MemoryGrowthPoint[] }) {
  const last = points.at(-1);
  if (points.length < 2 || !last?.edges) {
    return (
      <section className="p-5 sm:p-6">
        <h2 className="text-sm font-semibold text-foreground">How it grew</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Charted once two documents have approved facts. A graph too large to read whole is not charted.
        </p>
      </section>
    );
  }

  const top = Math.ceil(last.edges / 10) * 10;
  const plotW = VIEW_W - PAD.left - PAD.right;
  const plotH = VIEW_H - PAD.top - PAD.bottom;
  const slot = plotW / (points.length - 1);
  const barW = Math.min(22, slot * 0.5);
  const x = (i: number) => PAD.left + slot * i;
  const y = (v: number) => PAD.top + plotH * (1 - v / top);
  const added = points.map((p, i) => p.edges - (points[i - 1]?.edges ?? 0));
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)} ${y(p.edges).toFixed(1)}`).join(" ");
  const ticks = [0, top / 2, top];

  return (
    <section className="p-5 sm:p-6">
      <h2 className="text-sm font-semibold text-foreground">How it grew</h2>
      <div className="mt-4 flex gap-2">
        <div className="relative w-7 shrink-0" aria-hidden>
          {ticks.map((t) => (
            <span
              key={t}
              className="absolute right-0 -translate-y-1/2 text-xs text-muted-foreground tabular-nums"
              style={{ top: `${(y(t) / VIEW_H) * 100}%` }}
            >
              {t}
            </span>
          ))}
        </div>
        <svg
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          className="min-w-0 flex-1"
          role="img"
          aria-label={`Connections on record after each of ${points.length} documents, ending at ${last.edges}.`}
        >
          {ticks.map((t) => (
            <line key={t} x1={PAD.left} x2={VIEW_W - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--border)" vectorEffect="non-scaling-stroke" />
          ))}
          {points.map((p, i) => added[i] > 0 && (
            <rect key={p.documentId} x={x(i) - barW / 2} y={y(added[i])} width={barW} height={y(0) - y(added[i])} rx={3} fill="var(--memory)" fillOpacity={0.25} />
          ))}
          <path d={line} fill="none" stroke="var(--memory)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          <circle cx={x(points.length - 1)} cy={y(last.edges)} r={4} fill="var(--memory)" stroke="var(--surface-raised)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
          {/* Wider than the marks, so a pointer finds the document's name. */}
          {points.map((p, i) => (
            <rect key={p.documentId} x={x(i) - slot / 2} y={PAD.top} width={slot} height={plotH} fill="transparent">
              <title>{`${p.label}: ${added[i]} added, ${p.edges} in all`}</title>
            </rect>
          ))}
        </svg>
      </div>
      <p className="mt-2 pl-9 text-xs text-muted-foreground">
        The line is every connection so far ({last.edges}). Each bar is what one document added, oldest on the left.
      </p>

      <details className="mt-3 pl-9">
        <summary className="cursor-pointer text-xs font-medium text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
          View as a table
        </summary>
        <table className="mt-2 w-full text-xs">
          <caption className="sr-only">Connections and names on record after each document</caption>
          <thead>
            <tr className="text-left text-muted-foreground">
              <th scope="col" className="py-1.5 font-medium">Document</th>
              <th scope="col" className="py-1.5 pl-3 text-right font-medium">Added</th>
              <th scope="col" className="py-1.5 pl-3 text-right font-medium">Connections</th>
              <th scope="col" className="py-1.5 pl-3 text-right font-medium">Names</th>
            </tr>
          </thead>
          <tbody className="text-foreground tabular-nums">
            {points.map((p, i) => (
              <tr key={p.documentId} className="border-t border-border align-top">
                <td className="py-1.5 break-words">{p.label}</td>
                <td className="py-1.5 pl-3 text-right">{added[i]}</td>
                <td className="py-1.5 pl-3 text-right">{p.edges}</td>
                <td className="py-1.5 pl-3 text-right">{p.entities}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
