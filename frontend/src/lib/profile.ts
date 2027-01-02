import { apiPatch } from "@/lib/http";
import type { Sensitivity } from "@/lib/documents";

/** What a company and a person say about themselves. Both are read with the session, in `/auth/context`. */

export type Company = {
  name: string;
  stage: string | null;
  industry: string | null;
  time_zone: string | null;
  board_meets: string | null;
  /** The level a form starts on for a new document or note. `null`: every one is asked. */
  default_sensitivity: Sensitivity | null;
  /** How many days before its due date work counts as due soon, 0 to 60. */
  reminder_days: number;
  version: number;
};

/** Mirrors the CHECKs in migration `0038`, as `BOARD_MEETS` does. */
export const STAGES: Record<string, string> = {
  pre_seed: "Pre-seed",
  seed: "Seed",
  series_a: "Series A",
  series_b: "Series B",
  later: "Later than Series B",
};

export const BOARD_MEETS: Record<string, string> = {
  monthly: "Every month",
  every_two_months: "Every two months",
  quarterly: "Every quarter",
  twice_a_year: "Twice a year",
  as_needed: "When it is needed",
};

export const profileApi = {
  /** Founders and admins only. */
  updateCompany: (expected_version: number, changes: Partial<Omit<Company, "version">>) =>
    apiPatch<Company>("/company", { expected_version, ...changes }),
  /** The caller's own, whoever they are. */
  updateMine: (changes: Record<string, string | null>) => apiPatch("/profile", changes),
};

/** The zone this device keeps its clock in. */
export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export const zoneLabel = (zone: string) => zone.replaceAll("_", " ");

/** Every time zone, this device's first. `saved` is always among them, or a form would seem to have none. */
export function zoneOptions(saved?: string | null): { id: string; label: string }[] {
  const zones = new Set([deviceZone(), ...(saved ? [saved] : []), "UTC", ...Intl.supportedValuesOf("timeZone")]);
  return [...zones].map((id) => ({ id, label: zoneLabel(id) }));
}

/** An instant as the clock shows it there, with the day when that is another one than here. */
export function timeIn(zone: string, at: Date): string {
  const day = (timeZone?: string) => at.toLocaleDateString(undefined, { weekday: "long", timeZone });
  const time = at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZone: zone });
  return day(zone) === day() ? time : `${time} on ${day(zone)}`;
}
