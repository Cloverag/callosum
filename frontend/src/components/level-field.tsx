"use client";

import { useState } from "react";
import { useSession } from "@/components/session-gate";
import { INTAKE_SENSITIVITIES, SENSITIVITY_HINT, SENSITIVITY_LABEL, type Sensitivity } from "@/lib/documents";
import { cn } from "@/lib/utils";
import { WHO_SEES } from "../app/documents/who-sees";
import { control, field, label } from "../app/notes/notes-dialog";

/**
 * Who may read something new. It starts on the level the company chose in Settings, or on the first
 * more private one on offer. A company that chose none is asked each time (#143): a level nobody
 * picked would publish what nobody classified.
 */
export function useLevel(offered: readonly Sensitivity[] = INTAKE_SENSITIVITIES) {
  const usual = useSession()?.context.company?.default_sensitivity ?? null;
  const [chosen, setChosen] = useState<Sensitivity | null | undefined>(undefined);
  const start = usual === null ? null : (offered.find((level) => level >= usual) ?? null);
  const level = chosen === undefined ? start : chosen;
  return {
    offered,
    level,
    choose: setChosen,
    reset: () => setChosen(undefined),
    /** What to say about the company's level, next to the one that is chosen. */
    about:
      usual === null || level === null ? ""
      : level < usual ? ` Your company usually chooses ${SENSITIVITY_LABEL[usual]}, which is more private.`
      : chosen === undefined && level === usual ? " Your company starts here. You can change it."
      : "",
  };
}

/** The numbers are not shown: a refusal by the server names the level by its word too. */
export function LevelField({ id, name, state, unchosen }: {
  id: string;
  name: string;
  state: ReturnType<typeof useLevel>;
  /** Said while nothing is chosen. */
  unchosen?: React.ReactNode;
}) {
  const { offered, level, choose, about } = state;
  return (
    <div className={field}>
      <label className={label} htmlFor={id}>{name}</label>
      <select
        id={id}
        required
        aria-describedby={`${id}-note`}
        className={cn(control, level === null && "text-muted-foreground")}
        value={level === null ? "" : String(level)}
        onChange={(e) => choose(e.target.value === "" ? null : (Number(e.target.value) as Sensitivity))}
      >
        <option value="">Choose who may read it…</option>
        {offered.map((l) => (
          <option key={l} value={l}>{SENSITIVITY_LABEL[l]}: {SENSITIVITY_HINT[l]}</option>
        ))}
      </select>
      <p id={`${id}-note`} aria-live="polite" className="text-xs text-muted-foreground">
        {level === null ? unchosen : `${WHO_SEES[level]}.${about}`}
      </p>
    </div>
  );
}
