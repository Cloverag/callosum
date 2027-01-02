"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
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
import { Said } from "@/components/ui/said";
import { boardMembersApi, type BoardMember } from "@/lib/board-members";
import { commitmentState } from "@/lib/commitments";
import { decisionsApi, DECISION_STATUS_LABEL, type DecisionRecord, type Evidence } from "@/lib/decisions";
import { documentsApi, SENSITIVITY_LABEL, type Document } from "@/lib/documents";
import type { ApiError } from "@/lib/http";
import { meetingsApi, type Meeting } from "@/lib/meetings";
import { RESOLUTION_STATUS_LABEL, RESOLUTION_STATUS_TONE } from "@/lib/resolutions";
import { useSaved } from "@/lib/saved";
import { useMemory } from "@/lib/use-memory";
import { formatDate, formatDay } from "@/lib/utils";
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
  const replacedLabel = d.status === "superseded" ? "Replaced by" : d.status === "deferred" ? "Taken up again as" : "Replacement proposed:";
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
        <DecisionActions decision={d} members={members ?? []} {...movesFor(d)} />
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
          <p className={quiet}>It replaces nothing, and nothing has replaced it.</p>
        )}
        <ul className="space-y-1 text-sm text-foreground">
          {record.replaces.map((r) => (
            <li key={r.id}>
              {r.status === "deferred" ? "Takes up again" : r.status === "superseded" ? "Replaced" : "Proposed to replace"}{" "}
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

      <Section title="Carried out by">
        {record.resolutions.length === 0 && record.commitments.length === 0 && record.commitments_withheld === 0 && (
          <p className={quiet}>No resolutions or commitments yet.</p>
        )}
        <ul className="space-y-2 text-sm">
          {record.resolutions.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Link href={`/resolutions#${r.id}`} className={link}>{r.title}</Link>
              <span className="text-muted-foreground">Resolution</span>
              <Badge tone={RESOLUTION_STATUS_TONE[r.status]}>{RESOLUTION_STATUS_LABEL[r.status]}</Badge>
            </li>
          ))}
          {record.commitments.map((c) => {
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
        {record.commitments_withheld > 0 && (
          <p className={`mt-2 ${quiet}`}>{record.commitments_withheld} {record.commitments_withheld === 1 ? "commitment is" : "commitments are"} above your clearance.</p>
        )}
      </Section>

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
            { name: "document_id", label: "Document", kind: "select", required: true, options: documents.map((d) => ({ id: d.id, label: d.title })) },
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
