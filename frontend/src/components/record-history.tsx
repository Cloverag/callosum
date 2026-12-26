"use client";

import { useState } from "react";
import { asApiError } from "@/components/ui/load-failed";
import { Button } from "@/components/ui/button";
import type { RecordHistory as History } from "@/lib/corrections";
import { loadFailedText } from "@/lib/error-text";
import type { ApiError } from "@/lib/http";
import { formatDate } from "@/lib/utils";

/** Where a record came from and every correction since, read only when somebody asks. */
export function RecordHistory({
  load,
  labels,
  show = (_field, value) => value,
}: {
  load: () => Promise<History>;
  /** Field name to the word a reader knows it by. */
  labels: Record<string, string>;
  /** Turns a stored value, such as a person's id, into words. */
  show?: (field: string, value: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<{ data?: History; error?: ApiError }>({});
  const { data, error } = state;

  function toggle() {
    setOpen(!open);
    if (open || data) return;
    setState({});
    load().then((d) => setState({ data: d }), (e) => setState({ error: asApiError(e) }));
  }

  return (
    <>
      <Button size="sm" variant="ghost" onClick={toggle} aria-expanded={open}>
        History
      </Button>
      {open && (
        <div className="w-full space-y-3 rounded-(--radius-control) bg-surface-sunken p-4 text-sm">
          {error ? (
            <p role="alert" className="text-foreground">{loadFailedText("The history", error)}</p>
          ) : !data ? (
            <p role="status" className="text-muted-foreground">Loading the history…</p>
          ) : (
            <>
              {data.source ? (
                <div>
                  <p className="text-foreground">
                    From the notes “{data.source.notes_title}”
                    {data.source.approved_by && `, approved by ${data.source.approved_by}`}
                  </p>
                  <blockquote className="mt-1 border-l-2 border-border-strong pl-3 text-muted-foreground">
                    “{data.source.quote}”
                  </blockquote>
                  <p className="mt-1 text-xs text-muted-foreground">The AI wrote: {data.source.suggested_text}</p>
                </div>
              ) : (
                <p className="text-muted-foreground">This did not come from meeting notes.</p>
              )}
              {data.corrections.length === 0 ? (
                <p className="text-muted-foreground">No corrections on record.</p>
              ) : (
                <ol className="space-y-3 border-t border-border pt-3">
                  {data.corrections.map((c) => (
                    <li key={c.id}>
                      {Object.entries(c.changes).map(([name, { from, to }]) => (
                        <p key={name} className="text-foreground">
                          {labels[name] ?? name}{" "}
                          {from === null ? "added: " : to === null ? "removed. It said " : "changed from "}
                          {from !== null && `“${show(name, from)}”`}
                          {from !== null && to !== null && " to "}
                          {to !== null && `“${show(name, to)}”`}
                        </p>
                      ))}
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {c.corrected_by ?? "Name not recorded"} · {formatDate(c.corrected_at)} · Reason: {c.reason}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
