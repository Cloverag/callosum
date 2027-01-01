/** A name is some four times as wide as it is tall, so the layout is worked out in circles and then pressed flat. */
export const FLAT = 0.55;

/** Room for the widest name on two lines, and its kind. */
const BOX = { w: 208, h: 84 };

/** The simulation knows circles and the names are boxes. Whatever still overlaps is moved apart, the shorter way. */
export function unstack(nodes: { x?: number; y?: number }[]) {
  for (let round = 0, moved = true; moved && round < 200; round++) {
    moved = false;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        // No array is made here: tens of thousands of pairs a round, and most are far apart.
        const b = nodes[j];
        const dx = b.x! - a.x!;
        const ox = BOX.w - Math.abs(dx);
        if (ox <= 0.5) continue;
        const dy = (b.y! - a.y!) * FLAT;
        const oy = BOX.h - Math.abs(dy);
        if (oy <= 0.5) continue;
        moved = true;
        if (ox < oy) {
          const push = (ox / 2) * (dx < 0 ? -1 : 1);
          a.x! -= push;
          b.x! += push;
        } else {
          const push = (oy / 2 / FLAT) * (dy < 0 ? -1 : 1);
          a.y! -= push;
          b.y! += push;
        }
      }
    }
  }
}
