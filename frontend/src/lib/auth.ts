import type { Company } from "@/lib/profile";
import { ApiError, forgetReads, toApiError } from "@/lib/http";

/**
 * The session endpoints.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS DOES NOT USE `lib/http.ts`
 * ---------------------------------------------------------------------------
 * Every other client goes through `apiGet`/`apiPost`, whose base is `/api`. The auth
 * routes are mounted at `/auth`, which Next proxies as a separate prefix — so they are
 * a sibling of the API base, not a path beneath it. `toApiError` is shared rather than
 * reimplemented, because two parsers for one error envelope is how the two drift.
 */

/**
 * The caller's live authorization context.
 *
 * Mirrors `GET /auth/context` field for field. Every value is re-derived from the
 * database on the request — the session holds only a principal id and a workspace
 * choice — so this is the authorization state *now*, not as of sign-in.
 */
export type AuthContext = {
  principal_id: string;
  name: string;
  role: string;
  clearance: number;
  workspace_id: string;
  /** Whether the server accepts this caller's edits. Absent from servers older than this field. */
  can_edit?: boolean;
  /** Whether this person may change their own details: everybody, except in the public demo. */
  can_edit_self?: boolean;
  job_title?: string | null;
  time_zone?: string | null;
  company?: Company;
};

/**
 * Exported for `lib/demo.ts`, which talks to `/auth/demo/*` and therefore needs this
 * prefix rather than `/api`. Sharing it beats a second copy of the credentials and
 * error-envelope handling — the duplication `lib/api.ts`'s header was written about.
 */
export const authFetch = <T>(path: string, init?: RequestInit) => sessionFetch<T>(`/auth${path}`, init);

async function sessionFetch<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      credentials: "same-origin",
      ...init,
      // Merged, not replaced by `init.headers`: `X-Requested-With` is the API's CSRF
      // check on cookie-carrying writes such as logout (#249).
      headers: {
        Accept: "application/json",
        "X-Requested-With": "fetch",
        ...(init?.headers as Record<string, string> | undefined),
      },
    }).finally(forgetReads);
  } catch {
    // A network failure rejects with a TypeError, not an ApiError. Code 0 marks
    // "never reached the server", which is a different thing from any status the
    // server returned.
    throw new ApiError(0, "network", "Could not reach the server.");
  }

  if (!response.ok) throw await toApiError(response);
  return (await response.json()) as T;
}

export const authApi = {
  /**
   * Who the caller is and where they are acting.
   *
   * Throws rather than returning null on failure, because the three failure modes need
   * different screens: 401 means sign in, 409 `workspace_not_selected` means choose a
   * workspace, anything else is a real error. Collapsing them to null would make the
   * gate guess.
   */
  context: () => authFetch<AuthContext>("/context"),

  /** Starts a workspace with the caller as its founder. It still has to be selected. */
  createWorkspace: (name: string) =>
    sessionFetch<{ workspace_id: string }>("/workspaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }),

  /**
   * Chooses the workspace this session acts in (ADR-012).
   *
   * **This verifies, it does not enumerate.** `membership` and `workspace` are both
   * RLS-scoped to `app.workspace_id`, so the runtime role cannot list the workspaces a
   * principal belongs to — it can only be asked about one at a time. That is why the
   * caller supplies an id instead of picking from a menu: a menu would require an
   * endpoint that answers "which workspaces is this person in", which is the
   * membership oracle the design deliberately refuses.
   */
  selectWorkspace: (workspaceId: string) =>
    authFetch<unknown>("/workspace", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ workspace_id: workspaceId }),
    }),

  /**
   * Ends the Meridian session.
   *
   * **This is a local logout only.** `POST /auth/logout` clears this application's
   * session and deliberately does not perform provider-side single logout — ending the
   * Keycloak SSO session would sign the user out of every application sharing that
   * realm, and auth.py records that as a product decision it declined to make.
   *
   * The consequence, worth stating because it surprises: signing out and signing back
   * in returns the *same* principal, because Keycloak still holds an authenticated
   * session and answers the next authorization request without prompting. Switching
   * demo principals needs a private window or the realm's own logout URL. See
   * `docs/demo-setup.md`.
   */
  logout: () => authFetch<{ status: string }>("/logout", { method: "POST" }),
};

/** Where the browser goes to start the OIDC flow. Not a fetch — a full navigation. */
export const LOGIN_URL = "/auth/login";
/** The sign-in of somebody who said yes to an invitation. */
export const JOIN_LOGIN_URL = "/auth/login?join=true";
/** Signs out at the login provider, to come back as somebody else. */
export const OTHER_ACCOUNT_URL = "/auth/other-account";
