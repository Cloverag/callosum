"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { Sparkles, PanelRightClose, ArrowUp, BadgeCheck, Lock, FileText, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { asApiError } from "@/components/ui/load-failed";
import { serverMessage } from "@/lib/error-text";
import { assistantApi, citationsOf, sourcesOf, type AssistantAnswer } from "@/lib/assistant";
import { decisionsApi, stanceCount, type Decision } from "@/lib/decisions";
import { documentsApi, type Document } from "@/lib/documents";
import { useSession } from "@/components/session-gate";
import { transition } from "@/lib/motion";

type AssistantTurn = {
  id: string;
  question: string;
  answer: AssistantAnswer | null; // both null while waiting
  error: string | null;
};

// Questions any board's record can be asked, naming nothing that may not be in it.
const SHORTCUTS: { label: string; q: string }[] = [
  { label: "Decisions", q: "What has the board decided, and who approved it?" },
  { label: "Disagreements", q: "Who opposed a decision, and what was their reason?" },
  { label: "Reversals", q: "Which earlier decisions were later reversed, and why?" },
  { label: "Action items", q: "Which action items are recorded, and who owns them?" },
];

/**
 * The opener.
 *
 * This used to read: *"Morning, Alex. The Q3 board meeting is in 13 days. I've drafted
 * 60% of the pack — I still need Q2 churn and the updated hiring plan before it's
 * ready."* Every clause of it was false. "Alex" was nobody's session — the signed-in
 * principal is whoever signed in. "13 days" contradicted the dashboard one panel away,
 * which computes the real figure from the meeting record. "60% of the pack" was a
 * measurement of nothing; no part of this product drafts a pack or could report progress
 * on one.
 *
 * It greets by the session's real name and claims nothing else. A proactive opener is
 * worth having, but not at the cost of the one sentence printed beneath the composer:
 * *"Written by AI from the sources listed."*
 */
function greeting(name: string | undefined): string {
  const first = name?.trim().split(/\s+/)[0];
  return first
    ? `${first}, ask about anything in your board's record. Each answer lists the sources it was written from.`
    : "Ask about anything in your board's record. Each answer lists the sources it was written from.";
}

const STORAGE_KEY = "meridian.rail.collapsed";

/**
 * Keyed by who is asking and where, so a change of either starts an empty rail. An answer
 * still on its way for the previous reader then has nowhere to land.
 */
export function AssistantRail(drawer: Drawer) {
  const context = useSession()?.context;
  return <Rail key={`${context?.principal_id}:${context?.workspace_id}`} {...drawer} />;
}

/** Below `xl` there is no room for the column, so the header opens the same panel over the page. */
type Drawer = { open?: boolean; onOpenChange?: (open: boolean) => void };

function Rail({ open = false, onOpenChange }: Drawer) {
  const [collapsed, setCollapsed] = useState(false);
  const [turns, setTurns] = useState<AssistantTurn[]>([]);
  const [decisions, setDecisions] = useState<Decision[] | null>(null);
  const [documents, setDocuments] = useState<Document[] | null>(null);
  const [input, setInput] = useState("");
  // One question at a time. Each answer is stored on its own turn, never on "the latest".
  const busy = turns.some((t) => t.answer === null && t.error === null);

  // Persist collapse across navigations/sessions.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- pre-existing, left as-is: reads localStorage after hydration; the server render has none.
    setCollapsed(localStorage.getItem(STORAGE_KEY) === "1");
  }, []);
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, collapsed ? "1" : "0");
  }, [collapsed]);

  // ⌘/Ctrl+J toggles the rail from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // `e.key` is typed as `string` but is genuinely absent on some keydown events —
      // browser autofill and IME composition both dispatch them — so the unguarded
      // `.toLowerCase()` threw a runtime TypeError from a global listener, on any page.
      // The type says this cannot happen; the browser disagrees.
      if (e.key?.toLowerCase() === "j" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        if (window.matchMedia?.("(max-width: 1279px)").matches) onOpenChange?.(!open);
        else setCollapsed((c) => !c);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  useEffect(() => {
    // Approved only: the rail surfaces settled positions, not live motions. The
    // filter runs server-side in the real API, so it is passed as an argument
    // here rather than applied after the fetch.
    // A failure here leaves the rail's recent-decisions list empty rather than throwing; the rail is
    // an aside, and an error banner inside it would shout louder than the page.
    decisionsApi
      .list({ status: "approved" })
      .then((d) => setDecisions(d.slice(0, 3)))
      .catch(() => setDecisions([]));
  }, []);

  useEffect(() => {
    // Same reasoning as the decisions list above: the rail is an aside, so a failure
    // here shows nothing rather than an error banner that would shout louder than the
    // page it sits beside. `null` keeps the section hidden until the answer is known,
    // so an empty list is never rendered as though it were a measured "no documents".
    documentsApi
      .list()
      .then((d) => setDocuments(d.slice(0, 3)))
      .catch(() => setDocuments([]));
  }, []);

  async function ask(q: string) {
    const question = q.trim();
    if (!question || busy) return;
    const id = crypto.randomUUID();
    const settle = (result: Partial<AssistantTurn>) =>
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, ...result } : x)));
    setTurns((t) => [...t, { id, question, answer: null, error: null }]);
    setInput("");
    try {
      settle({ answer: await assistantApi.ask(question) });
    } catch (e) {
      const error = asApiError(e);
      settle({
        error:
          error.status === 429
            ? "Too many questions in a short time. Wait a minute, then ask again."
            : error.code === "http_error" && error.status >= 500
              ? "No answer arrived. The model may be slow or unavailable. Try again." // the proxy gave up, and said nothing useful
              : serverMessage(error),
      });
    }
  }

  const panel = { turns, decisions, documents, input, setInput, busy, ask };

  return (
    <>
      {collapsed ? (
      // A slim rail with a single affordance to reopen.
      <div className="surface-glass-chrome hidden shrink-0 border-l border-border xl:flex xl:w-14 xl:flex-col xl:items-center xl:py-4">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-label="Open Meridian AI (Ctrl+J)"
          className="grid size-9 place-items-center rounded-[10px] bg-accent text-accent-foreground shadow-card transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface-elevated"
        >
          <Sparkles className="size-4" aria-hidden />
        </button>
      </div>
      ) : (
      <aside
        aria-label="Meridian AI"
        className="surface-glass-chrome hidden shrink-0 flex-col border-l border-border xl:flex xl:w-[368px]"
      >
        <Panel
          {...panel}
          close={
            <button type="button" onClick={() => setCollapsed(true)} aria-label="Collapse Meridian AI (Ctrl+J)" className={closeButton}>
              <PanelRightClose className="size-4" aria-hidden />
            </button>
          }
        />
      </aside>
      )}

      <DialogPrimitive.Root open={open} onOpenChange={(next) => onOpenChange?.(next)}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Backdrop
            className={cn(
              "fixed inset-0 z-50 bg-black/40 backdrop-blur-sm xl:hidden",
              "transition-opacity duration-(--duration-state) ease-(--ease-out-quart)",
              "data-starting-style:opacity-0 data-ending-style:opacity-0",
            )}
          />
          <DialogPrimitive.Popup
            aria-modal="true"
            className={cn(
              "fixed inset-y-0 right-0 z-50 flex w-[368px] max-w-full flex-col border-l border-border bg-surface-elevated outline-none xl:hidden",
              "transition-transform duration-(--duration-state) ease-(--ease-out-quart)",
              "data-starting-style:translate-x-full data-ending-style:translate-x-full",
            )}
          >
            <DialogPrimitive.Title className="sr-only">Meridian AI</DialogPrimitive.Title>
            <Panel
              {...panel}
              close={
                <DialogPrimitive.Close aria-label="Close Meridian AI" className={closeButton}>
                  <X className="size-4" aria-hidden />
                </DialogPrimitive.Close>
              }
            />
          </DialogPrimitive.Popup>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}

const closeButton =
  "grid size-8 place-items-center rounded-[10px] text-muted-foreground transition-colors hover:bg-surface-sunken hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

/** The conversation and its composer. The column and the drawer show the same one. */
function Panel({ turns, decisions, documents, input, setInput, busy, ask, close }: {
  turns: AssistantTurn[];
  decisions: Decision[] | null;
  documents: Document[] | null;
  input: string;
  setInput: (value: string) => void;
  busy: boolean;
  ask: (question: string) => void;
  close: React.ReactNode;
}) {
  const session = useSession();
  const scrollRef = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: reduce ? "auto" : "smooth" });
  }, [turns, reduce]);

  return (
    <>
      {/* Header */}
      <div className="flex h-16 items-center justify-between gap-2 border-b border-border px-4">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-[10px] bg-accent text-accent-foreground shadow-card">
            <Sparkles className="size-4" aria-hidden />
          </span>
          <div className="leading-tight">
            <div className="text-sm font-semibold text-foreground">Meridian AI</div>
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              Answers from your board&rsquo;s record
            </div>
          </div>
        </div>
        {close}
      </div>

      {/* Body */}
      <div ref={scrollRef} aria-live={turns.length > 0 ? "polite" : "off"} className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
        {turns.length === 0 ? (
          <>
            {/* Proactive greeting */}
            <div className="rounded-[14px] rounded-tl-md bg-surface-sunken px-3.5 py-3 text-sm leading-relaxed text-foreground">
              {greeting(session?.context.name)}
            </div>

            <RailSection label="Quick shortcuts">
              <div className="flex flex-wrap gap-1.5">
                {SHORTCUTS.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    onClick={() => ask(s.q)}
                    className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-raised px-2.5 py-1 text-[13px] text-muted-foreground shadow-card transition-colors hover:border-accent-border hover:text-accent-emphasis focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                  >
                    <span className="size-1.5 rounded-full bg-accent" aria-hidden />
                    {s.label}
                  </button>
                ))}
              </div>
            </RailSection>

            <RailSection label="Recent decisions">
              <ul className="space-y-1.5">
                {(decisions ?? []).map((d) => (
                  <li
                    key={d.id}
                    className="rounded-[12px] border border-border bg-surface-raised px-3 py-2 shadow-card"
                  >
                    <p className="text-[13px] font-medium leading-snug text-foreground">{d.title}</p>
                    {/* The old mock carried a `meeting` display string. The real
                        contract has `meeting_id`, a reference — resolving it would
                        mean fetching meetings into the rail, and printing the raw
                        id would be worse than useless. Stance count says something
                        true and needs no join. */}
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {stanceCount(d)}
                    </p>
                  </li>
                ))}
              </ul>
            </RailSection>

            {/*
              Real documents, from `GET /api/documents`.

              This list was three hard-coded filenames — "Q2 Financial Model.pdf",
              "Board Meeting 13 — Minutes.pdf", "Pricing Model Comparison.xlsx". Two of
              the three exist nowhere in the corpus, under a panel whose own footer
              reads "Every answer cites its source". The July rewrite derived the
              assistant's *answers* from the graph and left these static panels behind.

              They are list items rather than buttons now: the buttons had no handler
              and a chevron that implied a document viewer this product does not have.

              Because the API filters by the caller's clearance, this list also shrinks
              for a lower-cleared principal — without announcing that it did, which is
              the same contract `/packs` keeps.
            */}
            {documents !== null && documents.length > 0 && (
              <RailSection label="Supporting documents">
                <ul className="space-y-0.5">
                  {documents.map((doc) => (
                    <li key={doc.id} className="flex items-center gap-2 px-2 py-1.5">
                      <FileText className="size-3.5 shrink-0 text-subtle-foreground" aria-hidden />
                      <span className="flex-1 truncate text-[13px] text-muted-foreground">{doc.title}</span>
                    </li>
                  ))}
                </ul>
              </RailSection>
            )}
          </>
        ) : (
          <AnimatePresence initial={false}>
            {turns.map((t) => (
              <Turn key={t.id} turn={t} reduce={!!reduce} />
            ))}
          </AnimatePresence>
        )}
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
        className="border-t border-border p-3"
      >
        <div className="flex items-center gap-2 rounded-[12px] border border-border bg-surface-raised px-3 py-1.5 shadow-card transition-colors focus-within:border-accent">
          <input
            value={input}
            maxLength={4000}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask Meridian anything…"
            aria-label="Ask Meridian anything"
            className="h-8 flex-1 rounded-[8px] bg-transparent px-1 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          />
          <button
            type="submit"
            disabled={!input.trim() || busy}
            aria-label="Send"
            className="grid size-7 shrink-0 place-items-center rounded-[9px] bg-accent text-accent-foreground transition-colors hover:bg-accent-hover disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            <ArrowUp className="size-4" aria-hidden />
          </button>
        </div>
        <p className="mt-1.5 px-1 text-[11px] text-subtle-foreground">
          Written by AI from the sources listed. Withheld sources are shown as a count.
        </p>
      </form>
    </>
  );
}

function RailSection({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-subtle-foreground">{label}</h2>
      {children}
    </section>
  );
}

/** Facts shown before the rest are folded into a count; the rail is 368px wide. */
const MAX_CITATIONS = 4;

function Turn({ turn, reduce }: { turn: AssistantTurn; reduce: boolean }) {
  return (
    <motion.div
      className="space-y-3"
      initial={reduce ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={transition("state", reduce)}
    >
      <div className="flex justify-end">
        <p className="max-w-[85%] rounded-[14px] rounded-br-md bg-accent px-3.5 py-2 text-sm text-accent-foreground">
          {turn.question}
        </p>
      </div>

      {turn.error !== null ? (
        <p role="alert" className="text-sm text-danger-emphasis">
          {turn.error}
        </p>
      ) : turn.answer === null ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <span className="size-1.5 rounded-full bg-accent" aria-hidden />
          Searching your board&rsquo;s record. This can take a minute.
        </p>
      ) : (
        <Answer answer={turn.answer} />
      )}
    </motion.div>
  );
}

function Answer({ answer }: { answer: AssistantAnswer }) {
  const citations = citationsOf(answer);
  const sources = sourcesOf(answer);
  const more = citations.length - MAX_CITATIONS;

  return (
    <div className="space-y-2.5">
      {/* A text node on purpose: the reply is model output and may quote anything. */}
      <p
        className={cn(
          "whitespace-pre-wrap break-words text-sm leading-relaxed",
          answer.abstained ? "text-muted-foreground" : "text-foreground"
        )}
      >
        {answer.text}
      </p>

      {citations.slice(0, MAX_CITATIONS).map((c) => (
        <figure key={`${c.statement}${c.quote}`} className="rounded-[12px] bg-surface-sunken px-3 py-2.5">
          <blockquote className="break-words text-xs leading-relaxed text-muted-foreground">
            <span aria-hidden className="text-subtle-foreground">“</span>
            {c.quote}
            <span aria-hidden className="text-subtle-foreground">”</span>
          </blockquote>
          <figcaption className="mt-1.5 flex items-center gap-2 text-[11px]">
            <span className="min-w-0 break-words text-muted-foreground">{c.statement}</span>
            <span className="inline-flex shrink-0 items-center gap-1 font-medium text-success-emphasis">
              <BadgeCheck className="size-3" aria-hidden />
              Verified
            </span>
          </figcaption>
        </figure>
      ))}
      {more > 0 && (
        <p className="text-xs text-muted-foreground">
          {more} more approved fact{more === 1 ? "" : "s"} used.
        </p>
      )}

      {sources.length > 0 && (
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-subtle-foreground">Sources</div>
          <ul className="mt-1.5 space-y-1">
            {sources.map(({ title, replaced, numbers }) => (
              <li key={numbers[0]} className="break-words text-xs text-muted-foreground">
                {numbers.map((n) => `[${n}]`).join("")} {title}
                {replaced && <span className="font-medium text-warning-emphasis"> (replaced by a newer version)</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {answer.withheld > 0 && (
        <p className="inline-flex items-center gap-1.5 rounded-[10px] bg-warning-subtle px-2.5 py-1.5 text-[11px] text-warning-emphasis">
          <Lock className="size-3" aria-hidden />
          {answer.withheld} source{answer.withheld === 1 ? "" : "s"} withheld. This answer may be incomplete.
        </p>
      )}
    </div>
  );
}
