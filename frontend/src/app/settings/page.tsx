"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { RecordDialog } from "@/components/record-dialog";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { MemoToggle, PalettePicker, ThemeToggle } from "@/components/theme";
import { Memo } from "@/components/memo";
import { Card } from "@/components/ui/card";
import { useCanEdit, useRefreshSession, useSession } from "@/components/session-gate";
import { Said, useSaid } from "@/components/ui/said";
import { INTAKE_SENSITIVITIES, SENSITIVITY_LABEL, type Sensitivity } from "@/lib/documents";
import { BOARD_MEETS, STAGES, profileApi, zoneLabel, zoneOptions, type Company } from "@/lib/profile";
import { WHO_SEES } from "../documents/who-sees";

/** By clearance, lowest first. Each level reads everything below it. */
const MAY_SEE = [
  "Public records only",
  "Public records, and what is shared with investors",
  "Everything except confidential and restricted records",
  "Everything except restricted records",
  "Everything, restricted records included",
];

const ABOUT_MEMO = [
  { text: "I am Memo. Elephants do not forget, and neither does your board’s record." },
  { text: "Drag me and I turn round. The arrow keys do it too." },
  { text: "Choose other colours, and I change mine." },
];

type Row = [string, React.ReactNode];

/** What the server says about this session and its company, and nothing else. */
export default function SettingsPage() {
  const ctx = useSession()?.context;
  const refresh = useRefreshSession();
  const canEdit = useCanEdit();
  const [editing, setEditing] = useState<"you" | "company" | null>(null);
  const [said, setSaid] = useSaid();
  const company = ctx?.company;
  // Known in the browser only, so the first HTML has none.
  const site = useSyncExternalStore(() => () => {}, () => window.location.origin, () => "");
  const address = site && ctx && ctx.can_edit_self !== false && `${site}/dashboard?company=${ctx.workspace_id}`;

  const you: Row[] = [
    ["Name", ctx?.name ?? "—"],
    ["Job title", ctx?.job_title ?? "—"],
    ["Time zone", ctx?.time_zone ? zoneLabel(ctx.time_zone) : "—"],
    ["Role here", ctx ? ctx.role.charAt(0).toUpperCase() + ctx.role.slice(1) : "—"],
    ["What you may see", ctx ? MAY_SEE[ctx.clearance] ?? "Set by your role" : "—"],
  ];
  const level = company?.default_sensitivity ?? null;
  const theCompany: Row[] = company
    ? [
        ["Name", company.name],
        ["Stage", company.stage ? STAGES[company.stage] : "—"],
        ["Industry", company.industry ?? "—"],
        ["Time zone", company.time_zone ? zoneLabel(company.time_zone) : "—"],
        ["The board meets", company.board_meets ? BOARD_MEETS[company.board_meets] : "—"],
        ["Work is due soon", daysAhead(company.reminder_days)],
        ["New documents and notes", level === null ? "You choose who may read each one" : `Start as ${SENSITIVITY_LABEL[level]}. ${WHO_SEES[level]}.`],
      ]
    : [];
  const device: Row[] = [
    ["Colours", <PalettePicker key="colours" />],
    ["Light or dark", <ThemeToggle key="theme" />],
    ["Memo, the elephant", (
      <div key="memo" className="flex flex-wrap items-start justify-between gap-4">
        <MemoToggle />
        <Memo lines={ABOUT_MEMO} bubble="right-full bottom-0 mr-2" />
      </div>
    )],
  ];

  async function saved(what: string) {
    await refresh(); // before the form closes, or the page still shows the old words
    setEditing(null);
    setSaid(what);
  }

  return (
    <div className="page">
      <PageHeader title="Settings" description="You, your company, and how Meridian looks on this device." />
      <Said>{said}</Said>

      {/* The public demo is one founder for everybody, so nobody may rename them. */}
      <Section title="You" rows={you} onEdit={ctx && ctx.can_edit_self !== false ? () => setEditing("you") : undefined} edit="Edit your details" />
      {company && (
        <Section
          title="Your company"
          rows={theCompany}
          onEdit={canEdit && (ctx.role === "founder" || ctx.role === "admin") ? () => setEditing("company") : undefined}
          edit="Edit the company"
        />
      )}
      <Section title="This device" rows={device} />

      {address && (
        <p className="mt-4 text-sm text-foreground">
          To sign in on another phone or computer, open <span className="font-medium break-all select-all">{address}</span>
        </p>
      )}

      <details className="mt-4 text-sm text-muted-foreground">
        <summary className="w-fit cursor-pointer py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">Details for support</summary>
        <p className="mt-1">Clearance {ctx?.clearance ?? "—"}. Workspace ID <span className="break-all">{ctx?.workspace_id ?? "—"}</span></p>
      </details>
      <p className="mt-4 text-sm text-muted-foreground">
        A founder or an admin sets what each person may see, under{" "}
        <Link href="/people" className="text-accent-emphasis underline underline-offset-2">People</Link>.{" "}
        <Link href="/privacy" className="text-accent-emphasis underline underline-offset-2">What Meridian stores</Link>
      </p>

      {editing === "you" && ctx && (
        <RecordDialog
          title="Edit your details"
          record={ctx.principal_id}
          description="They are the same in every workspace you are in."
          mustChange
          fields={[
            { name: "name", label: "Name", required: true, value: ctx.name, maxLength: 120, hint: "Shown beside everything you record or approve, earlier records included." },
            { name: "job_title", label: "Job title", value: ctx.job_title, maxLength: 120 },
            { name: "time_zone", label: "Time zone", kind: "select", value: ctx.time_zone, options: zoneOptions(ctx.time_zone), hint: "Founders and admins see it under People. Meeting times always follow the device you are on." },
          ]}
          onSave={async (values) => {
            await profileApi.updateMine(values);
            await saved("Your details are saved.");
          }}
          onClose={() => setEditing(null)}
        />
      )}
      {editing === "company" && company && (
        <RecordDialog
          title="Edit the company"
          record={ctx.workspace_id}
          description="Everybody in this workspace can see this."
          mustChange
          fields={[
            { name: "name", label: "Name", required: true, value: company.name, maxLength: 120 },
            { name: "stage", label: "Stage", kind: "select", value: company.stage, options: options(STAGES) },
            { name: "industry", label: "Industry", value: company.industry, maxLength: 120 },
            { name: "time_zone", label: "Time zone", kind: "select", value: company.time_zone, options: zoneOptions(company.time_zone), hint: "Shown when somebody in another zone plans a meeting." },
            { name: "board_meets", label: "The board meets", kind: "select", value: company.board_meets, options: options(BOARD_MEETS) },
            {
              name: "reminder_days", label: "Say that work is due soon", kind: "select", required: true,
              value: String(company.reminder_days),
              options: Array.from({ length: 61 }, (_, n) => ({ id: String(n), label: daysAhead(n) })),
            },
            {
              name: "default_sensitivity", label: "New documents and notes start as", kind: "select",
              value: level === null ? null : String(level),
              options: INTAKE_SENSITIVITIES.map((l) => ({ id: String(l), label: `${SENSITIVITY_LABEL[l]}: ${WHO_SEES[l]}` })),
              hint: "Whoever adds one sees this and can change it. What is already here keeps its level.",
            },
          ]}
          onSave={async ({ default_sensitivity: start, reminder_days, ...values }) => {
            await profileApi.updateCompany(company.version, {
              ...values,
              reminder_days: Number(reminder_days),
              default_sensitivity: start === null ? null : (Number(start) as Sensitivity),
            } as Partial<Company>);
            await saved("The company is saved.");
          }}
          onStale={refresh}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

const daysAhead = (n: number) => `${n} ${n === 1 ? "day" : "days"} ahead`;

const options = (labels: Record<string, string>) => Object.entries(labels).map(([id, label]) => ({ id, label }));

function Section({ title, rows, edit, onEdit }: { title: string; rows: Row[]; edit?: string; onEdit?: () => void }) {
  return (
    <section className="mt-8 max-w-3xl">
      <div className="flex min-h-9 items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-foreground">{title}</h2>
        {onEdit && <Button size="sm" variant="secondary" onClick={onEdit} aria-label={edit}>Edit</Button>}
      </div>
      <Card className="mt-3">
        <dl className="divide-y divide-border">
          {rows.map(([label, value]) => (
            <div key={label} className="grid gap-x-6 gap-y-1 px-5 py-4 text-sm sm:grid-cols-[11rem_minmax(0,1fr)] sm:px-6">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-medium break-words text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </section>
  );
}
