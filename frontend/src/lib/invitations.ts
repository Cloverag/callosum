import { authFetch } from "@/lib/auth";
import { apiGet, apiPost } from "@/lib/http";

/** Joining by invitation. Meridian sends nothing: whoever invites sends the link (`meridian/invitations.py`). */

export type Invitation = {
  id: string;
  name: string;
  email: string;
  role: string;
  expires_at: string;
  /** Why the link does not work: it is too old, or whoever sent it may no longer invite. */
  problem: "expired" | "sender" | null;
};

/** What a link says before anybody signs in. */
export type Offer = { company: string; invited_by: string | null; name: string; email_hint: string; role: string; expires_at: string };

/** Founders and admins only; the server refuses everybody else. */
export const invitationsApi = {
  list: () => apiGet<Invitation[]>("/invitations"),
  /** The secret comes back this once. Inviting the same address again ends the earlier link. */
  create: ({ name, email, role }: { name: string; email: string; role: string }) =>
    apiPost<{ invitation: Invitation; secret: string }>("/invitations", { name, email, role }),
  withdraw: (id: string) => apiPost(`/invitations/${encodeURIComponent(id)}/withdraw`),
};

/** After the `#`, which a browser never sends, so no server writes it in a log. */
export const inviteLink = (secret: string) => `${window.location.origin}/join#${secret}`;

const open = (path: string, secret: string) =>
  authFetch<Offer>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ secret }),
  });

export const lookAtInvitation = (secret: string) => open("/invitation", secret);
/** They join when they have signed in, which comes next. */
export const acceptInvitation = (secret: string) => open("/invitation/accept", secret);
