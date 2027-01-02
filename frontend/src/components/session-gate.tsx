"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Memo } from "@/components/memo";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError, drawnFor } from "@/lib/http";
import type { BoardMember } from "@/lib/board-members";
import { serverMessage } from "@/lib/error-text";
import { authApi, LOGIN_URL, OTHER_ACCOUNT_URL, type AuthContext } from "@/lib/auth";
import {
  listDemoIdentities,
  selectDemoIdentity,
  type DemoIdentity,
  type DemoIdentityOption,
} from "@/lib/demo";

/**
 * Stands between an unauthenticated browser and the application shell.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS EXISTS
 * ---------------------------------------------------------------------------
 * The API had `/auth/login`, `/auth/callback` and `/auth/workspace` from CP-A, and the
 * curl walkthrough in `docs/demo-setup.md` exercised all three. The browser never
 * could: the root route redirected straight to `/dashboard`, nothing linked to
 * `/auth/login`, and no surface could select a workspace. A visitor signed in — or did
 * not — and either way got a shell of failing panels.
 *
 * `lib/http.ts` already distinguished both cases (`isUnauthenticated`, `needsWorkspace`)
 * and `LoadFailed` already rendered "Select a workspace to continue." That was copy for
 * a control nobody had built. This is the control.
 *
 * ---------------------------------------------------------------------------
 * WHY IT IS A CLIENT GATE AND NOT MIDDLEWARE
 * ---------------------------------------------------------------------------
 * The session is an httpOnly signed cookie. Middleware could see that a cookie exists
 * but not whether it is valid, whether the membership behind it still stands, or
 * whether a workspace was chosen — so it would have to guess, and a guess that lets a
 * revoked member through is worse than no guard. `GET /auth/context` re-derives all of
 * it from the database on every call, which makes the honest check also the simple one.
 *
 * This is a routing convenience, not a security boundary. The boundary is RLS plus
 * `deps.current_principal`; every endpoint refuses on its own whatever this renders.
 */

type State =
  | { phase: "checking" }
  | { phase: "ready"; context: AuthContext }
  | { phase: "signed-out"; /** They pressed Sign out. */ left?: boolean }
  /**
   * `stale` marks the case where a workspace WAS selected and the server has
   * since refused it (403). The distinction only changes the copy — the remedy
   * is identical, because re-selecting is the one action that can overwrite the
   * workspace held in the session cookie.
   */
  | { phase: "needs-workspace"; stale?: boolean; /** Signed in to this one, by a link that names another. */ instead?: AuthContext }
  | { phase: "failed"; error: ApiError };

const WORKSPACE_STORAGE_KEY = "meridian.workspace_id";

/** The page somebody wanted when they had to sign in first, from the link in an e-mail for example. For this tab only. */
const WANTED_KEY = "meridian.wanted";

/** The company a link is about, from its `?company=`. */
function companyNamed(): string | null {
  const named = new URLSearchParams(window.location.search).get("company");
  return named && /^[0-9a-f-]{36}$/i.test(named) ? named.toLowerCase() : null;
}

/** Signed in, but the link is about another company: they are asked, and nothing switches by itself. */
const landed = (context: AuthContext): State =>
  companyNamed() && companyNamed() !== context.workspace_id ? { phase: "needs-workspace", instead: context } : { phase: "ready", context };

function signIn(rememberPage: boolean) {
  try {
    const { pathname, search, hash } = window.location;
    if (!rememberPage) sessionStorage.removeItem(WANTED_KEY);
    else if (pathname !== "/" && pathname !== "/dashboard") sessionStorage.setItem(WANTED_KEY, pathname + search + hash);
  } catch { /* storage is blocked: they land on the dashboard */ }
  window.location.href = LOGIN_URL;
}

/**
 * The authenticated session, for the shell that renders inside the gate.
 *
 * There is deliberately **one** fetch of `/auth/context` in the application. `Header`
 * consumes this rather than fetching for itself: two components asking independently
 * is how a header ends up naming one principal while the page below it renders
 * another's data.
 *
 * `null` outside the provider rather than a throw, so a component can be rendered in a
 * test without standing up the whole gate.
 */
type Session = { context: AuthContext; signOut: () => Promise<void> };

const SessionContext = createContext<Session | null>(null);

/** The signed-in principal, or `null` when rendered outside an authenticated shell. */
export function useSession(): Session | null {
  return useContext(SessionContext);
}

const RefreshSessionContext = createContext<() => Promise<void>>(async () => {});

/** Asks the server again who is signed in, for a page that switches identity itself. */
export function useRefreshSession(): () => Promise<void> {
  return useContext(RefreshSessionContext);
}

/**
 * Whether to offer controls that change board records. A courtesy, not a check: the
 * server refuses regardless, so an unknown answer shows the control.
 */
export function useCanEdit(): boolean {
  return useSession()?.context.can_edit !== false;
}

/** May the reader report on work this board member owns? An editor always; a director when the seat is their own. */
export function useMayReport(members: BoardMember[] | null): (owner: string) => boolean {
  const canEdit = useCanEdit();
  const me = useSession()?.context;
  const seats = me?.role === "director" ? (members ?? []).filter((m) => m.active && m.principal_id === me.principal_id) : [];
  return (owner) => canEdit || seats.some((m) => m.id === owner);
}

/**
 * The one route that must render without a session.
 *
 * `/demo` IS the sign-in for a deployment with no identity provider: it lists the
 * demo identities and calls `POST /auth/demo/select`, which establishes a real
 * session through the same `session.establish()` the OIDC callback uses. Gating it
 * behind `SignedOut` makes it unreachable — the only control there is a Sign in
 * button pointing at `/auth/login`, which answers 503 when `MERIDIAN_OIDC_ISSUER`
 * is unset, as it deliberately is on the public demo. The selector was reachable by
 * curl and by nothing else.
 *
 * `/privacy` is the public notice for that same unsigned visitor. Gating it
 * would send them to Sign in, which is the opposite of a privacy page.
 *
 * `/join` is where an invitation leads. Whoever opens it usually has no account yet.
 *
 * Rendering these outside the provider is safe: `useSession()` is typed
 * `Session | null` and its consumers (`Header`, `AssistantRail`) already handle the
 * null case, because that is the context default.
 */
const UNGATED_ROUTES = new Set(["/demo", "/privacy", "/join"]);

export function SessionGate({ children, initial = null }: { children: ReactNode; initial?: AuthContext | null }) {
  const [state, setState] = useState<State>(() => {
    drawnFor(initial);
    return initial ? { phase: "ready", context: initial } : { phase: "checking" };
  });
  const pathname = usePathname();

  // A link with `?company=` says which one to offer after signing in. The server still checks (ADR-012).
  useEffect(() => {
    const named = companyNamed();
    try {
      if (named) window.localStorage.setItem(WORKSPACE_STORAGE_KEY, named);
    } catch { /* storage is blocked: they type it */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the server render has no address to read
    if (initial && landed(initial).phase !== "ready") setState(landed(initial));
  }, [initial]);

  const check = useCallback(async () => {
    try {
      const context = await authApi.context();
      drawnFor(context);
      setState(landed(context));
    } catch (e) {
      const error =
        e instanceof ApiError ? e : new ApiError(0, "network", "Could not reach the server.");
      if (error.isUnauthenticated) setState({ phase: "signed-out" });
      else if (error.needsWorkspace) setState({ phase: "needs-workspace" });
      /**
       * 403 used to fall through to `failed`, whose only affordance is "Try
       * again" — which re-issues the identical request and gets the identical
       * 403. That is a dead end, not a retry: the workspace is held in the
       * httpOnly session cookie, so nothing the client can clear will change
       * the outcome, and only a fresh `POST /auth/workspace` overwrites it.
       * Selection is therefore the remedy, and it is the screen we already have.
       */
      else if (error.isForbidden) setState({ phase: "needs-workspace", stale: true });
      else setState({ phase: "failed", error });
    }
  }, []);

  /**
   * Checks on first load, and on each navigation while not signed in: `/demo` signs people in
   * from inside `children`, and nothing tells this component that it did.
   */
  const phase = useRef(state.phase);
  // Somebody who came by an invitation never typed the ID, and would be asked for it tomorrow.
  const joined = state.phase === "ready" ? state.context.workspace_id : null;
  useEffect(() => {
    try {
      if (joined) window.localStorage.setItem(WORKSPACE_STORAGE_KEY, joined);
    } catch { /* storage is blocked: they type it */ }
  }, [joined]);
  useEffect(() => {
    if (!joined) return;
    try {
      const wanted = sessionStorage.getItem(WANTED_KEY);
      sessionStorage.removeItem(WANTED_KEY);
      // Ours alone: only `signIn` above writes it, and always a path on this site.
      if (wanted?.startsWith("/") && !wanted.startsWith("//") && wanted !== window.location.pathname) window.location.replace(wanted);
    } catch { /* storage is blocked */ }
  }, [joined]);
  // eslint-disable-next-line react-hooks/refs -- pre-existing, left as-is: latest-phase ref read by the pathname effect.
  phase.current = state.phase;
  useEffect(() => {
    if (phase.current !== "ready") void check();
  }, [pathname, check]);

  /**
   * Ends the session and returns to the signed-out screen.
   *
   * The gate's own state is reset rather than the page reloaded: the shell unmounts,
   * so every surface inside it drops the data it fetched under the previous identity.
   * A reload would achieve the same thing more slowly and with a white flash.
   *
   * The remembered workspace id is deliberately kept. It is a device convenience, not
   * session state — it records which workspace this browser last used, never who may
   * enter it, and the server re-verifies membership on the next selection regardless.
   */
  const signOut = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // Swallowed on purpose, and `catch` rather than `finally` because `finally` sets
      // the state and then re-throws — which surfaces as an unhandled rejection in the
      // click handler while the screen behaves correctly. A test caught exactly that.
      //
      // Either way the browser returns to the signed-out screen: the cookie may or may
      // not have been cleared, the next request settles it, and leaving someone staring
      // at a shell they have asked to leave is the worse of the two outcomes.
    }
    setState({ phase: "signed-out", left: true });
  }, []);

  // Deliberately renders nothing but a line of text while checking. A full-screen
  // sign-in panel that flashes for 80ms and disappears is worse than a brief blank,
  // and a spinner would be looping motion for a wait that is normally imperceptible.
  if (state.phase === "checking") {
    return (
      <div className="grid min-h-dvh place-items-center bg-surface">
        <title>Meridian</title>
        <p className="text-sm text-muted-foreground" role="status">
          Checking your session…
        </p>
      </div>
    );
  }

  // One branch for "signed in" and "ungated", so that signing in on /demo keeps the page
  // mounted. Two different trees would remount it and drop the pack it just loaded.
  if (state.phase === "ready" || UNGATED_ROUTES.has(pathname)) {
    return (
      <RefreshSessionContext.Provider value={check}>
        <SessionContext.Provider
          value={state.phase === "ready" ? { context: state.context, signOut } : null}
        >
          {children}
        </SessionContext.Provider>
      </RefreshSessionContext.Provider>
    );
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-surface p-4">
      <Card className="rise-in w-full max-w-md p-6 sm:p-8">
        {state.phase === "signed-out" ? (
          <SignedOut onSelected={check} left={state.left} />
        ) : state.phase === "needs-workspace" ? (
          <ChooseWorkspace
            onSelected={check}
            onSignOut={signOut}
            stale={state.stale}
            // Not this page, which is the other company's.
            instead={state.instead}
          />
        ) : (
          <Failed error={state.error} onRetry={check} />
        )}
      </Card>
    </main>
  );
}

/**
 * The signed-out screen, which has to offer the way in that this deployment
 * actually has.
 *
 * On a deployment with an identity provider that is OIDC, and the Sign in button
 * below is correct. On the public demo there is no IdP — Keycloak is cut, and
 * `MERIDIAN_OIDC_ISSUER` is deliberately unset — so `/auth/login` answers
 *
 *     503 "Authentication is not configured on this server."
 *
 * and the only control on the page led straight to it. The way in was `/demo`, a
 * route a visitor had no reason to guess. `meridian/api/demo.py` says as much in
 * its own docstring: the selector REPLACES the identity assertion an IdP would
 * provide. So it belongs here, on the sign-in screen, not on a page behind it.
 *
 * Which one renders is decided by the server, not by a build flag: a deployment
 * with the selector disabled answers 404 to `/auth/demo/identities` — deliberately
 * indistinguishable from "no such route", so a real deployment never advertises an
 * impersonation endpoint — and this falls back to OIDC unchanged.
 */
function SignedOut({ onSelected, left }: { onSelected: () => void; /** They pressed Sign out a moment ago. */ left?: boolean }) {
  // Drawn in the browser only: the gate asks who is there first.
  const [trouble] = useState(() => new URLSearchParams(window.location.search).get("signin"));
  useEffect(() => {
    // Said once: after a reload, or a page saved as a favourite, it would not be true any more.
    if (trouble) window.history.replaceState(null, "", window.location.pathname);
  }, [trouble]);
  const [options, setOptions] = useState<DemoIdentityOption[] | null>(null);
  const [busy, setBusy] = useState<DemoIdentity | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    listDemoIdentities().then((o) => live && setOptions(o));
    return () => {
      live = false;
    };
  }, []);

  const choose = async (identity: DemoIdentity) => {
    setBusy(identity);
    setFailed(false);
    try {
      await selectDemoIdentity(identity);
      onSelected();
    } catch {
      setFailed(true);
      setBusy(null);
    }
  };

  return (
    <>
      <title>Sign in · Meridian</title>
      <Memo bubble="hidden" className="-mt-2 mb-4" />
      <h1 className="text-sm font-semibold text-foreground">Meridian</h1>
      <p className="mt-3 font-record text-2xl leading-snug text-balance text-foreground">
        What your board said, what it decided, and who owes what.
      </p>

      {options && options.length > 0 ? (
        <>
          <p className="mt-6 text-sm text-foreground">
            Try it as one of these people. Each of them sees a different part of the same record.
          </p>
          <div className="mt-4 flex flex-col gap-2">
            {options.map((o) => (
              <Button
                key={o.symbol}
                variant="secondary"
                className="w-full"
                disabled={busy !== null}
                onClick={() => void choose(o.symbol)}
              >
                {busy === o.symbol ? "Signing in…" : o.label}
              </Button>
            ))}
          </div>
          {failed && (
            <p role="alert" className="mt-3 text-sm text-danger-emphasis">
              That did not work. Try again, or reload the page.
            </p>
          )}
          <p className="mt-6 text-xs text-muted-foreground">
            This board and its people are made up.{" "}
            <a className="text-accent-emphasis underline underline-offset-2" href="/privacy">
              Privacy
            </a>
          </p>
        </>
      ) : (
        <>
          {/*
            A full navigation, not a fetch. The OIDC flow redirects to the identity
            provider and back, which an XHR cannot follow.
          */}
          {trouble && Object.hasOwn(SIGN_IN_TROUBLE, trouble) && <p role="alert" className="mt-6 text-sm text-foreground">{SIGN_IN_TROUBLE[trouble]}</p>}
          <Button className="mt-6 w-full" onClick={() => signIn(!left)}>
            Sign in
          </Button>
          {trouble === "unknown" && (
            <Button variant="secondary" className="mt-3 w-full" onClick={() => { window.location.href = OTHER_ACCOUNT_URL; }}>
              Use another account
            </Button>
          )}
          {left && (
            <p role="status" className="mt-4 text-sm text-muted-foreground">
              You are signed out of Meridian. Your login itself may still be open in this browser. On a shared computer,{" "}
              <a className="text-accent-emphasis underline underline-offset-2" href={OTHER_ACCOUNT_URL}>sign out of that too</a>.
            </p>
          )}
          <p className="mt-6 text-xs text-muted-foreground">
            <a className="text-accent-emphasis underline underline-offset-2" href="/privacy">
              Privacy
            </a>
          </p>
        </>
      )}
    </>
  );
}

/** Why the last sign-in did not work. The names are the server's (`_back` in `meridian/api/auth.py`). */
const SIGN_IN_TROUBLE: Record<string, string> = {
  unknown: "That login has no account in Meridian. Ask your company’s founder for an invitation link, or use another account.",
  failed: "That sign-in did not finish. Sign in again.",
  down: "The login service does not answer at the moment. Try again in a few minutes.",
};

/**
 * Workspace selection.
 *
 * **There is no list, and its absence is the design.** `membership` and `workspace` are
 * RLS-scoped, so no endpoint can answer "which workspaces does this person belong to"
 * — that question is a membership oracle, and CP5b refused to build one. Selection is
 * verification: you name a workspace and the server confirms or refuses.
 *
 * The last accepted id is remembered locally so that a returning demo is one click.
 * It is a convenience on this device, never an assertion of access — the server
 * re-verifies membership on selection and again on every subsequent request.
 */
function ChooseWorkspace({ onSelected, onSignOut, stale, instead }: { onSelected: () => void; onSignOut: () => void; stale?: boolean; /** The company they are signed in to, where they may stay. */ instead?: AuthContext }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [typed, setTyped] = useState(false);

  useEffect(() => {
    try {
      const remembered = companyNamed() ?? window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- pre-existing, left as-is: reads localStorage after hydration; the server render has none.
      if (remembered) setValue(remembered);
    } catch { /* storage is blocked: they type it */ }
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!(creating ? name : value).trim()) return;

    setBusy(true);
    setError(null);
    try {
      let workspaceId = value.trim();
      if (creating) {
        workspaceId = (await authApi.createWorkspace(name.trim())).workspace_id;
        // It exists now. If choosing it fails, "Continue" retries that and makes no second one.
        setValue(workspaceId);
        setCreating(false);
      }
      await authApi.selectWorkspace(workspaceId);
      // Not the one the link names, so not its page either.
      if (companyNamed() && companyNamed() !== workspaceId.toLowerCase()) return window.location.replace("/dashboard");
      onSelected();
    } catch (e) {
      // The server's own message is shown rather than a friendlier invention. It
      // deliberately does not distinguish "no such workspace" from "you are not a
      // member" — telling them apart is the oracle this endpoint refuses to be.
      setError(e instanceof ApiError ? serverMessage(e) : "Could not reach the server.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <title>{`${creating ? "Create" : "Choose"} a workspace · Meridian`}</title>
      <h1 className="text-2xl font-semibold tracking-[-0.02em] text-foreground">{creating ? "Create a workspace" : "Choose a workspace"}</h1>
      {/*
        The `stale` copy says the selection is no longer available and stops
        there. It does not say whether the membership was revoked, was never
        held, or the workspace does not exist — the server refuses to
        distinguish those (a membership oracle), and a client that guessed would
        leak exactly what the API withholds.
      */}
      <p className="mt-2 text-sm wrap-anywhere text-muted-foreground">
        {creating
          ? "A workspace holds one company’s board. You will be its founder."
          : instead && !typed ? `You are in ${instead.company?.name ?? "one company"}, and this link is about another one. If you belong to it, press Continue to open it there.`
          : stale
          ? "The workspace you were using is no longer available to you. Choose one to continue."
          : value && !typed ? "You are signed in. Press Continue to open your company."
          : "You are signed in. Enter the ID of your company’s workspace, or open the sign-in address for it. Both are under Settings on a device where you are signed in, and your founder can send them to you."}
      </p>

      <label htmlFor="workspace-id" className="mt-6 block text-sm font-medium text-foreground">
        {creating ? "Company name" : "Workspace ID"}
      </label>
      <Input
        id="workspace-id"
        className="mt-2"
        value={creating ? name : value}
        onChange={(e) => { setTyped(true); (creating ? setName : setValue)(e.target.value); }}
        autoComplete="off"
        spellCheck={false}
        autoFocus
        aria-describedby={error ? "workspace-error" : undefined}
        aria-invalid={error ? true : undefined}
      />

      {error && (
        <p id="workspace-error" role="alert" className="mt-2 text-sm text-danger-emphasis">
          {error}
        </p>
      )}

      <Button type="submit" className="mt-4 w-full" loading={busy} disabled={!(creating ? name : value).trim()}>
        {creating ? "Create" : "Continue"}
      </Button>
      {instead && <Button type="button" variant="secondary" className="mt-2 w-full" disabled={busy} onClick={() => window.location.replace("/dashboard")}>Stay where I am</Button>}
      <Button
        type="button"
        variant="ghost"
        className="mt-2 w-full"
        disabled={busy}
        onClick={() => {
          setCreating(!creating);
          setError(null);
        }}
      >
        {creating ? "Use an existing workspace" : "Create a new workspace"}
      </Button>
      {!creating && (
        <p className="mt-4 text-xs text-muted-foreground">To join one for the first time, ask its founder for an invitation link.</p>
      )}
      <Button type="button" variant="ghost" className="mt-2 w-full" disabled={busy} onClick={onSignOut}>Sign out</Button>
    </form>
  );
}

function Failed({ error, onRetry }: { error: ApiError; onRetry: () => void }) {
  return (
    <>
      <title>Unavailable · Meridian</title>
      <h1 className="text-2xl font-semibold tracking-[-0.02em] text-foreground">Meridian is unavailable</h1>
      <p className="mt-2 text-sm text-muted-foreground">{serverMessage(error)}</p>
      <Button variant="secondary" className="mt-6 w-full" onClick={onRetry}>
        Try again
      </Button>
    </>
  );
}
