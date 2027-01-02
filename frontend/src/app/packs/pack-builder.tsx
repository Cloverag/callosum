"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronUp, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { FieldValue } from "@/components/ui/field-value";
import { withheld as withheldState } from "@/lib/field-state";
import { asApiError } from "@/components/ui/load-failed";
import type { ApiError } from "@/lib/http";
import { serverMessage } from "@/lib/error-text";
import { isEditable, packsApi, resolveItems, type BoardPack, type PackReview } from "@/lib/packs";
import type { Document } from "@/lib/documents";
import { meetingsApi, type Meeting } from "@/lib/meetings";
import { cn } from "@/lib/utils";
import { control } from "../notes/notes-dialog";

/**
 * Builds a draft pack from its meeting's material, and publishes it.
 *
 * - Never totals the items: the server leaves out what this reader may not see, so a total would
 *   read as the pack's size. Only `withheld_items` is shown (ADR-018).
 * - Every change is followed by a re-read, because it moves the pack's `version` and publishing
 *   against an old one is refused.
 * - Publishing cannot be undone, so it is asked about first, inside the same dialog: a second one
 *   on top would fight over focus.
 * - The control that was pressed often moves or goes, so each action puts focus somewhere on
 *   purpose and says what happened in a live region.
 */
export function PackBuilder({
  pack: initial,
  meeting,
  documents,
  onChanged,
  onClose,
}: {
  pack: BoardPack;
  meeting: Meeting | undefined;
  /** For resolving titles of items already in the pack. */
  documents: Document[];
  /** Called with the server's latest copy after every successful change. */
  onChanged: (pack: BoardPack) => void;
  onClose: () => void;
}) {
  const [pack, setPack] = useState(initial);
  const [material, setMaterial] = useState<Document[] | null | "failed">(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  // `"failed"` is kept apart from `null` (loading) so a failed review is said, not hidden.
  const [review, setReview] = useState<PackReview | null | "failed">(null);

  const listRef = useRef<HTMLOListElement>(null);
  // Where focus goes when the list has emptied: removing the last item unmounts the <ol>.
  const emptyRef = useRef<HTMLParagraphElement>(null);
  const publishRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const moveRefs = useRef(new Map<string, HTMLButtonElement | null>());

  const editable = isEditable(pack, meeting?.status);

  useEffect(() => {
    let stale = false;
    meetingsApi
      .material(initial.meeting_id)
      .then((m) => !stale && setMaterial(m.documents))
      .catch((e) => {
        if (stale) return;
        setMaterial("failed");
        setError(asApiError(e));
      });
    return () => {
      stale = true;
    };
  }, [initial.meeting_id]);

  // Only the newest request may set the review: a slow earlier one must not overwrite it.
  const reviewSeq = useRef(0);
  const loadReview = useCallback(() => {
    const seq = ++reviewSeq.current;
    const show = (r: PackReview | "failed") => {
      if (seq === reviewSeq.current) setReview(r);
    };
    packsApi.review(initial.meeting_id).then(show, () => show("failed"));
  }, [initial.meeting_id]);

  useEffect(loadReview, [loadReview]);

  useEffect(() => {
    if (!focus) return;
    const target =
      focus.target === "list"
        ? (listRef.current ?? emptyRef.current)
        : focus.target === "publish"
          ? publishRef.current
          : focus.target === "back"
            ? backRef.current
            : moveRefs.current.get(focus.target);
    target?.focus();
  }, [focus]);

  /**
   * Runs one change, then re-reads the pack so `version` is current. Resolves with the
   * fresh pack and whether the change itself succeeded; `fresh` is null if the re-read
   * failed, in which case the pack on screen is known to be stale and the reader is told.
   */
  const run = useCallback(
    async (change: () => Promise<unknown>): Promise<{ ok: boolean; fresh: BoardPack | null }> => {
      setBusy(true);
      setError(null);
      setNotice(null);
      let ok = true;
      try {
        await change();
      } catch (e) {
        ok = false;
        setError(asApiError(e));
      }
      // Re-read even after a failure: a 409 means the copy on screen is stale, and a
      // retry from it would fail the same way.
      let fresh: BoardPack | null = null;
      try {
        fresh = await packsApi.get(pack.id);
        if (fresh) {
          setPack(fresh);
          onChanged(fresh);
          loadReview();
        }
      } catch {
        // The write may have landed (or not); either way this copy can no longer be
        // trusted, so say so rather than leave a stale pack looking current. Publishing
        // from it would be refused on version anyway.
        setNotice(
          ok
            ? "Your change was saved, but the pack could not be reloaded. Close and reopen it before changing anything else."
            : "The pack could not be reloaded. Close and reopen it before changing anything else.",
        );
        // The notice replaces whatever the change reported: it is the more urgent fact.
        setError(null);
      } finally {
        setBusy(false);
      }
      return { ok, fresh };
    },
    [pack.id, onChanged, loadReview],
  );

  const assigned = useMemo(() => (Array.isArray(material) ? material : []), [material]);
  const knownDocs = useMemo(() => [...documents, ...assigned], [documents, assigned]);
  const rows = resolveItems(pack.items, knownDocs);
  const inPack = new Set(pack.items.map((i) => i.document_id));
  const addable = assigned.filter((d) => !inPack.has(d.id));
  // Everything else on file that is the newest of its kind. Adding one makes it this meeting's material too.
  const others = documents.filter((d) => !inPack.has(d.id) && !d.superseded_by_id && !assigned.some((a) => a.id === d.id));
  const [other, setOther] = useState("");
  const hasWithheld = pack.withheld_items > 0;
  const nameOf = (docId: string) => knownDocs.find((d) => d.id === docId)?.title ?? "A document";

  async function move(index: number, by: -1 | 1) {
    const ids = pack.items.map((i) => i.id);
    const movedId = ids[index];
    const name = nameOf(pack.items[index].document_id);
    const target = index + by;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    const { ok, fresh } = await run(() => packsApi.reorder(pack.id, ids));
    if (!ok || !fresh) return;
    const at = fresh.items.findIndex((i) => i.id === movedId);
    setAnnouncement(`${name} moved to position ${at + 1} of ${fresh.items.length}.`);
    // Same button, unless the row reached the end where that button is now disabled.
    const dir = by < 0 ? (at === 0 ? "down" : "up") : at === fresh.items.length - 1 ? "up" : "down";
    setFocus(focusRequest(`${movedId}:${dir}`));
  }

  async function add(d: Document) {
    const { ok } = await run(() => packsApi.addItem(pack.id, { document_id: d.id }));
    if (!ok) return;
    setAnnouncement(`${d.title} added to the pack.`);
    setFocus(focusRequest("list"));
  }

  async function addOther() {
    const d = others.find((o) => o.id === other);
    if (!d) return;
    const { ok } = await run(async () => {
      // Somebody may have assigned it a moment ago, which is what we want.
      setMaterial((await meetingsApi.assignMaterial(pack.meeting_id, d.id).catch((e) => {
        if (asApiError(e).status === 409) return meetingsApi.material(pack.meeting_id);
        throw e;
      })).documents);
      await packsApi.addItem(pack.id, { document_id: d.id });
    });
    if (!ok) return;
    setOther("");
    setAnnouncement(`${d.title} added to the pack.`);
    setFocus(focusRequest("list"));
  }

  async function remove(itemId: string, name: string) {
    const { ok } = await run(() => packsApi.removeItem(itemId));
    if (!ok) return;
    setAnnouncement(`${name} removed from the pack.`);
    setFocus(focusRequest("list"));
  }

  async function publish() {
    const { ok } = await run(() => packsApi.publish(pack.id, pack.version));
    if (!ok) return;
    setConfirming(false);
    setAnnouncement(`Version ${pack.version_no} published.`);
    setFocus(focusRequest("list"));
  }

  function openConfirm() {
    setConfirming(true);
    setFocus(focusRequest("back"));
  }

  function closeConfirm() {
    setConfirming(false);
    setFocus(focusRequest("publish"));
  }

  const meetingName = meeting?.title ?? "—";
  const problem = error ? serverMessage(error) : null;

  return (
    <Dialog
      open
      savesAsYouGo
      onClose={confirming ? (busy ? () => undefined : closeConfirm) : onClose}
      title={confirming ? `Publish version ${pack.version_no}?` : pack.title}
      description={
        confirming
          ? `“${pack.title}” for ${meetingName}.`
          : `${meetingName} · Version ${pack.version_no} · ${
              editable ? "Draft" : pack.status === "published" ? "Published" : "Locked"
            }`
      }
      className="max-w-2xl"
      footer={
        confirming ? (
          <>
            <Button ref={backRef} variant="secondary" onClick={closeConfirm} disabled={busy}>
              Back
            </Button>
            <Button loading={busy} onClick={() => void publish()}>
              Publish version {pack.version_no}
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
            {editable && (
              <Button ref={publishRef} onClick={openConfirm} disabled={busy}>
                Publish…
              </Button>
            )}
          </>
        )
      }
    >
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {confirming ? (
        <div className="flex flex-col gap-3 text-sm text-foreground">
          <p>Directors will read this version, and it can no longer be edited.</p>
          <p>
            To change it afterwards you issue version {pack.version_no + 1}. Version {pack.version_no} stays on record
            as published.
          </p>
          <p>Publishing does not send anything. You still need to tell the board.</p>
          {hasWithheld && <WithheldNote count={pack.withheld_items} />}
          {problem && (
            <p role="alert" className="text-danger-emphasis">
              {problem}
            </p>
          )}
          {notice && <p role="alert">{notice}</p>}
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {problem && (
            <p role="alert" className="text-sm text-danger-emphasis">
              {problem}
            </p>
          )}
          {notice && (
            <p role="alert" className="text-sm text-foreground">
              {notice}
            </p>
          )}

          <section aria-labelledby="pack-items-heading">
            <h3 id="pack-items-heading" className="text-sm font-semibold text-foreground">
              In this pack
            </h3>
            {rows.length === 0 ? (
              <p ref={emptyRef} tabIndex={-1} className="mt-2 text-sm text-muted-foreground focus-visible:outline-none">
                No documents to show in this pack.
              </p>
            ) : (
              <ol
                ref={listRef}
                tabIndex={-1}
                aria-labelledby="pack-items-heading"
                aria-busy={busy || undefined}
                className="mt-1 divide-y divide-border focus-visible:outline-none"
              >
                {rows.map(({ item, document }, index) => {
                  const name = document?.title ?? "Document not found";
                  return (
                    <li key={item.id} className="flex items-center gap-3 py-2">
                      <span className="min-w-0 flex-1 text-sm break-words text-foreground">{name}</span>
                      {editable && (
                        <span className="flex shrink-0 items-center">
                          <Button
                            ref={(el) => void moveRefs.current.set(`${item.id}:up`, el)}
                            variant="ghost"
                            size="sm"
                            className="px-2"
                            aria-label={`Move ${name} up`}
                            disabled={busy || hasWithheld || index === 0}
                            onClick={() => void move(index, -1)}
                          >
                            <ChevronUp />
                          </Button>
                          <Button
                            ref={(el) => void moveRefs.current.set(`${item.id}:down`, el)}
                            variant="ghost"
                            size="sm"
                            className="px-2"
                            aria-label={`Move ${name} down`}
                            disabled={busy || hasWithheld || index === rows.length - 1}
                            onClick={() => void move(index, 1)}
                          >
                            <ChevronDown />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="px-2"
                            aria-label={`Remove ${name}`}
                            disabled={busy}
                            onClick={() => void remove(item.id, name)}
                          >
                            <Trash2 />
                          </Button>
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
            {hasWithheld && <WithheldNote count={pack.withheld_items} className="mt-3" />}
            {hasWithheld && editable && (
              <p className="mt-2 text-sm text-muted-foreground">
                Reordering is unavailable: it needs every document, and some are above your clearance.
              </p>
            )}
          </section>

          {editable && (
            <section aria-labelledby="pack-add-heading">
              <h3 id="pack-add-heading" className="text-sm font-semibold text-foreground">
                Not in the pack yet
              </h3>
              {material === null ? (
                <p className="mt-2 text-sm text-muted-foreground">Loading material…</p>
              ) : material === "failed" ? (
                <p className="mt-2 text-sm text-muted-foreground">
                  This meeting’s material could not be loaded. Close and reopen the pack to try again.
                </p>
              ) : addable.length === 0 ? (
                material.length > 0 && (
                  <p className="mt-2 text-sm text-muted-foreground">Everything assigned to this meeting is already in the pack.</p>
                )
              ) : (
                <ul className="mt-1 divide-y divide-border">
                  {addable.map((d) => (
                    <li key={d.id} className="flex items-center gap-3 py-2">
                      <span className="min-w-0 flex-1 text-sm break-words text-foreground">{d.title}</span>
                      <Button
                        variant="secondary"
                        size="sm"
                        aria-label={`Add ${d.title}`}
                        disabled={busy}
                        onClick={() => void add(d)}
                      >
                        Add
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              {Array.isArray(material) && (others.length > 0 ? (
                <div className="mt-3 flex flex-wrap items-end gap-2">
                  <div className="min-w-0 flex-1 basis-60">
                    <label htmlFor="pack-other" className="block text-sm font-medium text-foreground">A document on file</label>
                    <select id="pack-other" className={cn(control, "mt-1", other === "" && "text-muted-foreground")} value={other} onChange={(e) => setOther(e.target.value)}>
                      <option value="">Choose a document…</option>
                      {others.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
                    </select>
                  </div>
                  <Button variant="secondary" disabled={busy || other === ""} onClick={() => void addOther()}>Add to the pack</Button>
                </div>
              ) : documents.length === 0 && (
                <p className="mt-2 text-sm text-muted-foreground">
                  Nothing is on file yet. <Link href="/documents" className="text-accent-emphasis underline underline-offset-2">Add a document</Link> first.
                </p>
              ))}
            </section>
          )}

          <ReviewSection review={review} pack={pack} editable={editable} />

          {!editable && (
            <p className="text-sm text-muted-foreground">
              {pack.status === "published"
                ? "This version is published and cannot be edited. Issue a new version to change it."
                : "This pack cannot be edited while its meeting is in progress, complete or cancelled."}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}

/**
 * What to know before publishing, last because it is read last. Missing material is a count: its
 * titles are in the list above. Agenda items without a document are left out, because nothing here
 * can link one.
 */
function ReviewSection({
  review,
  pack,
  editable,
}: {
  review: PackReview | null | "failed";
  pack: BoardPack;
  editable: boolean;
}) {
  if (review === null) return null;
  if (review === "failed") {
    return <p className="text-sm text-muted-foreground">The pre-publish review could not be loaded.</p>;
  }
  // The server reviews the meeting's latest pack, and a meeting can have several drafts.
  if (review.pack_id !== pack.id) {
    return (
      <p className="text-sm text-muted-foreground">
        This is not the meeting’s latest pack, so it has not been reviewed.
      </p>
    );
  }
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const lines: string[] = [
    ...(pack.items.length === 0 && pack.withheld_items === 0 ? ["This pack has no documents, so the board would open an empty one."] : []),
    ...review.stale.map(
      (s) => `“${s.title}” has a newer version: “${s.successor_title}” (revision ${s.successor_revision}).`,
    ),
  ];
  if (review.stale_withheld > 0) {
    lines.push(
      `${plural(review.stale_withheld, "document here has", "documents here have")} a newer version above your clearance.`,
    );
  }
  if (pack.withheld_items > 0) {
    lines.push(
      `${plural(pack.withheld_items, "document here is", "documents here are")} above your clearance, so this review did not check ${pack.withheld_items === 1 ? "it" : "them"}.`,
    );
  }
  const missing = review.assigned_not_in_pack.length;
  if (missing > 0) {
    lines.push(
      `${plural(missing, "assigned document is", "assigned documents are")} not in this pack${editable ? " yet. Add from the list above." : "."}`,
    );
  }
  if (review.assigned_withheld > 0) {
    lines.push(
      `${plural(review.assigned_withheld, "assigned document is", "assigned documents are")} above your clearance, so this review cannot say whether ${review.assigned_withheld === 1 ? "it is" : "they are"} in the pack.`,
    );
  }
  const open = review.open_commitments.length;
  const hiddenOpen = review.open_commitments_withheld;
  const overdue = review.open_commitments.filter((c) => c.overdue).length;

  return (
    <section aria-labelledby="pack-review-heading" className="border-t border-border pt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h3 id="pack-review-heading" className="text-sm font-semibold text-foreground">
          {editable ? "Before you publish" : "What to know about this pack"}
        </h3>
        <Badge tone={lines.length === 0 ? "success" : "warning"}>
          {lines.length === 0 ? "Nothing to fix" : `${lines.length} to check`}
        </Badge>
      </div>
      {lines.length === 0 ? (
        <p className="mt-2 text-sm text-foreground">
          Nothing in this pack is out of date, and all assigned material is in it.
        </p>
      ) : (
        <div className="mt-2 space-y-2">
          {lines.map((line, i) => (
            <p key={i} className="text-sm break-words text-foreground">{line}</p>
          ))}
        </div>
      )}
      {open > 0 && (
        <p className="mt-2 text-sm text-muted-foreground">
          {plural(open, "commitment is", "commitments are")} still open
          {overdue > 0 ? `, ${overdue} overdue` : ""}.{" "}
          <Link
            href="/commitments"
            className="rounded text-accent-emphasis underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            Review commitments
          </Link>
        </p>
      )}
      {hiddenOpen > 0 && (
        <p className="mt-2 text-sm text-muted-foreground">
          {plural(hiddenOpen, "open commitment is", "open commitments are")} above your clearance.
        </p>
      )}
    </section>
  );
}

/** ADR-018: how many documents are above this reader's clearance, and that this is not all of it. */
function WithheldNote({ count, className }: { count: number; className?: string }) {
  return (
    <p className={cn("text-sm text-muted-foreground", className)}>
      <FieldValue state={withheldState<number>(count)} />. {count === 1 ? "It is" : "They are"} above your clearance, so
      this pack is not everything the board holds for this meeting.
    </p>
  );
}

type FocusRequest = { target: string; seq: number };
let focusSeq = 0;
/** A fresh object per request, so asking twice for the same target still re-focuses. */
const focusRequest = (target: string): FocusRequest => ({ target, seq: ++focusSeq });
