"use client";

import Link from "next/link";
import { PageHeader } from "@/components/ui/page-header";
import { ThemeToggle } from "@/components/theme";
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

/** What the server says about this session, and nothing else. It knows the workspace's ID, not its name. */
export default function SettingsPage() {
  const ctx = useSession()?.context;

  const rows: [string, React.ReactNode][] = [
    ["Signed in as", ctx ? `${ctx.name}, ${ctx.role}` : "—"],
    ["What you may see", ctx ? `${MAY_SEE[ctx.clearance] ?? "Set by your role"} (clearance ${ctx.clearance})` : "—"],
    ["Workspace ID", <span key="id" className="break-all">{ctx?.workspace_id ?? "—"}</span>],
    ["Theme", <span key="theme">
      {/* The header has the switch, except on a phone, where there is no room for it. */}
      <ThemeToggle className="sm:hidden" />
      <span className="max-sm:hidden">Light, dark, or the same as your device. Choose at the top of any page.</span>
    </span>],
  ];

  return (
    <div className="page">
      <PageHeader title="Settings" description="Your account in this workspace." />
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
      <p className="mt-4 text-sm text-muted-foreground">
        A founder or an admin sets what each person may see, under{" "}
        <Link href="/people" className="text-accent-emphasis underline underline-offset-2">People</Link>.
      </p>
    </div>
  );
}
