"use client";

import { useState } from "react";
import { LevelField, useLevel } from "@/components/level-field";
import { Dialog, DialogCancel } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SaveFailed } from "@/components/ui/save-failed";
import { asApiError } from "@/components/ui/load-failed";
import { cn } from "@/lib/utils";
import type { ApiError } from "@/lib/http";
import {
  documentsApi,
  DOC_TYPE_LABEL,
  INTAKE_SENSITIVITIES,
  SENSITIVITY_LABEL,
  type DocType,
  type Document,
} from "@/lib/documents";
import { control, field, label } from "../notes/notes-dialog";
import { FileField } from "./file-field";

// Meeting notes need a consent record, so they are added on /notes.
const DOC_TYPES = (Object.keys(DOC_TYPE_LABEL) as DocType[]).filter((t) => t !== "meeting_notes");

/**
 * Adds a document, or a new version of one: a revision is the same form and a link.
 *
 * The levels are not cut to the reader's own: the server refuses with the level they may use, and its
 * words are shown. Where the choice starts is `useLevel`'s business.
 */
export function IntakeDialog({
  open,
  onClose,
  onIngested,
  supersedes,
}: {
  open: boolean;
  onClose: () => void;
  onIngested: (doc: Document, supersededId: string | null) => void;
  /** When set, this adds a new version of that document instead. */
  supersedes?: Document | null;
}) {
  const [title, setTitle] = useState("");
  const [docType, setDocType] = useState<DocType>("memo");
  const [rawText, setRawText] = useState("");
  const [sourceUri, setSourceUri] = useState("");
  /** What the last file gave. Another file replaces it; what somebody typed is kept, and added to. */
  const [fromFile, setFromFile] = useState("");
  const [reading, setReading] = useState(false);
  // The server refuses a version less private than the one before it.
  const who = useLevel(supersedes ? INTAKE_SENSITIVITIES.filter((level) => level >= supersedes.sensitivity) : undefined);
  const sensitivity = who.level;

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  // A flag, not the server's message: that could name the document it matched (#147).
  const [isDuplicate, setIsDuplicate] = useState(false);

  /** Only a web address can be opened again from the document's page. */
  const badLink = sourceUri.trim() !== "" && !/^https?:\/\/\S+$/i.test(sourceUri.trim());
  const ready = !badLink && title.trim() !== "" && rawText.trim() !== "" && sensitivity !== null && !reading;

  function reset() {
    setTitle("");
    setDocType("memo");
    setRawText("");
    setSourceUri("");
    setFromFile("");
    setReading(false);
    who.reset();
    setError(null);
    setIsDuplicate(false);
  }

  function takeFile(text: string, fileName: string) {
    setRawText((was) => (was.trim() === "" || was === fromFile ? text : `${was}\n\n${text}`));
    setFromFile(text);
    setTitle((was) => was.trim() === "" ? fileName.replace(/\.\w+$/, "").replaceAll("_", " ") : was);
  }

  async function submit() {
    if (!ready || sensitivity === null) return;
    setSubmitting(true);
    setError(null);
    setIsDuplicate(false);
    try {
      const req = {
        title: title.trim(),
        doc_type: docType,
        raw_text: rawText,
        sensitivity,
        source_uri: sourceUri.trim() || null,
      };
      const doc = supersedes
        ? await documentsApi.supersede(supersedes.id, req)
        : await documentsApi.intake(req);
      onIngested(doc, supersedes?.id ?? null);
      reset();
      onClose();
    } catch (err) {
      const api = asApiError(err);
      if (api.code === "duplicate_document") setIsDuplicate(true);
      else setError(api);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open={open}
      needed={[...(title.trim() === "" ? ["title"] : []), ...(sensitivity === null ? ["who may read it"] : []), ...(rawText.trim() === "" ? ["source text"] : []), ...(badLink ? ["a source link that starts with https://"] : [])]}
      onClose={() => {
        reset(); // it stays mounted, and the next document must not find this one's text
        onClose();
      }}
      title={supersedes ? "Add a new version" : "Add a document"}
      description={
        supersedes
          ? `Add a corrected version of “${supersedes.title}”. The original stays on record, marked as superseded.`
          : "Choose a file or paste its text. The AI reads it and lists what it finds, and nothing goes on record until somebody approves it."
      }
      failed={error && <SaveFailed error={error} />}
      footer={
        <>
          <DialogCancel />
          <Button onClick={submit} disabled={!ready} loading={submitting}>{supersedes ? "Add version" : "Add document"}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FileField onRead={takeFile} onBusy={setReading} />

        <div className={field}>
          <label className={label} htmlFor="doc-title">Title</label>
          <Input id="doc-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Q3 board meeting, transcript" />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className={field}>
            <label className={label} htmlFor="doc-type">Type</label>
            <select id="doc-type" className={control} value={docType} onChange={(e) => setDocType(e.target.value as DocType)}>
              {DOC_TYPES.map((t) => (
                <option key={t} value={t}>{DOC_TYPE_LABEL[t]}</option>
              ))}
            </select>
          </div>

          <LevelField
            id="doc-sensitivity"
            name="Who may read it"
            state={who}
            unchosen={supersedes && `The original is ${SENSITIVITY_LABEL[supersedes.sensitivity]}. A new version can be more private, never less.`}
          />
        </div>

        <div className={field}>
          <label className={label} htmlFor="doc-text">Source text</label>
          <textarea
            id="doc-text"
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            rows={8}
            placeholder="Paste the transcript, memo or email body…"
            className={cn(control, "h-auto resize-y py-2.5 font-record text-base leading-relaxed")}
          />
        </div>

        <div className={field}>
          <label className={label} htmlFor="doc-source">Source link (optional)</label>
          <Input id="doc-source" value={sourceUri} onChange={(e) => setSourceUri(e.target.value)} placeholder="https://drive.google.com/…" />
        </div>

        {isDuplicate && (
          // Fixed words that say nothing about the match: it may be a document this reader cannot see (#147).
          <p role="status" className="text-sm text-foreground">
            <span className="font-medium">This document matches an existing document.</span> The same text is already
            on record, so nothing was added.
          </p>
        )}

      </div>
    </Dialog>
  );
}
