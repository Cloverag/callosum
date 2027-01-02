"use client";

import { useState } from "react";
import { asApiError } from "@/components/ui/load-failed";
import { Button } from "@/components/ui/button";
import { DocumentLink } from "@/components/ui/document-link";
import { Entry } from "@/components/ui/entry";
import { Passage } from "@/components/ui/passage";
import type { RecordHistory as History } from "@/lib/corrections";
import { loadFailedText } from "@/lib/error-text";
import type { ApiError } from "@/lib/http";
import { formatDate } from "@/lib/utils";

/** Already inside an entry, so without the padding of its own. */
const flush = "p-0 sm:p-0";

/** Where a record came from and every correction since, read only when somebody asks. */
export function RecordHistory({
  of,
  load,
  labels,
  show = (_field, value) => value,
}: {
  /** The record's title, so that a list of these buttons can be told apart by ear. */
  of: string;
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
      <Button size="sm" variant="ghost" className="first:-ml-3" onClick={toggle} aria-expanded={open} aria-label={`History: ${of}`}>
        History
      </Button>
      {open && (
        <div className="w-full border-t border-border pt-4 text-sm">
          {error ? (
            <p role="alert" className="text-foreground">{loadFailedText("The history", error)}</p>
          ) : !data ? (
            <p role="status" className="text-muted-foreground">Loading the history…</p>
          ) : (
            <ol className="space-y-5">
              {data.source && <li>
                  <Entry className={flush} margin={data.source.approved_by ? `Approved by ${data.source.approved_by}` : "Name not recorded"}>
                    {/* Marked: approved notes keep only words the server found in them. */}
                    <Passage
                      verified
                      quote={data.source.quote}
                      source={data.source.document_id
                        ? <>From the notes <DocumentLink id={data.source.document_id}>“{data.source.notes_title}”</DocumentLink>. The AI wrote: {data.source.suggested_text}</>
                        : `From the notes “${data.source.notes_title}”. The AI wrote: ${data.source.suggested_text}`}
                    />
                    {data.source.notes_corrected && <p className="mt-2 text-warning-emphasis">These notes were corrected later. Check that this still agrees with them.</p>}
                  </Entry>
              </li>}
              {data.corrections.length === 0 && <li className="text-muted-foreground">{data.source ? "No corrections on record." : "No corrections on record, and no meeting notes you can read are linked to it."}</li>}
              {data.corrections.map((c) => (
                <li key={c.id}>
                  <Entry
                    className={flush}
                    margin={<><span>{formatDate(c.corrected_at)}</span><span className="max-w-full break-words">{c.corrected_by ?? "Name not recorded"}</span></>}
                  >
                    {Object.entries(c.changes).map(([name, { from, to }]) => (
                      <p key={name} className="break-words text-foreground">
                        {labels[name] ?? name}{" "}
                        {from === null ? "added: " : to === null ? "removed. It said " : "changed from "}
                        {from !== null && `“${show(name, from)}”`}
                        {from !== null && to !== null && " to "}
                        {to !== null && `“${show(name, to)}”`}
                      </p>
                    ))}
                    <p className="mt-0.5 break-words text-muted-foreground">Reason: {c.reason}</p>
                  </Entry>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </>
  );
}
