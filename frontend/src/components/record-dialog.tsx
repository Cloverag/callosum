"use client";

import { useId, useState } from "react";
import { asApiError } from "@/components/ui/load-failed";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { serverMessage } from "@/lib/error-text";
import { cn } from "@/lib/utils";
import { control, field, label } from "../app/notes/notes-dialog";

export type RecordField = {
  name: string;
  label: string;
  kind?: "text" | "long" | "date" | "select";
  /** What the record says now. Empty when adding one. */
  value?: string | null;
  required?: boolean;
  options?: { id: string; label: string }[];
  /** Height of a "long" field. */
  rows?: number;
};

/**
 * Adds or changes one record by hand. With no fields it only asks "are you sure?".
 *
 * A correction sends only what moved, and asks why: the server keeps the reason beside the
 * old words (FR-LIVE-04).
 */
export function RecordDialog({
  title,
  description,
  fields,
  correcting = false,
  saveLabel = "Save",
  onSave,
  onStale,
  onClose,
}: {
  title: string;
  description: string;
  fields: RecordField[];
  correcting?: boolean;
  saveLabel?: string;
  /** An empty optional field arrives as `null`. */
  onSave: (values: Record<string, string | null>, reason: string) => Promise<void>;
  /** Somebody else saved first, so what is on the page is out of date. */
  onStale?: () => void;
  onClose: () => void;
}) {
  const id = useId();
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((f) => [f.name, f.value ?? ""])));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const sent = fields.filter((f) => !correcting || values[f.name].trim() !== (f.value ?? ""));
  const ready =
    fields.every((f) => !f.required || values[f.name].trim() !== "") &&
    (!correcting || (sent.length > 0 && reason.trim() !== ""));

  async function save() {
    setBusy(true);
    setFailed(null);
    try {
      await onSave(Object.fromEntries(sent.map((f) => [f.name, values[f.name].trim() || null])), reason.trim());
    } catch (e) {
      const error = asApiError(e);
      if (error.isStale) onStale?.();
      setFailed(
        error.isStale
          ? "Someone else changed this while you were editing. Close this and open it again to see their version."
          : `That was not saved. ${serverMessage(error)}`,
      );
      setBusy(false);
    }
  }

  const area = cn(control, "h-auto resize-y py-2.5");

  return (
    <Dialog
      open
      onClose={onClose}
      className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
      title={title}
      description={description}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!ready} loading={busy}>
            {saveLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {fields.map((f) => {
          const props = {
            id: `${id}-${f.name}`,
            value: values[f.name],
            onChange: (e: { target: { value: string } }) => setValues((v) => ({ ...v, [f.name]: e.target.value })),
          };
          return (
            <div key={f.name} className={field}>
              <label className={label} htmlFor={props.id}>
                {f.label}
                {!f.required && " (optional)"}
              </label>
              {f.kind === "select" ? (
                <select {...props} className={cn(control, values[f.name] === "" && "text-muted-foreground")}>
                  <option value="">Choose…</option>
                  {f.options?.map((o) => (
                    <option key={o.id} value={o.id}>{o.label}</option>
                  ))}
                </select>
              ) : f.kind === "long" ? (
                <textarea {...props} rows={f.rows ?? 3} className={area} />
              ) : (
                <Input {...props} type={f.kind === "date" ? "date" : "text"} />
              )}
            </div>
          );
        })}
        {correcting && (
          <div className={field}>
            <label className={label} htmlFor={`${id}-reason`}>Why are you changing it?</label>
            <textarea
              id={`${id}-reason`}
              rows={2}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className={area}
            />
            <p className="text-xs text-muted-foreground">Your name, the time and the old text are kept with it.</p>
          </div>
        )}
        {failed && (
          <p role="alert" className="text-sm text-danger-emphasis">{failed}</p>
        )}
      </div>
    </Dialog>
  );
}
