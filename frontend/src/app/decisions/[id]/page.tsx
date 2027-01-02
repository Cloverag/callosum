"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AddCommitment } from "@/components/add-commitment";
import { DecisionBadge } from "@/components/decision-badge";
import { RecordDialog } from "@/components/record-dialog";
import { ReplacedNote } from "@/components/replaced-note";
import { Stances } from "@/components/stances";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DocumentLink } from "@/components/ui/document-link";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { PageHeader } from "@/components/ui/page-header";
import { Passage } from "@/components/ui/passage";
import { RecordText } from "@/components/ui/record-text";
import { Said, useSaid } from "@/components/ui/said";
import { boardMembersApi, type BoardMember } from "@/lib/board-members";
import { commitmentState, isOpen } from "@/lib/commitments";
import { decisionsApi, DECISION_STATUS_LABEL, type DecisionRecord, type Evidence } from "@/lib/decisions";
import { documentsApi, SENSITIVITY_LABEL, type Document } from "@/lib/documents";
import type { ApiError } from "@/lib/http";
import { replacedBy } from "@/lib/graph";
import { meetingsApi, type Meeting } from "@/lib/meetings";
import { RESOLUTION_STATUS_LABEL, RESOLUTION_STATUS_TONE } from "@/lib/resolutions";
import { useSaved } from "@/lib/saved";
import { useMemory } from "@/lib/use-memory";
import { formatDate, formatDay, toldApart } from "@/lib/utils";
import { AlsoSaid } from "../decision-card";
import { DecisionActions, useDecisionWork } from "../decision-forms";

const link = "font-medium break-words text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";
const quiet = "text-sm text-muted-foreground";
const NOT_RECORDED = <span className="text-muted-foreground">Not recorded</span>;

export default function DecisionPage() {
  const { id } = useParams<{ id: string }>();
  return <DecisionView key={id} id={id} />;
}

/** One decision with everything it rests on and everything that carries it out. */
function DecisionView({ id }: { id: string }) {
  const [record, setRecord] = useState<DecisionRecord | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [meetings, setMeetings] = useState<Meeting[] | null>(null);
  const [members, setMembers] = useState<BoardMember[] | null>(null);
  const load = useCallback(() => {
    // Without these two only the buttons that need them are missing.
    meetingsApi.list().then(setMeetings, () => setMeetings([]));
    boardMembersApi.list({ active: "all" }).then(setMembers, () => setMembers([]));
    return decisionsApi.record(id).then(
      (got) => {
        setRecord(got);
        setError(null);
      },
      (e) => setError(asApiError(e)),
    );
  }, [id]);
  useEffect(() => void load(), [load]);
  useSaved(load);
  const memory = useMemory();
  const { movesFor, dialog, announcement, canEdit } = useDecisionWork(meetings, members, load);

  if (error) {
    // Not there and not allowed are one answer, and so is an address that is no decision's id.
    return (
      <div className="page">
        {error.status === 404 || error.status === 422 ? (
          <>
            <PageHeader title="Decision not found" description="The link may be wrong, or the decision is above your clearance." />
            <Link href="/decisions" className={buttonVariants({ variant: "secondary", className: "mt-6" })}>See all decisions</Link>
          </>
        ) : (
          <LoadFailed what="This decision" error={error} />
        )}
      </div>
    );
  }
  if (!record) return <div className="page"><ListLoading what="the decision" /></div>;

  const d = record.decision;
  const replacedLabel = d.status === "superseded" ? "Replaced by" : d.status === "deferred" ? "Followed by" : record.replaced_by?.status === "deferred" ? "Replacement put off:" : "Replacement proposed:";
  const facts: [string, ReactNode][] = [
    ["Outcome", <DecisionBadge key="o" decision={d} memory={memory} />],
    ["Settled", d.status === "proposed" ? "Not settled yet"
      : d.settled_at ? `${formatDate(d.settled_at)}, recorded by ${d.settled_by ?? "somebody whose name is not recorded"}` : NOT_RECORDED],
    ["Meeting", <span key="m"><Link href={`/meetings/${d.meeting_id}`} className={link}>{record.meeting_title}</Link>{record.meeting_date && `, ${formatDate(record.meeting_date)}`}</span>],
    ["Topic", d.topic ?? NOT_RECORDED],
    ["Approval asked for", d.requested_approval ?? NOT_RECORDED],
    ["Owner", d.owner_name ?? NOT_RECORDED],
    ["Effective date", d.effective_date ? formatDay(d.effective_date) : NOT_RECORDED],
    ["Rationale", d.rationale ? <RecordText key="r">{d.rationale}</RecordText> : NOT_RECORDED],
  ];

  return (
    <div className="page">
      <Link href={`/decisions#${d.id}`} className={`${link} inline-block py-1 text-sm max-sm:py-3`}>All decisions</Link>
      <div className="mt-2">
        <PageHeader
          below
          title={d.title}
          description="What was decided, what it rests on, and what carries it out."
          actions={d.sensitivity > 0 ? <Badge>{SENSITIVITY_LABEL[d.sensitivity]}</Badge> : undefined}
        />
      </div>
      <Said>{announcement}</Said>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1">
        <DecisionActions decision={d} members={members ?? []} {...movesFor(d, record.replaced_by)} />
      </div>

      <Card className="mt-6 px-5 py-5 sm:px-6">
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[10rem_minmax(0,1fr)]">
          {facts.map(([name, value]) => (
            <div key={name} className="contents">
              <dt className="text-muted-foreground">{name}</dt>
              <dd className="min-w-0 break-words text-foreground max-sm:-mt-2">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Section title="Positions">
        <Stances decision={d} memory={memory ?? null} />
        <AlsoSaid decision={d} memory={memory ?? null} />
      </Section>

      <Section title="What it replaces">
        <ReplacedNote decision={d} all={[]} memory={memory ?? null} />
        {record.replaces.length === 0 && !record.replaced_by && !record.replaced_by_withheld && (
          <p className={quiet}>{d.status === "approved" && replacedBy(memory ?? null, d.title) ? "It replaces nothing. What replaced it is in the documents, and nobody has recorded that here." : "It replaces nothing, and nothing has replaced it."}</p>
        )}
        <ul className="space-y-1 text-sm text-foreground">
          {record.replaces.map((r) => (
            <li key={r.id}>
              {r.status === "deferred" ? "Follows" : r.status === "superseded" ? "Replaced" : "Proposed to replace"}{" "}
              <Link href={`/decisions/${r.id}`} className={link}>{r.title}</Link>
            </li>
          ))}
          {record.replaced_by && (
            <li>
              {replacedLabel} <Link href={`/decisions/${record.replaced_by.id}`} className={link}>{record.replaced_by.title}</Link>
              {" "}({DECISION_STATUS_LABEL[record.replaced_by.status]})
            </li>
          )}
          {record.replaced_by_withheld && <li>Another decision replaces this one, or is proposed to. It is above your clearance.</li>}
        </ul>
      </Section>

      <EvidenceSection record={record} canEdit={canEdit} reload={load} />

      <CarriedOut record={record} members={members} canEdit={canEdit} reload={load} />

      {dialog}
    </div>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Card className="mt-6 px-5 py-5 sm:px-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-foreground">{title}</h2>
        {action}
      </div>
      {children}
    </Card>
  );
}

/** The resolutions and work of a decision, or why a passed one needs none. */
function CarriedOut({ record, members, canEdit, reload }: { record: DecisionRecord; members: BoardMember[] | null; canEdit: boolean; reload: () => Promise<unknown> }) {
  const { decision: d, resolutions, commitments, commitments_withheld: withheld, no_work } = record;
  const [form, setForm] = useState<"add" | "none" | "lift" | null>(null);
  const [said, say] = useSaid();
  // One above the reader's clearance is still work, and cancelled work is none.
  const bare = d.status === "approved" && !no_work && withheld === 0 && commitments.every((c) => c.status === "cancelled");
  const ended = { superseded: "replaced", rejected: "turned down", withdrawn: "withdrawn" }[d.status as string];
  const left = ended ? commitments.filter(isOpen).length : 0;
  const done = async (words: string) => {
    await reload();
    setForm(null);
    say(words);
  };

  return (
    <Section title="Carried out by">
      <Said>{said}</Said>
      {left > 0 && (
        <p className="mb-3 text-sm text-warning-emphasis">This decision was {ended}, and {left} {left === 1 ? "commitment of it is" : "commitments of it are"} still open.</p>
      )}
      {resolutions.length === 0 && commitments.length === 0 && withheld === 0 && !no_work && (
        <p className={quiet}>No resolutions or commitments yet.</p>
      )}
      <ul className="space-y-2 text-sm">
        {resolutions.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Link href={`/resolutions#${r.id}`} className={link}>{r.title}</Link>
            <span className="text-muted-foreground">Resolution</span>
            <Badge tone={RESOLUTION_STATUS_TONE[r.status]}>{RESOLUTION_STATUS_LABEL[r.status]}</Badge>
          </li>
        ))}
        {commitments.map((c) => {
          const state = commitmentState(c);
          return (
            <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Link href={`/commitments#${c.id}`} className={link}>{c.title}</Link>
              <span className="text-muted-foreground">
                {c.owner_name ?? "Owner not recorded"}, {c.due_date ? `due ${formatDay(c.due_date)}` : "no due date"}
              </span>
              <Badge tone={state.tone}>{state.label}</Badge>
            </li>
          );
        })}
      </ul>
      {withheld > 0 && (
        <p className={`mt-2 ${quiet}`}>{withheld} {withheld === 1 ? "commitment is" : "commitments are"} above your clearance.</p>
      )}
      {no_work && (
        <p className="mt-2 text-sm break-words text-foreground">
          No work is needed: {no_work.reason.replace(/[.\s]+$/, "")}. Said by {no_work.said_by ?? "somebody whose name is not recorded"}, {formatDate(no_work.said_at)}.
        </p>
      )}
      {canEdit && (bare || no_work) && (
        <div className="mt-3 flex flex-wrap gap-3">
          {bare && members && <Button size="sm" variant="secondary" onClick={() => setForm("add")}>Add commitment</Button>}
          {bare && <Button size="sm" variant="ghost" onClick={() => setForm("none")}>No work is needed</Button>}
          {no_work && <Button size="sm" variant="secondary" onClick={() => setForm("lift")}>Work is needed after all</Button>}
        </div>
      )}
      {form === "add" && (
        <AddCommitment
          members={members ?? []}
          decisions={[d]}
          start={{ decision_id: d.id }}
          onAdded={() => done("Commitment added.")}
          onStale={reload}
          onClose={() => setForm(null)}
        />
      )}
      {form === "none" && (
        <RecordDialog
          title="No work is needed"
          saveLabel="No work is needed"
          description="Your name, the date and the reason are kept with the decision."
          about={d.title}
          record={d.id}
          fields={[{ name: "reason", label: "Why", kind: "long", required: true, maxLength: 1000 }]}
          onSave={async (values) => {
            await decisionsApi.noWork(d.id, values.reason!);
            await done("Recorded: no work is needed.");
          }}
          onStale={reload}
          onClose={() => setForm(null)}
        />
      )}
      {form === "lift" && (
        <RecordDialog
          title="Is work needed after all?"
          saveLabel="Work is needed after all"
          description="The decision will wait for a commitment again."
          about={d.title}
          fields={[]}
          onSave={async () => {
            await decisionsApi.liftNoWork(d.id);
            await done("The decision waits for work again.");
          }}
          onStale={reload}
          onClose={() => setForm(null)}
        />
      )}
    </Section>
  );
}

/** The words a decision rests on, as they stand in their documents. Adding or removing them never changes the decision. */
function EvidenceSection({ record, canEdit, reload }: { record: DecisionRecord; canEdit: boolean; reload: () => Promise<unknown> }) {
  const id = record.decision.id;
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Evidence | null>(null);
  const [documents, setDocuments] = useState<Document[]>([]);
  useEffect(() => {
    // Without them only "Add evidence" is missing.
    if (canEdit) documentsApi.list().then(setDocuments, () => {});
  }, [canEdit]);

  return (
    <Section
      title="Evidence"
      action={canEdit && documents.length > 0 && <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>Add evidence</Button>}
    >
      {record.evidence.length === 0 && record.evidence_withheld === 0 && <p className={quiet}>No passages are attached yet.</p>}
      <ul className="space-y-5">
        {record.evidence.map((e) => (
          <li key={e.id}>
            <Passage
              verified
              quote={e.quote}
              source={<><DocumentLink id={e.document_id}>{e.document_title}</DocumentLink>. Added by {e.added_by ?? "somebody whose name is not recorded"}, {formatDate(e.added_at)}.</>}
            />
            {canEdit && <Button size="sm" variant="ghost" className="-ml-3" onClick={() => setRemoving(e)} aria-label={`Remove: ${e.quote}`}>Remove</Button>}
          </li>
        ))}
      </ul>
      {record.evidence_withheld > 0 && (
        <p className={`mt-3 ${quiet}`}>{record.evidence_withheld} {record.evidence_withheld === 1 ? "passage is" : "passages are"} above your clearance.</p>
      )}
      {adding && (
        <RecordDialog
          title="Add evidence"
          saveLabel="Add evidence"
          description="Copy the words from the document exactly. They are checked against it."
          about={record.decision.title}
          record={id}
          fields={[
            { name: "document_id", label: "Document", kind: "select", required: true, options: toldApart(documents, (d) => d.title, (d) => `version ${d.revision}, added ${formatDate(d.ingested_at)}`) },
            { name: "quote", label: "The words", kind: "long", required: true, rows: 5 },
          ]}
          onSave={async (values) => {
            await decisionsApi.addEvidence(id, values as { document_id: string; quote: string });
            await reload();
            setAdding(false);
          }}
          onClose={() => setAdding(false)}
        />
      )}
      {removing && (
        <RecordDialog
          title="Remove this passage?"
          saveLabel="Remove"
          danger
          description={`“${removing.quote}” will no longer be shown with this decision. The document is not changed.`}
          fields={[]}
          onSave={async () => {
            await decisionsApi.removeEvidence(id, removing.id);
            await reload();
            setRemoving(null);
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </Section>
  );
}
