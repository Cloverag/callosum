"use client";

import { useSession } from "@/components/session-gate";
import type { BoardMember } from "@/lib/board-members";

/** The seat a director votes and answers for. Undefined until somebody connects their login to one. */
export function useMySeat(members: BoardMember[] | null): BoardMember | undefined {
  const me = useSession()?.context;
  return me?.role === "director" ? members?.find((m) => m.active && m.principal_id === me.principal_id) : undefined;
}

/** Why a director finds no button to vote, take a position or report. Without it they only see that there is none. */
export function SeatNotice({ members }: { members: BoardMember[] | null }) {
  const director = useSession()?.context.role === "director";
  const seat = useMySeat(members);
  if (!director || members === null || seat) return null;
  return (
    <p role="note" className="mt-4 rounded-(--radius-card) bg-warning-subtle px-4 py-3 text-sm text-warning-emphasis">
      Your login is not connected to a seat on the board, so you can read but not vote, take a position or report on your work.
      Ask your founder to open People, edit your name and choose your login there.
    </p>
  );
}
