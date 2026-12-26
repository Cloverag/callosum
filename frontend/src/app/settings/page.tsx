"use client";

import Link from "next/link";
import { PageHeader } from "@/components/ui/page-header";
import { MemoToggle, PalettePicker, ThemeToggle } from "@/components/theme";
import { Memo } from "@/components/memo";
import { Card } from "@/components/ui/card";
import { useSession } from "@/components/session-gate";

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

/** What the server says about this session, and nothing else. It knows the workspace's ID, not its name. */
export default function SettingsPage() {
  const ctx = useSession()?.context;

  const rows: [string, React.ReactNode][] = [
    ["Signed in as", ctx ? `${ctx.name}, ${ctx.role}` : "—"],
    ["What you may see", ctx ? `${MAY_SEE[ctx.clearance] ?? "Set by your role"}` : "—"],
    ["Colours", <PalettePicker key="colours" />],
    ["Light or dark", <ThemeToggle key="theme" />],
    ["Memo, the elephant", (
      <div key="memo" className="flex flex-wrap items-start justify-between gap-4">
        <MemoToggle />
        <Memo lines={ABOUT_MEMO} bubble="right-full bottom-0 mr-2" />
      </div>
    )],
  ];

  return (
    <div className="page">
      <PageHeader title="Settings" description="Your account, and how Meridian looks on this device." />
      <Card className="mt-6 max-w-3xl">
        <dl className="divide-y divide-border">
          {rows.map(([label, value]) => (
            <div key={label} className="grid gap-x-6 gap-y-1 px-5 py-4 text-sm sm:grid-cols-[10rem_minmax(0,1fr)] sm:px-6">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-medium break-words text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <details className="mt-4 text-sm text-muted-foreground">
        <summary className="w-fit cursor-pointer py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">Details for support</summary>
        <p className="mt-1">Clearance {ctx?.clearance ?? "—"}. Workspace ID <span className="break-all">{ctx?.workspace_id ?? "—"}</span></p>
      </details>
      <p className="mt-4 text-sm text-muted-foreground">
        A founder or an admin sets what each person may see, under{" "}
        <Link href="/people" className="text-accent-emphasis underline underline-offset-2">People</Link>.{" "}
        <Link href="/privacy" className="text-accent-emphasis underline underline-offset-2">What Meridian stores</Link>
      </p>
    </div>
  );
}
