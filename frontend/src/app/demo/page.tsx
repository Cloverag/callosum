"use client";

import { useCallback, useEffect, useState } from "react";

import { useRefreshSession } from "@/components/session-gate";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { loadFailedText } from "@/lib/error-text";
import { ApiError, apiGet } from "@/lib/http";
import { documentsApi, type Document } from "@/lib/documents";
import type { BoardPack } from "@/lib/packs";
import {
  listDemoIdentities,
  selectDemoIdentity,
  type DemoIdentity,
  type DemoIdentityOption,
} from "@/lib/demo";

/**
 * One board pack, opened as different people.
 *
 * Nothing here is worked out in the browser: the documents are the rows the server sent, and the
 * withheld count is its own. The pack's id comes from `NEXT_PUBLIC_DEMO_PACK_ID`, made afresh by
 * every seed (`scripts/seed_demo_board.py`), with no fallback: a wrong id would show another pack.
 */
const PACK_ID = process.env.NEXT_PUBLIC_DEMO_PACK_ID ?? "";

export default function DemoPage() {
  const [options, setOptions] = useState<DemoIdentityOption[] | null | undefined>(undefined);
  const [active, setActive] = useState<DemoIdentity | null>(null);
  const [pack, setPack] = useState<BoardPack | null>(null);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const refreshSession = useRefreshSession();

  useEffect(() => {
    listDemoIdentities().then(setOptions);
  }, []);

  const choose = useCallback(async (identity: DemoIdentity) => {
    setBusy(true);
    setError(null);
    try {
      await selectDemoIdentity(identity);
      // A pack names its documents by id only, so their titles are a second request.
      const [fresh, docs] = await Promise.all([
        apiGet<BoardPack>(`/packs/${PACK_ID}`),
        documentsApi.list(),
        refreshSession(), // the header names whoever the gate last asked about
      ]);
      setTitles(Object.fromEntries(docs.map((d: Document) => [d.id, d.title])));
      setPack(fresh);
      setActive(identity);
    } catch (err) {
      setPack(null);
      setTitles({});
      setError(
        err instanceof ApiError
          ? loadFailedText("The pack", err)
          : "The pack could not be loaded.",
      );
    } finally {
      setBusy(false);
    }
  }, [refreshSession]);

  // `undefined` is still asking; `null` is the server saying there is no selector.
  if (options === undefined) {
    return (
      <p role="status" className="page text-sm text-muted-foreground">
        <title>Demo · Meridian</title>
        Loading the demo…
      </p>
    );
  }

  if (options === null || !PACK_ID) {
    return (
      <div className="page">
        <PageHeader
          title={options === null ? "The demo is not available here" : "The demo is not set up yet"}
          tab="Demo"
          description={options === null ? "This copy of Meridian does not offer it." : "Whoever runs this site has to choose the board pack it shows."}
        />
        <PrivacyLink className="mt-6" />
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader
        title="Who are you?"
        tab="Demo"
        description="Choose a person. The same board pack opens with only what that person may read, and says how much it holds back."
      />

      <div className="mt-6 flex flex-wrap gap-2">
        {options.map((o) => (
          <Button
            key={o.symbol}
            variant="secondary"
            disabled={busy}
            onClick={() => choose(o.symbol)}
            aria-pressed={active === o.symbol}
            className="aria-pressed:border-accent aria-pressed:bg-accent-subtle aria-pressed:text-accent-emphasis"
          >
            {o.label}
          </Button>
        ))}
      </div>

      {error && <p role="alert" className="mt-6 text-sm text-danger-emphasis">{error}</p>}

      <div aria-live="polite">
        {pack && (
          <Card className="mt-6 max-w-3xl p-5 sm:p-6">
            <h2 className="text-lg font-semibold break-words text-foreground">{pack.title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {pack.items.length} document{pack.items.length === 1 ? "" : "s"}, {pack.withheld_items} withheld
            </p>
            <ol className="mt-4 divide-y divide-border">
              {pack.items.map((item) => (
                <li key={item.id} className="py-3 text-sm font-medium break-words text-foreground">
                  {titles[item.document_id] ?? "A document whose title could not be read"}
                </li>
              ))}
            </ol>
            {pack.withheld_items > 0 && (
              <p className="mt-4 max-w-prose text-sm text-warning-emphasis">
                {pack.withheld_items === 1
                  ? "1 document exists in this pack that you may not read."
                  : `${pack.withheld_items} documents exist in this pack that you may not read.`}{" "}
                Meridian says so, or you would take the pack for complete.
              </p>
            )}
          </Card>
        )}
      </div>

      <PrivacyLink className="mt-10">These people and their minutes are made up. Choosing one signs you in as them. </PrivacyLink>
    </div>
  );
}

function PrivacyLink({ className, children }: { className: string; children?: React.ReactNode }) {
  return (
    <p className={`${className} max-w-prose text-xs text-muted-foreground`}>
      {children}
      <a className="text-accent-emphasis underline underline-offset-2" href="/privacy">Privacy</a>
    </p>
  );
}
