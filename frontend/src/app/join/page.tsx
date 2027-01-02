"use client";

import { useEffect, useState } from "react";
import { Memo } from "@/components/memo";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { JOIN_LOGIN_URL, OTHER_ACCOUNT_URL } from "@/lib/auth";
import { serverMessage } from "@/lib/error-text";
import { ApiError } from "@/lib/http";
import { acceptInvitation, lookAtInvitation, type Offer } from "@/lib/invitations";
import { ACCESS_ROLES } from "@/lib/people";
import { formatDate } from "@/lib/utils";

const CLOSED = "It was used, withdrawn or replaced, or is more than 7 days old. Ask whoever sent it for a new one.";

/** Why signing in did not end in joining. The names are the server's (`Acceptance.outcome`). */
const PROBLEMS: Record<string, string> = {
  closed: CLOSED,
  email: "You signed in with a different email address than the one invited. Press “Use another account” and sign out there. Then open the link again and sign in with the invited address.",
  unverified: "Your login has no confirmed email address. Confirm it where you sign in, then open the link again.",
  known: "Somebody with this email address is already in Meridian with another login. Sign in the way you did before, or ask for a link to a different address. If that login is gone, whoever runs Meridian for you can connect the new one.",
  again: "That did not finish. Open the link again.",
};

/** Where an invitation link leads, signed in or not. Nobody joins by opening it. */
export default function JoinPage() {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const read = () => {
      const secret = window.location.hash.slice(1);
      const why = new URLSearchParams(window.location.search).get("problem");
      setOffer(null);
      if (!secret) return setProblem((why && Object.hasOwn(PROBLEMS, why) && PROBLEMS[why]) || "This link is not complete. Copy all of it, or ask for a new one.");
      setProblem(null);
      lookAtInvitation(secret).then(setOffer, (e) => setProblem(said(e)));
    };
    read();
    // The link opened again in this tab changes only what is after the `#`.
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  async function join() {
    setBusy(true);
    try {
      await acceptInvitation(window.location.hash.slice(1));
      window.location.assign(JOIN_LOGIN_URL);
    } catch (e) {
      setProblem(said(e));
      setBusy(false);
    }
  }

  const [role, may] = (ACCESS_ROLES.find((r) => r.id === offer?.role)?.label ?? offer?.role ?? "").split(": ");

  return (
    <main id="main" className="grid min-h-dvh place-items-center bg-surface p-4">
      <title>{`${offer ? `Join ${offer.company}` : "Invitation"} · Meridian`}</title>
      <Card className="rise-in w-full max-w-md p-6 sm:p-8">
        <Memo bubble="hidden" className="-mt-2 mb-4" />
        <p className="text-sm font-semibold text-foreground">Meridian</p>
        {problem ? (
          <>
            <h1 className="mt-3 font-record text-2xl leading-snug text-foreground">{problem === CLOSED ? "This link no longer works" : "You have not joined"}</h1>
            <p role="alert" className="mt-3 text-sm text-foreground">{problem}</p>
            {(problem === PROBLEMS.email || problem === PROBLEMS.unverified) && (
              <Button className="mt-6 w-full" onClick={() => { window.location.href = OTHER_ACCOUNT_URL; }}>Use another account</Button>
            )}
            {problem === CLOSED && <p className="mt-3 text-sm text-foreground">Joined already? <a className="text-accent-emphasis underline underline-offset-2" href="/dashboard">Go to Meridian</a></p>}
          </>
        ) : !offer ? (
          <>
            <h1 className="mt-3 font-record text-2xl leading-snug text-foreground">Your invitation</h1>
            <p role="status" className="mt-3 text-sm text-muted-foreground">Opening it…</p>
          </>
        ) : (
          <>
            <h1 className="mt-3 font-record text-2xl leading-snug text-balance break-words text-foreground">Join {offer.company}</h1>
            <p className="mt-3 text-sm text-foreground">
              {offer.name}, {offer.invited_by ? `${offer.invited_by} invites you` : "you are invited"} to this company’s board records.
            </p>
            <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Your role</dt>
              <dd className="text-foreground">{role}{may && <span className="block text-muted-foreground">{may}</span>}</dd>
              <dt className="text-muted-foreground">Sign in with</dt>
              <dd className="break-all text-foreground">{offer.email_hint}</dd>
              <dt className="text-muted-foreground">Works until</dt>
              <dd className="text-foreground">{formatDate(offer.expires_at)}</dd>
            </dl>
            <Button className="mt-6 w-full" loading={busy} onClick={join}>Sign in and join</Button>
          </>
        )}
      </Card>
    </main>
  );
}

const said = (e: unknown) =>
  e instanceof ApiError ? (e.status === 404 || e.status === 422 ? CLOSED : serverMessage(e)) : "Could not reach the server.";
