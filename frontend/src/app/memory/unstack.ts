/** A name is some four times as wide as it is tall, so the layout is worked out in circles and then pressed flat. */
export const FLAT = 0.55;

/** Room for the widest name on two lines, and its kind. */
const BOX = { w: 208, h: 84 };

/** The simulation knows circles and the names are boxes. Whatever still overlaps is moved apart, the shorter way. */
export function unstack(nodes: { x?: number; y?: number }[]) {
  for (let round = 0, moved = true; moved && round < 200; round++) {
    moved = false;
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const [a, b] = [nodes[i], nodes[j]];
        const dx = b.x! - a.x!;
        const dy = (b.y! - a.y!) * FLAT;
        const [ox, oy] = [BOX.w - Math.abs(dx), BOX.h - Math.abs(dy)];
        if (ox <= 0.5 || oy <= 0.5) continue;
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
