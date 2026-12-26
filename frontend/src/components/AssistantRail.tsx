"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { ArrowUp, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { asApiError } from "@/components/ui/load-failed";
import { Passage } from "@/components/ui/passage";
import { serverMessage } from "@/lib/error-text";
import { assistantApi, citationsOf, sourcesOf, type AssistantAnswer } from "@/lib/assistant";
import { useSession } from "@/components/session-gate";

type AssistantTurn = {
  id: string;
  question: string;
  answer: AssistantAnswer | null; // both null while waiting
  error: string | null;
};

// Questions any board's record can be asked, naming nothing that may not be in it.
const STARTERS = [
  "What has the board decided, and who approved it?",
  "Who opposed a decision, and what was their reason?",
  "Which earlier decisions were later reversed, and why?",
  "Which action items are recorded, and who owns them?",
];

const WIDE = "(min-width: 1280px)";
const watchWidth = (changed: () => void) => {
  const query = window.matchMedia?.(WIDE);
  query?.addEventListener("change", changed);
  return () => query?.removeEventListener("change", changed);
};

type Props = { open?: boolean; onOpenChange?: (open: boolean) => void };

/**
 * Keyed by who is asking and where, so a change of either starts an empty panel. An answer
 * still on its way for the previous reader then has nowhere to land.
 */
export function AssistantRail(props: Props) {
  const context = useSession()?.context;
  return <Rail key={`${context?.principal_id}:${context?.workspace_id}`} {...props} />;
}

/** Closed until asked for. A column where there is room for one, and a drawer over the page elsewhere. */
function Rail({ open = false, onOpenChange }: Props) {
  const wide = useSyncExternalStore(watchWidth, () => window.matchMedia?.(WIDE).matches ?? false, () => false);
  const [turns, setTurns] = useState<AssistantTurn[]>([]);
  const [input, setInput] = useState("");
  // One question at a time. Each answer is stored on its own turn, never on "the latest".
  const busy = turns.some((t) => t.answer === null && t.error === null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // `key` is absent on the events autofill and IME composition send, whatever its type says.
      if (e.key?.toLowerCase() === "j" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        onOpenChange?.(!open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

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

  const panel = <Panel turns={turns} input={input} setInput={setInput} busy={busy} ask={ask} close={() => onOpenChange?.(false)} />;

  if (wide) return open && <Column>{panel}</Column>;

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => onOpenChange?.(next)}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop
          className={cn(
            "fixed inset-0 z-50 bg-black/40",
            "transition-opacity duration-(--duration-state) ease-(--ease-out-quart)",
            "data-starting-style:opacity-0 data-ending-style:opacity-0",
          )}
        />
        <DialogPrimitive.Popup
          aria-modal="true"
          className={cn(
            "fixed inset-y-0 right-0 z-50 flex w-[400px] max-w-full flex-col bg-surface-elevated shadow-overlay outline-none",
            "transition-transform duration-(--duration-state) ease-(--ease-out-quart)",
            "data-starting-style:translate-x-full data-ending-style:translate-x-full",
          )}
        >
          <DialogPrimitive.Title className="sr-only">Ask the record</DialogPrimitive.Title>
          {panel}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Takes the keyboard when it opens and gives it back when it closes, as the drawer does by itself. */
function Column({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    ref.current?.querySelector("input")?.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);
  return (
    <aside ref={ref} aria-label="Ask the record" className="flex w-[380px] shrink-0 flex-col border-l border-border bg-surface-elevated">
      {children}
    </aside>
  );
}

function Panel({ turns, input, setInput, busy, ask, close }: {
  turns: AssistantTurn[];
  input: string;
  setInput: (value: string) => void;
  busy: boolean;
  ask: (question: string) => void;
  close: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [turns]);

  return (
    <>
      <div className="flex h-16 shrink-0 items-center justify-between gap-2 px-5">
        <p className="text-base font-semibold text-foreground">Ask the record</p>
        <button
          type="button"
          onClick={close}
          aria-label="Close"
          title="Close (Ctrl+J)"
          className="-mr-2 grid size-9 place-items-center rounded-(--radius-control) text-muted-foreground transition-colors duration-(--duration-hover) hover:bg-surface-sunken hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>

      <div ref={scrollRef} aria-live={turns.length > 0 ? "polite" : "off"} className="flex-1 space-y-8 overflow-y-auto px-5 pt-1 pb-5">
        {turns.length === 0 ? (
          <>
            <p className="text-sm text-muted-foreground">
              An answer is written only from documents and approved facts you may read, and lists them.
            </p>
            <ul className="divide-y divide-border border-y border-border">
              {STARTERS.map((q) => (
                <li key={q}>
                  <button
                    type="button"
                    onClick={() => ask(q)}
                    className="w-full py-3 text-left text-sm font-medium text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                  >
                    {q}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          turns.map((t) => <Turn key={t.id} turn={t} />)
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
        className="border-t border-border p-4"
      >
        <div className="flex items-center gap-2">
          <input
            value={input}
            maxLength={4000}
            onChange={(e) => setInput(e.target.value)}
            placeholder="What did we agree about…"
            aria-label="Ask Meridian anything"
            className="h-10 min-w-0 flex-1 rounded-(--radius-control) border border-border-strong bg-surface-raised px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          />
          <button
            type="submit"
            disabled={!input.trim() || busy}
            aria-label="Send"
            className="grid size-10 shrink-0 place-items-center rounded-(--radius-control) bg-accent text-accent-foreground transition-colors duration-(--duration-hover) hover:bg-accent-hover disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface-elevated"
          >
            <ArrowUp className="size-4" aria-hidden />
          </button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Written by AI. Check the marked words before you rely on it.</p>
      </form>
    </>
  );
}

/** Facts shown before the rest are folded into a count; the panel is narrow. */
const MAX_CITATIONS = 4;

function Turn({ turn }: { turn: AssistantTurn }) {
  return (
    <div className="rise-in space-y-3">
      <p className="text-base font-semibold break-words text-foreground">{turn.question}</p>
      {turn.error !== null ? (
        <p role="alert" className="text-sm text-danger-emphasis">
          {turn.error}
        </p>
      ) : turn.answer === null ? (
        <p className="text-sm text-muted-foreground">Searching your board’s record. This can take a minute.</p>
      ) : (
        <Answer answer={turn.answer} />
      )}
    </div>
  );
}

function Answer({ answer }: { answer: AssistantAnswer }) {
  const citations = citationsOf(answer);
  const sources = sourcesOf(answer);
  const more = citations.length - MAX_CITATIONS;

  return (
    <div className="space-y-4">
      {/* A text node on purpose: the reply is model output and may quote anything. */}
      <p className={cn("text-sm leading-relaxed break-words whitespace-pre-wrap", answer.abstained ? "text-muted-foreground" : "text-foreground")}>
        {answer.text}
      </p>

      {answer.withheld > 0 && (
        <p className="text-sm text-warning-emphasis">
          {answer.withheld} source{answer.withheld === 1 ? "" : "s"} withheld. This answer may be incomplete.
        </p>
      )}

      {citations.slice(0, MAX_CITATIONS).map((c) => (
        <Passage key={`${c.statement}${c.quote}`} verified={!c.statement.includes("—ALIAS_OF→")} quote={c.quote} source={<span className="break-words">{c.statement}</span>} />
      ))}
      {more > 0 && (
        <p className="text-xs text-muted-foreground">
          {more} more approved fact{more === 1 ? "" : "s"} used.
        </p>
      )}

      {sources.length > 0 && (
        <div>
          <p className="text-xs font-medium text-foreground">Sources</p>
          <ul className="mt-1.5 space-y-1">
            {sources.map(({ title, replaced, numbers }) => (
              <li key={numbers[0]} className="text-xs break-words text-muted-foreground">
                {numbers.map((n) => `[${n}]`).join("")} {title}
                {replaced && <span className="font-medium text-warning-emphasis"> (replaced by a newer version)</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
