"use client";

import { useEffect, useRef, useState } from "react";
import { asApiError } from "@/components/ui/load-failed";
import { FILE_KINDS, MAX_FILE_BYTES, documentsApi, type FileKind } from "@/lib/documents";
import { serverMessage } from "@/lib/error-text";
import { cn } from "@/lib/utils";
import { control, field, label } from "../notes/notes-dialog";

type Told = { wrong: boolean; text: string } | null;

/**
 * Reads the words out of a file, for the reader to look over before anything is saved. A picture has
 * no words, so the pages that gave none are named: nobody should learn months later that page 4 is missing.
 */
export function FileField({ onRead, onBusy }: {
  onRead: (text: string, fileName: string) => void;
  onBusy: (busy: boolean) => void;
}) {
  const [told, setTold] = useState<Told>(null);
  /** The newest file chosen. An older one that is still being read has nothing to say. */
  const newest = useRef(0);
  // The form was closed: what is still being read must not turn up in the next one.
  useEffect(() => () => void newest.current++, []);

  async function choose(file: File | undefined) {
    const mine = ++newest.current;
    onBusy(false);
    if (!file) return setTold(null);
    const refuse = (text: string) => setTold({ wrong: true, text });
    const kind = file.name.split(".").pop()!.toLowerCase() as FileKind;
    if (!FILE_KINDS.includes(kind)) return refuse("This kind of file cannot be read. Save it as a PDF first, and choose that.");
    if (file.size > MAX_FILE_BYTES) return refuse("This file is larger than 10 MB. Split it, or paste its text.");
    onBusy(true);
    setTold({ wrong: false, text: `Reading ${file.name}…` });
    try {
      const { text, pages_without_text: bare, has_pictures } = await documentsApi.readFile(file, kind);
      if (mine !== newest.current) return;
      onRead(text, file.name);
      const pages = new Intl.ListFormat("en").format(bare.map(String));
      setTold({
        wrong: false,
        text: [
          `The text of ${file.name} is below. Check it before you add it: only the text is saved, not the file.`,
          bare.length === 1 && `Page ${pages} has little or no text: it may be a picture or a chart. Type in what matters.`,
          bare.length > 1 && `Pages ${pages} have little or no text: they may be pictures or charts. Type in what matters.`,
          kind === "docx" && "Headers, footnotes and text boxes are not read.",
          has_pictures && "It has pictures or charts, which were not read. Type in what matters.",
        ].filter(Boolean).join(" "),
      });
    } catch (e) {
      if (mine === newest.current) refuse(serverMessage(asApiError(e)));
    } finally {
      if (mine === newest.current) onBusy(false);
    }
  }

  return (
    <div className={field}>
      <label className={label} htmlFor="doc-file">File (optional)</label>
      <input
        id="doc-file"
        type="file"
        accept={FILE_KINDS.map((k) => `.${k}`).join(",")}
        aria-describedby="doc-file-note"
        aria-invalid={told?.wrong || undefined}
        className={cn(
          control,
          "h-auto py-1.5 pl-1.5 file:mr-3 file:h-7 file:cursor-pointer file:rounded-(--radius-control) file:border-0 file:bg-surface-alt file:px-3 file:text-sm file:font-medium file:text-foreground",
        )}
        onChange={(e) => void choose(e.target.files?.[0])}
      />
      <p id="doc-file-note" role={told?.wrong ? "alert" : "status"} className={cn("text-xs", told?.wrong ? "text-danger-emphasis" : "text-muted-foreground")}>
        {told?.text ?? "PDF, Word (.docx), text, Markdown or a VTT transcript, up to 10 MB."}
      </p>
    </div>
  );
}
