import type { Sensitivity } from "@/lib/documents";

/** Who a document's level lets read it. Mirrors `ROLE_TO_CLEARANCE` in `callosum/identity.py`. */
export const WHO_SEES: Record<Sensitivity, string> = {
  0: "Everyone here can read it",
  1: "Everyone but observers can read it",
  2: "Advisors, directors, executives, admins and founders can read it",
  3: "Directors, executives, admins and founders can read it",
  4: "Only founders and admins can read it",
};
