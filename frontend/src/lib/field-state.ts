/**
 * The states a *value* can be in that are not "here it is".
 *
 * ---------------------------------------------------------------------------
 * WHY THIS EXISTS
 * ---------------------------------------------------------------------------
 * `docs/ux/dashboard-content-spec.md` defines seven states every widget must
 * handle. Three of them — loading, empty, error — are *rendering* states, and
 * React gives them a structural home: `loading.tsx`, an empty branch, and
 * `error.tsx`. The other four are **data** states. They are properties of the
 * value itself, they survive a page reload, and no boundary can infer them.
 *
 * Before this file they were encoded as `T | null` and re-interpreted at each
 * call site. `memory-health.tsx` is the cautionary example: `pendingReview`
 * and `quarantined` were both `number | null`, and each rendered the em dash
 * and its explanation through a ternary that repeated the measured-case hint
 * in both branches. Four copies of the same reasoning, in one card. The next
 * surface to read those fields would have had to rediscover it, and the surface
 * after that would have printed `0`.
 *
 * The rule this encodes, from the spec:
 *
 *     A COUNT THAT WAS NEVER COUNTED IS NOT A ZERO.
 *
 * A `FieldState` cannot be rendered without deciding what to do about that,
 * because there is no numeric value to reach for until you have narrowed the
 * union.
 */

/** Spec states 4 and 5, plus the ordinary case. */
export type FieldState<T> =
  | { readonly status: "measured"; readonly value: T }
  /** State 4. `reason` is required — an unexplained em dash is indistinguishable from a bug. */
  | { readonly status: "not_measured"; readonly reason: string }
  /**
   * State 5. The count is disclosed, the content is not.
   *
   * `count` is the whole disclosure: how many items this caller's clearance
   * excluded. Silent withholding is the failure the product exists to prevent,
   * and a title would leak the thing being withheld, so a number it is.
   */
  | { readonly status: "withheld"; readonly count: number };

export function measured<T>(value: T): FieldState<T> {
  return { status: "measured", value };
}

export function notMeasured<T>(reason: string): FieldState<T> {
  return { status: "not_measured", reason };
}

export function withheld<T>(count: number): FieldState<T> {
  return { status: "withheld", count };
}

/**
 * Bridges the `T | null` fields that already exist.
 *
 * Every `null` in `lib/insights.ts` carries a written justification in a comment
 * beside it; this is where that justification stops being a comment and becomes
 * a value the UI is obliged to render. Migration is per-field, so the two shapes
 * can coexist while surfaces are converted.
 */
export function fromNullable<T>(value: T | null | undefined, reason: string): FieldState<T> {
  return value === null || value === undefined ? notMeasured<T>(reason) : measured(value);
}

export function isMeasured<T>(
  state: FieldState<T>,
): state is { readonly status: "measured"; readonly value: T } {
  return state.status === "measured";
}
