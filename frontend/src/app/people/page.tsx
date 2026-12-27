"use client";

import { useCallback, useEffect, useState } from "react";
import { RecordDialog, type RecordField } from "@/components/record-dialog";
import { useCanEdit, useSession } from "@/components/session-gate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Monogram } from "@/components/ui/monogram";
import { EmptyList } from "@/components/ui/empty-list";
import { Entry } from "@/components/ui/entry";
import { ListLoading } from "@/components/ui/list-loading";
import { LoadFailed, asApiError } from "@/components/ui/load-failed";
import { PageHeader } from "@/components/ui/page-header";
import { Said, useSaid } from "@/components/ui/said";
import {
  BOARD_ROLE_LABEL,
  VOTING_STATUS_LABEL,
  VOTING_STATUS_TONE,
  boardMembersApi,
  type BoardMember,
  type BoardMemberFields,
} from "@/lib/board-members";
import { serverMessage } from "@/lib/error-text";
import type { ApiError } from "@/lib/http";
import { ACCESS_ROLES, peopleApi, type AccessRequest, type Person } from "@/lib/people";
import { zoneLabel } from "@/lib/profile";

type Form = {
  title: string;
  /** The id of the member or the person it changes. */
  record?: string;
  description: string;
  saveLabel?: string;
  danger?: boolean;
  fields: RecordField[];
  done: string;
  save: (values: Record<string, string | null>) => Promise<unknown>;
};

const options = (labels: Record<string, string>) => Object.entries(labels).map(([id, label]) => ({ id, label }));
const roleName = (role: string) => role.charAt(0).toUpperCase() + role.slice(1);

/**
 * Two lists that are easy to confuse: who sits on the board, and who can sign in. A director
 * may do the first without the second, so neither is derived from the other.
 */
export default function PeoplePage() {
  const context = useSession()?.context;
  const canEdit = useCanEdit();
  const seesAccess = context?.role === "founder" || context?.role === "admin";

  const [members, setMembers] = useState<BoardMember[] | null>(null);
  const [people, setPeople] = useState<Person[] | null>(null);
  const [requests, setRequests] = useState<AccessRequest[]>([]);
  const [membersError, setMembersError] = useState<ApiError | null>(null);
  const [peopleError, setPeopleError] = useState<ApiError | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<Form | null>(null);
  const [announcement, setAnnouncement] = useSaid();

  const load = useCallback(async () => {
    const board = boardMembersApi.list({ active: "all" }).then(setMembers).catch((e) => setMembersError(asApiError(e)));
    const access = seesAccess
      ? Promise.all([peopleApi.list(), peopleApi.requests()])
          .then(([ps, rs]) => {
            setPeople(ps);
            setRequests(rs);
          })
          .catch((e) => setPeopleError(asApiError(e)))
      : null;
    await Promise.all([board, access]);
  }, [seesAccess]);
  useEffect(() => void load(), [load]);

  /** One change made by a button, with no form to show its error in. */
  async function run(change: () => Promise<unknown>, done: string) {
    setBusy(true);
    setFailed(null);
    try {
      await change();
      setAnnouncement(done);
    } catch (e) {
      setFailed(serverMessage(asApiError(e)));
    } finally {
      await load(); // after a refusal too, or every retry sends the same old version
      setBusy(false);
    }
  }

  function editMember(was?: BoardMember) {
    setForm({
      title: was ? "Edit board member" : "Add a board member",
      record: was?.id,
      description: "Everyone in this workspace can see the board. This does not let them sign in.",
      saveLabel: was ? undefined : "Add member",
      done: was ? "Board member saved." : "Board member added.",
      fields: [
        {
          name: "full_name", label: "Name", required: true, value: was?.full_name,
          warn: (typed) => {
            const twin = members?.find((m) => m.id !== was?.id && m.full_name.trim().toLowerCase() === typed.trim().toLowerCase());
            return twin && (twin.active ? `${twin.full_name} is already on the board.` : `${twin.full_name} was on the board before, and is still listed.`);
          },
        },
        { name: "role", label: "Role on the board", kind: "select", required: true, value: was?.role, options: options(BOARD_ROLE_LABEL) },
        { name: "voting", label: "Voting", kind: "select", required: true, value: was?.voting, options: options(VOTING_STATUS_LABEL) },
        { name: "organization", label: "Organisation", value: was?.organization },
        { name: "contact_email", label: "Email", kind: "email", value: was?.contact_email },
        // Whoever holds the login may vote for the seat, so only founders and admins choose it.
        ...(people
          ? [{
              name: "principal_id", label: "Their login", kind: "select" as const, value: was?.principal_id,
              options: people.map((p) => ({ id: p.principal_id, label: `${p.name} (${roleName(p.role)})` })),
            }]
          : []),
      ],
      save: (values) =>
        was
          ? boardMembersApi.update(was.id, { expected_version: was.version, ...changed(values, was) })
          : boardMembersApi.create(values as BoardMemberFields),
    });
  }

  function giveAccess(to?: Person) {
    setForm({
      title: to ? `Change ${to.name}'s role` : "Give someone access",
      record: to?.principal_id,
      description: to
        ? "It takes effect at once."
        : "Ask them to sign in. Their account ID is on the screen that asks for a workspace. Then send them the workspace ID.",
      saveLabel: to ? "Change role" : "Give access",
      done: to ? "Role changed." : "Access given.",
      fields: [
        ...(to ? [] : [{ name: "principal_id", label: "Account ID", required: true }]),
        { name: "role", label: "Role", kind: "select", required: true, value: to?.role, options: ACCESS_ROLES },
      ],
      save: (values) => peopleApi.grant(to?.principal_id ?? values.principal_id!, values.role!),
    });
  }

  function markAsLeft(m: BoardMember) {
    setForm({
      title: `Mark ${m.full_name} as having left?`,
      description: "They can take on no new work or votes. Everything they did stays on record, and you can bring them back.",
      saveLabel: "Mark as left",
      done: `${m.full_name} is marked as having left.`,
      fields: [],
      save: () => boardMembersApi.setActive(m.id, false, m.version),
    });
  }

  function removeAccess(person: Person) {
    setForm({
      title: `Remove ${person.name}'s access?`,
      description: "They can no longer open this workspace. Everything they recorded stays, and you can give access again.",
      saveLabel: "Remove access",
      danger: true,
      done: "Access removed.",
      fields: [],
      save: () => peopleApi.remove(person.principal_id),
    });
  }

  const nameOf = (id: string) => people?.find((p) => p.principal_id === id)?.name;

  return (
    <div className="page">
      <PageHeader
        title="People"
        description="Who sits on the board, and who can sign in."
        // There from the start: a button that arrives with the list pushes the page down on a phone.
        actions={canEdit && !membersError && <Button disabled={!members} onClick={() => editMember()}>Add member</Button>}
      />
      <Said>{announcement}</Said>
      {failed && <p role="alert" className="mt-4 text-sm text-danger-emphasis">That was not saved. {failed}</p>}

      <h2 className="mt-8 text-lg font-semibold text-foreground">The board</h2>
      <div className="mt-3">
        {membersError ? (
          <LoadFailed what="Board members" error={membersError} />
        ) : members === null ? (
          <ListLoading what="board members" />
        ) : members.length === 0 ? (
          <EmptyList title="No board members yet">Every vote and every commitment needs one of them.</EmptyList>
        ) : (
          <Sheet>
            {members.map((m) => (
              <Row
                key={m.id}
                margin={
                  <>
                    <span>{BOARD_ROLE_LABEL[m.role]}</span>
                    {m.active
                      ? <Badge tone={VOTING_STATUS_TONE[m.voting]}>{VOTING_STATUS_LABEL[m.voting]}</Badge>
                      : <Badge>Left the board</Badge>}
                  </>
                }
                name={m.full_name}
                detail={[m.organization, m.contact_email].filter(Boolean).join(". ")}
                warning={m.active && m.role === "observer" && m.voting === "voting" ? "Observers do not usually vote: check this seat" : undefined}
              >
                {canEdit && m.active && (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => editMember(m)} aria-label={`Edit ${m.full_name}`}>
                    Edit
                  </Button>
                )}
                {canEdit && (
                  <Button
                    size="sm" variant="ghost" disabled={busy}
                    aria-label={`${m.active ? "Mark as left" : "Bring back"}: ${m.full_name}`}
                    onClick={() => m.active ? markAsLeft(m) : run(() => boardMembersApi.setActive(m.id, true, m.version), `${m.full_name} is back on the board.`)}
                  >
                    {m.active ? "Mark as left" : "Bring back"}
                  </Button>
                )}
              </Row>
            ))}
          </Sheet>
        )}
      </div>

      {/* After the board has its real height, so that nothing on screen moves. */}
      {seesAccess && (members || membersError) && (
        <>
          <div className="mt-10 flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-lg font-semibold text-foreground">Who can sign in</h2>
              <details className="mt-1 text-sm text-muted-foreground">
                <summary className="w-fit cursor-pointer py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">Workspace ID, to send to someone new</summary>
                <span className="break-all text-foreground">{context?.workspace_id}</span>
              </details>
            </div>
            {canEdit && !peopleError && <Button variant="secondary" disabled={!people} onClick={() => giveAccess()}>Give access</Button>}
          </div>
          <div className="mt-3">
            {peopleError ? (
              <LoadFailed what="Access" error={peopleError} />
            ) : people === null ? (
              <ListLoading what="who can sign in" />
            ) : (
              <Sheet>
                {/* What waits for an answer comes first. */}
                {requests.map((r) => {
                  const who = nameOf(r.principal_id) ?? `Account ${r.principal_id}`;
                  return (
                    <Row
                      key={r.id}
                      margin={<Badge tone="warning">Asked for access</Badge>}
                      name={who}
                      detail={`${nameOf(r.requested_by) ?? "Somebody"} asked for them to be ${roleName(r.role)}`}
                    >
                      {canEdit && (
                        <>
                          <Button size="sm" variant="secondary" disabled={busy} aria-label={`Approve: ${who}`}
                            onClick={() => run(() => peopleApi.decide(r.id, "approve"), "Access given.")}>
                            Approve
                          </Button>
                          <Button size="sm" variant="ghost" disabled={busy} aria-label={`Reject: ${who}`}
                            onClick={() => run(() => peopleApi.decide(r.id, "reject"), "Request rejected.")}>
                            Reject
                          </Button>
                        </>
                      )}
                    </Row>
                  );
                })}
                {people.map((p) => (
                  <Row key={p.principal_id} margin={<span>{roleName(p.role)}</span>} name={p.name} detail={[p.job_title, p.time_zone && zoneLabel(p.time_zone)].filter(Boolean).join(", ")}>
                    {canEdit && (
                      <>
                        <Button size="sm" variant="secondary" disabled={busy} onClick={() => giveAccess(p)} aria-label={`Change ${p.name}'s role`}>
                          Change role
                        </Button>
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => removeAccess(p)} aria-label={`Remove ${p.name}'s access`}>
                          Remove
                        </Button>
                      </>
                    )}
                  </Row>
                ))}
              </Sheet>
            )}
          </div>
        </>
      )}

      {form && (
        <RecordDialog
          title={form.title}
          record={form.record}
          description={form.description}
          saveLabel={form.saveLabel}
          danger={form.danger}
          fields={form.fields}
          mustChange={form.fields.some((f) => f.value)}
          onSave={async (values) => {
            await form.save(values);
            await load(); // before the form closes, or the next click sends a version that is gone
            setForm(null);
            setAnnouncement(form.done);
          }}
          onStale={load}
          onClose={() => setForm(null)}
        />
      )}
    </div>
  );
}

/** Only what moved: the server treats a login that is sent as one being linked. */
const changed = (values: Record<string, string | null>, was: BoardMember): Partial<BoardMemberFields> =>
  Object.fromEntries(Object.entries(values).filter(([name, value]) => value !== was[name as keyof BoardMember]));

function Sheet({ children }: { children: React.ReactNode }) {
  return (
    <Card>
      <ul className="divide-y divide-border">{children}</ul>
    </Card>
  );
}

function Row({ margin, name, detail, warning, children }: { margin: React.ReactNode; name: string; detail?: string; warning?: string; children?: React.ReactNode }) {
  return (
    <li>
      <Entry className="py-4" margin={margin}>
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <div className="flex min-w-0 flex-[1_1_12rem] gap-3">
            <Monogram name={name} />
            <div className="min-w-0">
            <span className="block font-semibold break-words text-foreground">{name}</span>
            {detail && <p className="mt-0.5 text-sm break-words text-muted-foreground">{detail}</p>}
            {warning && <Badge tone="warning" className="mt-1 whitespace-normal">{warning}</Badge>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">{children}</div>
        </div>
      </Entry>
    </li>
  );
}
