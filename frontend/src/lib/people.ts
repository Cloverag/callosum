import { apiGet, apiPost } from "@/lib/http";

/** Who may sign in to this workspace. Not the board: see `board-members.ts`. */

/** The roles, most trusted first. Mirrors `ROLE_TO_CLEARANCE` in `callosum/identity.py`. */
export const ACCESS_ROLES = [
  { id: "founder", label: "Founder: sees and changes everything" },
  { id: "admin", label: "Admin: sees and changes everything" },
  { id: "exec", label: "Executive: changes records, sees up to confidential" },
  { id: "director", label: "Director: reads up to confidential, votes for their own seat" },
  { id: "advisor", label: "Advisor: reads up to internal" },
  { id: "investor", label: "Investor: reads everything not marked higher than Investor, with who voted for what" },
  { id: "observer", label: "Observer: reads public documents only, with decisions, votes, notes on work and minutes that are not marked higher" },
];

export type Person = { principal_id: string; name: string; role: string; job_title?: string | null; time_zone?: string | null };

/** Access somebody asked for on another's behalf. Nothing is granted until it is approved. */
export type AccessRequest = { id: string; principal_id: string; role: string; requested_by: string };

/** Founders and admins only; the server refuses everybody else. */
export const peopleApi = {
  list: () => apiGet<Person[]>("/membership"),
  requests: () => apiGet<AccessRequest[]>("/membership/requests"),
  /** Gives access, or changes the role of somebody who has it. */
  grant: (principal_id: string, role: string) => apiPost("/membership", { principal_id, role }),
  remove: (principalId: string) => apiPost(`/membership/${encodeURIComponent(principalId)}/revoke`),
  decide: (requestId: string, action: "approve" | "reject") =>
    apiPost(`/membership/requests/${encodeURIComponent(requestId)}/${action}`),
};
