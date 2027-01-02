"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { RecordDialog } from "@/components/record-dialog";
import { useCanEdit, useSession } from "@/components/session-gate";
import { Button } from "@/components/ui/button";
import { INTAKE_SENSITIVITIES, documentsApi, type Document, type LevelHistory, type Sensitivity } from "@/lib/documents";
import { formatDate } from "@/lib/utils";
import { WHO_SEES } from "./who-sees";

const link = "font-medium break-words text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";
const sees = (level: string | null) => WHO_SEES[Number(level) as Sensitivity];

/** Who may read a document, how that changed, and the way to close it to more people. It never goes the other way. */
export function Level({ doc, onRaised }: { doc: Document; onRaised: () => void }) {
  const role = useSession()?.context.role;
  const mayClose = useCanEdit() && (role === "founder" || role === "admin");
  const [told, setTold] = useState<LevelHistory | null | undefined>();
  const [closing, setClosing] = useState(false);
  const above = INTAKE_SENSITIVITIES.filter((level) => level > doc.sensitivity);

  useEffect(() => {
    let live = true;
    documentsApi.levelHistory(doc.id).then((got) => live && setTold(got), () => live && setTold(null));
    return () => {
      live = false;
    };
  }, [doc.id, doc.sensitivity]);

  return (
    <section>
      <h2 className="font-semibold text-foreground">Who can read it</h2>
      <p className="mt-1 text-muted-foreground">{WHO_SEES[doc.sensitivity]}.</p>
      {told === null && <p role="status" className="mt-2 text-muted-foreground">Whether this was changed could not be loaded.</p>}
      {told?.raised.map((c) => (
        <p key={c.id} className="mt-2 break-words text-muted-foreground">
          {c.corrected_by ?? "Somebody"} closed it to more people on {formatDate(c.corrected_at)}. Before: {sees(c.changes.sensitivity?.from ?? null)?.toLowerCase()}. Why: {c.reason}
        </p>
      ))}
      {told && told.written_from.length + told.withheld > 0 && (
        <div className="mt-3 text-foreground">
          <p>More people can still read what was written from it. Check that the words give nothing away:</p>
          <ul className="mt-1">
            {told.written_from.map((r) => (
              <li key={r.id}><Link href={r.kind === "decision" ? `/decisions/${r.id}` : `/commitments#${r.id}`} className={`${link} inline-block py-0.5`}>{r.title}</Link></li>
            ))}
          </ul>
          {told.withheld > 0 && <p className="text-muted-foreground">And {told.withheld} above your clearance.</p>}
        </div>
      )}
      {mayClose && above.length > 0 && <Button size="sm" variant="secondary" className="mt-3" onClick={() => setClosing(true)}>Close to more people</Button>}
      {closing && (
        <RecordDialog
          title="Close it to more people"
          about={doc.title}
          record={doc.id}
          description="Its words, its passages and the facts they prove close with it, and so do newer versions. Older versions stay as they are, and so do decisions and work written from it. This cannot be undone, and whoever has read it has read it."
          correcting
          danger
          saveLabel="Close it"
          fields={[{ name: "sensitivity", label: "Who can still read it", kind: "select", required: true, options: above.map((level) => ({ id: String(level), label: WHO_SEES[level] })) }]}
          onSave={async (values, reason) => {
            await documentsApi.raiseLevel(doc.id, Number(values.sensitivity) as Sensitivity, reason);
            setClosing(false);
            onRaised();
          }}
          onClose={() => setClosing(false)}
        />
      )}
    </section>
  );
}
