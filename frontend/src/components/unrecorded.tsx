"use client";

import { useEffect, useState } from "react";
import { useAsk } from "@/components/assistant/ask-context";
import { AssistantForm } from "@/components/assistant/forms";
import { useCanEdit } from "@/components/session-gate";
import { Button } from "@/components/ui/button";
import { DocumentLink } from "@/components/ui/document-link";
import { Passage } from "@/components/ui/passage";
import { boardMembersApi } from "@/lib/board-members";
import { relation, unrecorded } from "@/lib/graph";
import { announceSaved } from "@/lib/saved";

export type LeftOut = ReturnType<typeof unrecorded>;

const count = (n: number, one: string) => (n === 0 ? null : `${n} ${one}${n === 1 ? "" : "s"}`);

/** "2 decisions and 1 task", or nothing. */
export const countLeftOut = (left: LeftOut) => [count(left.decisions.length, "decision"), count(left.work.length, "task")].filter(Boolean).join(" and ");

/** What the documents of a meeting name and the record does not have. Each opens the form, filled in; a person saves it. */
export function Unrecorded({ left, closed = false, onRecord }: { left: LeftOut; /** Its meeting has ended, and takes no more decisions. */ closed?: boolean | ((meeting: string) => boolean); /** When this list goes away before the form can open: the panel opens it instead. */ onRecord?: () => void }) {
  const say = useAsk();
  const canEdit = useCanEdit();
  const [form, setForm] = useState<{ form: "decision" | "commitment"; title: string } | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  // Somebody can approve a thing in a transcript without being on the board, and the difference matters here.
  const [people, setPeople] = useState<Set<string> | null>(null);
  useEffect(() => {
    let live = true;
    boardMembersApi.list({ active: "all" }).then((all) => live && setPeople(new Set(all.map((m) => m.full_name.toLowerCase()))), () => {});
    return () => {
      live = false;
    };
  }, []);
  const stranger = (name: string) => (people && !people.has(name.toLowerCase()) ? `. ${name.split(" ")[0]} is not on your People list` : "");
  const rows = [
    ...left.decisions.map((e) => ({ edge: e, title: e.sourceLabel, what: "Possible decision", said: left.sides.filter((s) => s.targetLabel === e.sourceLabel), ask: (typeof closed === "function" ? closed(e.targetLabel) : closed) ? null : { form: "decision" as const, title: e.sourceLabel } })),
    ...left.work.map(({ edge, task, owner }) => ({ edge, title: task, what: `Task for ${owner}${stranger(owner)}`, said: [], ask: { form: "commitment" as const, title: `For ${owner}: ${task}` } })),
  ];
  return (
    <>
    {blocked && <p role="alert" className="py-2 text-sm text-danger-emphasis">{blocked}</p>}
    {form && <AssistantForm {...form} onSaved={announceSaved} onClose={() => setForm(null)} onBlocked={(why) => { setForm(null); setBlocked(why); }} />}
    <ul className="divide-y divide-border">
      {rows.map(({ edge, title, what, said, ask }) => (
        <li key={edge.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm">
          <div className="min-w-0">
            <p className="font-medium break-words text-foreground">{title}</p>
            <p className="text-xs text-muted-foreground">{what}. From <DocumentLink id={edge.documentId} at={edge.id}>{edge.document}</DocumentLink></p>
            {said.map((s) => <Passage key={s.id} verified quote={s.quote} className="mt-2" source={`${s.sourceLabel} ${relation(s.relation)} it${stranger(s.sourceLabel)}`} />)}
          </div>
          {canEdit && ask && <Button size="sm" variant="secondary" aria-label={`Record it: ${title}`} onClick={() => {
            setBlocked(null);
            if (!onRecord) return setForm(ask);
            onRecord();
            say(`Add a ${ask.form}${ask.form === "decision" ? ":" : ""} ${ask.title.replace(/^For /, "for ")}`);
          }}>Record it</Button>}
        </li>
      ))}
    </ul>
    </>
  );
}
