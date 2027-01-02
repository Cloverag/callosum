"use client";

import { AnswerText, plainText } from "@/components/assistant/answer-text";
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as Pressed, type ReactNode, type RefObject } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { Menu } from "@base-ui/react/menu";
import { ArrowUp, CalendarPlus, Check, Copy, FileText, Gavel, ListChecks, ListTodo, NotebookPen, PanelRightClose, Plus, Square, SquarePen } from "lucide-react";
import { useBack } from "@/lib/use-back";
import { cn } from "@/lib/utils";
import { Memo, MemoFlat, type MemoLine } from "@/components/memo";
import { Button } from "@/components/ui/button";
import { asApiError } from "@/components/ui/load-failed";
import { Passage } from "@/components/ui/passage";
import { serverMessage } from "@/lib/error-text";
import { assistantApi, citationsOf, citedIn, doing, sourcesOf, type AssistantAnswer, type Writing } from "@/lib/assistant";
import { leansOnLast, readCommand, type Command, type FormId } from "@/lib/commands";
import { announceSaved } from "@/lib/saved";
import { useCanEdit, useSession } from "@/components/session-gate";
import { DocumentLink } from "@/components/ui/document-link";

const loadViews = () => import("@/components/assistant/views");
const loadForms = () => import("@/components/assistant/forms");
// Every page carries the panel, so what it opens comes only once the panel does.
const AssistantForm = dynamic(() => loadForms().then((m) => m.AssistantForm));
const AssistantView = dynamic(() => loadViews().then((m) => m.AssistantView));
const NextQuestions = dynamic(() => loadViews().then((m) => m.NextQuestions));
const Matches = dynamic(() => loadViews().then((m) => m.Matches));

/** What each form says once it has saved, and where the record now is. */
const SAVED: Record<FormId, { text: string; href: string; see: string }> = {
  commitment: { text: "Commitment added.", href: "/commitments", see: "See commitments" },
  decision: { text: "Decision added as proposed.", href: "/decisions", see: "See decisions" },
  meeting: { text: "Meeting saved.", href: "/calendar", see: "See the calendar" },
  notes: { text: "Notes added. The AI is reading them, and you approve what it suggests.", href: "/notes", see: "See meeting notes" },
  document: { text: "Document added. The AI is reading it, and you approve what it finds.", href: "/documents", see: "See documents" },
};

/** What to do on the page a request opened. */
const THEN: Record<string, string> = {
  "/packs": "“New pack” stands beside each meeting that has none.",
  "/minutes": "“Write minutes” stands beside each meeting that has none.",
  "/prepare": "It lists what the next meeting still needs.",
};

type Reply =
  | { kind: "waiting"; so: Writing }
  | { kind: "answer"; answer: AssistantAnswer }
  /** `down`: the model or the server is out, so the reader is shown what their own lists hold. */
  | { kind: "error"; text: string; down: boolean }
  | { kind: "note"; text: string; href?: string; see?: string; /** What was written before "Stop". */ so?: Writing }
  | Exclude<Command, { kind: "go" | "cannot" | "form" }>
  | (Extract<Command, { kind: "form" }> & { closed?: boolean });
type AssistantTurn = { id: string; said: string; /** The question it leans on, for "who was against it?". */ after?: string; reply: Reply };

// Questions any board's record can be asked, naming nothing that may not be in it.
const STARTERS = ["What has the board decided?", "Who opposed a decision?", "Which decisions were reversed?"];

const ACTIONS: { say: string; form: FormId; icon: typeof Plus }[] = [
  { say: "Add a commitment", form: "commitment", icon: ListTodo },
  { say: "Add a decision", form: "decision", icon: Gavel },
  { say: "New meeting", form: "meeting", icon: CalendarPlus },
  { say: "Add meeting notes", form: "notes", icon: NotebookPen },
  { say: "Add a document", form: "document", icon: FileText },
];

const WIDE = "(min-width: 1280px)";
const watchWidth = (changed: () => void) => {
  const query = window.matchMedia?.(WIDE);
  query?.addEventListener("change", changed);
  return () => query?.removeEventListener("change", changed);
};

type Props = {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Filled in here, so the rest of the app can say something in the panel (`useAsk`). */
  sayRef?: RefObject<((text: string) => void) | null>;
};

/**
 * Keyed by who is asking and where, so a change of either starts an empty panel. An answer
 * still on its way for the previous reader then has nowhere to land.
 */
export function AssistantRail(props: Props) {
  const context = useSession()?.context;
  return <Rail key={`${context?.principal_id}:${context?.workspace_id}`} {...props} />;
}

/**
 * The way to ask the record and to do the work, beside every page. A column where there is room,
 * and a drawer over the page elsewhere. The conversation stays while the reader moves about, and
 * is never stored: it holds what only they may read.
 */
function Rail({ open = false, onOpenChange, sayRef }: Props) {
  const router = useRouter();
  const canEdit = useCanEdit();
  const wide = useSyncExternalStore(watchWidth, () => window.matchMedia?.(WIDE).matches ?? false, () => false);
  const [turns, setTurns] = useState<AssistantTurn[]>([]);
  const [input, setInput] = useState("");
  const [form, setForm] = useState<{ turn: string; form: FormId; title: string; rest?: string } | null>(null);
  const asking = useRef<AbortController | null>(null);
  // One question at a time. Each answer is stored on its own turn, never on "the latest".
  const waiting = turns.find((t) => t.reply.kind === "waiting");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // `key` is absent on the events autofill and IME composition send, whatever its type says.
      if (e.key?.toLowerCase() === "j" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        // A form is open over the page. It would go with the panel, and what is typed in it too.
        if (document.querySelector("[role=dialog]:not([data-panel])")) return;
        // From the page beside it, this goes to the panel. From the panel, it closes it.
        const box = document.querySelector<HTMLTextAreaElement>("[data-ask]");
        if (open && box && !box.closest("aside")?.contains(document.activeElement) && box.closest("aside")) box.focus();
        else onOpenChange?.(!open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  const settle = (id: string, reply: Reply) => setTurns((all) => all.map((t) => (t.id === id ? { ...t, reply } : t)));
  // An answer that lands after "Stop", or after a new chat, is dropped.
  const settleWaiting = (id: string, reply: Reply) =>
    setTurns((all) => all.map((t) => (t.id === id && t.reply.kind === "waiting" ? { ...t, reply } : t)));

  async function say(text: string) {
    const said = text.trim();
    if (!said) return;
    if (waiting) return setInput(said); // kept for when the answer is in
    const id = crypto.randomUUID();
    const last = turns.at(-1);
    const after = last && leansOnLast(said) ? last.after ?? last.said : undefined;
    const add = (reply: Reply) => setTurns((all) => [...all, { id, said, after, reply }]);
    setInput("");

    const command = readCommand(said);
    if (command?.kind === "go") {
      router.push(command.href);
      if (!wide) onOpenChange?.(false); // the drawer would hide the page it just opened
      return add({ kind: "note", text: [`Opened ${command.label}.`, THEN[command.href]].filter(Boolean).join(" ") });
    }
    if (command?.kind === "form") {
      if (!canEdit) return add({ kind: "note", text: "Your role can read the record but not add to it. A founder, an admin or an executive can." });
      setForm({ turn: id, form: command.form, title: command.title, rest: command.rest });
      return add(command);
    }
    if (command?.kind === "cannot") return add({ kind: "note", text: command.why, href: command.href, see: command.see });
    if (command) return add(command);

    add({ kind: "waiting", so: { text: "" } });
    asking.current = new AbortController();
    try {
      const answer = await assistantApi.ask(after ? `${after} ${said}` : said, (so) => settleWaiting(id, { kind: "waiting", so }), asking.current.signal);
      settleWaiting(id, { kind: "answer", answer });
    } catch (e) {
      const error = asApiError(e);
      settleWaiting(id, {
        kind: "error",
        // Offline the lists cannot be read either, and "no record" would be untrue.
        down: navigator.onLine && (error.status === 0 || error.status >= 500),
        text:
          !navigator.onLine ? "You are offline. Ask again once you are back." : error.status === 429
            ? "Too many questions in a short time. Wait a minute, then ask again."
            : error.code === "http_error" && error.status >= 500
              ? "No answer arrived. The model may be slow or unavailable. Try again." // the proxy gave up, and said nothing useful
              : serverMessage(error),
      });
    }
  }

  // Here before the first question, so one asked after the network went still gets a reply.
  useEffect(() => {
    if (open) void Promise.all([loadViews(), loadForms()]).catch(() => {});
  }, [open]);

  useEffect(() => {
    if (sayRef) sayRef.current = say;
  });

  const panel = (
    <>
      <Panel
        turns={turns}
        input={input}
        setInput={setInput}
        waiting={waiting !== undefined}
        canEdit={canEdit}
        say={say}
        stop={() => {
          if (waiting?.reply.kind !== "waiting") return;
          const so = waiting.reply.so.text ? waiting.reply.so : undefined;
          settle(waiting.id, { kind: "note", so, text: so ? "Stopped before the end, so this is not the whole answer." : "Stopped. Ask again whenever you like." });
          asking.current?.abort();
        }}
        reopen={(t) => {
          if (t.reply.kind !== "form") return;
          settle(t.id, { ...t.reply, closed: false });
          setForm({ turn: t.id, form: t.reply.form, title: t.reply.title, rest: t.reply.rest });
        }}
        restart={() => {
          asking.current?.abort();
          setTurns([]);
        }}
        close={() => onOpenChange?.(false)}
      />
      {form && (
        <AssistantForm
          key={form.turn}
          form={form.form}
          title={form.title}
          rest={form.rest}
          onSaved={() => {
            settle(form.turn, { kind: "note", ...SAVED[form.form] });
            announceSaved();
          }}
          onClose={() => {
            // Closed without saving. "The form is open" would no longer be true.
            setTurns((all) => all.map((t) => (t.id === form.turn && t.reply.kind === "form" ? { ...t, reply: { ...t.reply, closed: true } } : t)));
            setForm(null);
          }}
          onBlocked={(why) => {
            settle(form.turn, { kind: "note", text: why });
            setForm(null);
          }}
        />
      )}
    </>
  );

  useBack(open && !wide, () => onOpenChange?.(false));

  if (wide) return open && <Column onEscape={() => onOpenChange?.(false)}>{panel}</Column>;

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
          data-panel
          // On a touch screen that would bring up the keyboard over the answer.
          initialFocus={() => (window.matchMedia?.("(pointer: fine)").matches && document.querySelector<HTMLElement>("[data-panel] textarea")) || true}
          className={cn(
            "fixed inset-y-0 right-0 z-50 flex w-[440px] max-w-full flex-col bg-surface-elevated shadow-overlay outline-none",
            "transition-transform duration-(--duration-state) ease-(--ease-out-quart)",
            "data-starting-style:translate-x-full data-ending-style:translate-x-full",
          )}
        >
          <DialogPrimitive.Title className="sr-only">Ask Meridian</DialogPrimitive.Title>
          {/* Over the page, it would hide what a link in it just opened. */}
          <div className="contents" onClick={(e) => (e.target as HTMLElement).closest("a[href]") && onOpenChange?.(false)}>{panel}</div>
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Takes the keyboard when it opens and gives it back when it closes, as the drawer does by itself. */
function Column({ onEscape, children }: { onEscape: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    ref.current?.querySelector("textarea")?.focus();
    return () => {
      // Opened by key with nothing chosen: to the button that opens it, not to the top of the page.
      if (before instanceof HTMLElement && before !== document.body) before.focus();
      else document.querySelector<HTMLElement>("[data-opens-ask]")?.focus();
    };
  }, []);
  return (
    // What was typed stays in the box. A form or a menu over the page closes first, and marks the key as used.
    <aside ref={ref} onKeyDown={(e) => e.key === "Escape" && !e.defaultPrevented && e.currentTarget.contains(e.target as Node) && onEscape()} aria-label="Ask Meridian" className="panel-in my-2 mr-2 flex w-[400px] shrink-0 flex-col overflow-hidden rounded-(--radius-modal) bg-surface-elevated">
      {children}
    </aside>
  );
}

const iconButton =
  "grid size-9 max-sm:size-11 place-items-center rounded-(--radius-control) text-muted-foreground transition-colors duration-(--duration-hover) hover:bg-surface-sunken hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

function Panel({ turns, input, setInput, waiting, canEdit, say, stop, reopen, restart, close }: {
  turns: AssistantTurn[];
  input: string;
  setInput: (value: string) => void;
  waiting: boolean;
  canEdit: boolean;
  say: (text: string) => void;
  stop: () => void;
  reopen: (turn: AssistantTurn) => void;
  restart: () => void;
  close: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);

  // To the newest question, not to the end: an answer is read from its first line. The newest turn is at
  // least as tall as the panel, so its question always reaches the top, before the answer has arrived.
  const newest = turns.at(-1)?.id;
  // Not over an open form, nor before the answer is in. Help is itself a list of them.
  const reply = turns.at(-1)?.reply;
  const settled = reply && reply.kind !== "waiting" && !(reply.kind === "form" && !reply.closed) && !(reply.kind === "view" && reply.view === "help");
  useEffect(() => {
    const box = scrollRef.current;
    const last = box?.lastElementChild;
    if (newest && box && last instanceof HTMLElement) box.scrollTo({ top: last.offsetTop - box.offsetTop - 16 });
  }, [newest]);

  function onKeyDown(e: Pressed<HTMLTextAreaElement>) {
    // Enter while an accent or a character is being composed belongs to the composition.
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    say(input);
  }

  return (
    <>
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border pr-2 pl-5">
        <MemoFlat face className="h-5 w-auto" />
        <p className="mr-auto text-base font-semibold text-foreground">Ask Meridian</p>
        {turns.length > 0 && (
          <button type="button" onClick={() => { restart(); boxRef.current?.focus(); }} aria-label="New chat" title="New chat" className={iconButton}>
            <SquarePen className="size-4" aria-hidden />
          </button>
        )}
        <button type="button" onClick={close} aria-label="Close" title="Close (Ctrl+J)" className={iconButton}>
          <PanelRightClose className="size-4" aria-hidden />
        </button>
      </div>

      {/* Busy while an answer is written, or a screen reader would say every piece of it. The steps before it are said. */}
      <div ref={scrollRef} aria-live={turns.length > 0 ? "polite" : "off"} aria-busy={reply?.kind === "waiting" && reply.so.text !== ""} className="min-h-0 flex-1 space-y-8 overflow-y-auto px-5 pt-5 pb-8">
        {turns.length === 0 ? <Welcome canEdit={canEdit} say={say} /> : turns.map((t) => <Turn key={t.id} turn={t} say={say} reopen={() => reopen(t)} next={settled && t.id === newest && <NextQuestions asked={turns.map((x) => x.said)} say={say} />} />)}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          say(input);
        }}
        className="shrink-0 border-t border-border px-4 pt-3 pb-3"
      >
        <div className="rounded-(--radius-modal) border border-field bg-surface-raised p-2 has-[textarea:focus-visible]:border-focus has-[textarea:focus-visible]:ring-1 has-[textarea:focus-visible]:ring-focus">
          <textarea
            ref={boxRef}
            data-ask
            value={input}
            rows={1}
            maxLength={4000}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Ask a question, or say what to do"
            aria-label="Ask Meridian anything"
            // The box around it wears the ring.
            className="block field-sizing-content max-h-40 min-h-9 w-full resize-none bg-transparent px-2 py-1.5 text-sm text-foreground outline-0 placeholder:text-muted-foreground"
          />
          <div className="mt-1 flex items-center justify-between">
            {canEdit ? <AddMenu say={say} /> : <span />}
            {waiting ? (
              <button type="button" onClick={stop} aria-label="Stop" title="Stop" className={cn(iconButton, "bg-foreground text-surface-raised hover:bg-foreground hover:text-surface-raised")}>
                <Square className="size-3 fill-current" aria-hidden />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                aria-label="Send"
                className={cn(iconButton, "bg-accent text-accent-foreground hover:bg-accent-hover hover:text-accent-foreground disabled:opacity-40 focus-visible:ring-offset-2 focus-visible:ring-offset-surface-raised")}
              >
                <ArrowUp className="size-4" aria-hidden />
              </button>
            )}
          </div>
        </div>
        <p role="status" className={cn("mt-2 text-center text-xs text-muted-foreground", waiting && input.trim() && "font-medium text-foreground")}>{waiting && input.trim() ? "Press stop to ask this now, or send it once the answer is in." : "AI can be wrong. Check its sources."}</p>
      </form>
    </>
  );
}

function AddMenu({ say }: { say: (text: string) => void }) {
  return (
    <Menu.Root>
      <Menu.Trigger aria-label="Add something" title="Add something" className={iconButton}>
        <Plus className="size-4" aria-hidden />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="top" align="start" sideOffset={8} className="z-50">
          <Menu.Popup className="min-w-52 rounded-(--radius-card) border border-border bg-surface-raised p-1 shadow-overlay focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
            {ACTIONS.map(({ say: words, icon: Icon }) => (
              <Menu.Item
                key={words}
                onClick={() => say(words)}
                className="flex cursor-default items-center gap-3 rounded-(--radius-control) px-3 py-2 text-sm text-foreground select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus data-highlighted:bg-surface-sunken"
              >
                <Icon className="size-4 text-accent-emphasis" aria-hidden />
                {words}
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

const pick =
  "flex w-full items-center gap-3 rounded-(--radius-control) px-3 py-2.5 text-left text-sm font-medium text-foreground transition-colors duration-(--duration-hover) hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

// Things the panel can do that a new reader would not guess.
const TIPS: MemoLine[] = [
  { text: "I remember what your board decided, and who said what.", ask: "Which decisions were reversed?" },
  { text: "Tell me a job in plain words, such as “add a commitment”. You check it before it is saved.", ask: "What can you do?" },
  { text: "I can list what is late, with a reminder ready to copy.", ask: "Show overdue commitments" },
];

function Welcome({ canEdit, say }: { canEdit: boolean; say: (text: string) => void }) {
  const name = useSession()?.context.name.split(" ")[0];
  return (
    <div>
      <Memo lines={TIPS} say={say} bubble="left-full top-0 ml-3 w-48" tail="before:top-4 before:-left-1.5 before:-rotate-135" className="mb-4 text-[0.4375rem] [@media(max-height:30rem)]:hidden" />
      <p className="text-2xl leading-tight font-bold tracking-[-0.02em] text-balance text-foreground">{name ? `What do you need, ${name}?` : "What do you need?"}</p>
      <p className="mt-2 text-sm text-pretty text-muted-foreground">Answers come only from documents and approved facts you may read, and they show their sources.</p>

      <h2 className="mt-7 text-sm font-semibold text-foreground">Ask</h2>
      <ul className="mt-2 space-y-2">
        {STARTERS.map((q) => (
          <li key={q}>
            <button type="button" onClick={() => say(q)} className={cn(pick, "bg-accent-subtle hover:bg-accent-subtle hover:text-accent-emphasis")}>{q}</button>
          </li>
        ))}
      </ul>

      <h2 className="mt-7 text-sm font-semibold text-foreground">Do</h2>
      <ul className="-mx-3 mt-1">
        <li>
          <button type="button" onClick={() => say("What needs me?")} className={pick}>
            <ListChecks className="size-4 text-accent-emphasis" aria-hidden />
            See what needs me
          </button>
        </li>
        {canEdit && ACTIONS.map(({ say: words, icon: Icon }) => (
          <li key={words}>
            <button type="button" onClick={() => say(words)} className={pick}>
              <Icon className="size-4 text-accent-emphasis" aria-hidden />
              {words}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Turn({ turn, say, reopen, next }: { turn: AssistantTurn; say: (text: string) => void; reopen: () => void; /** What to ask after it, at the end of the reply, where reading stops. */ next: ReactNode }) {
  return (
    <div className="rise-in space-y-4 last:min-h-full">
      <p className="ml-auto w-fit max-w-[88%] rounded-(--radius-modal) rounded-br-sm bg-accent px-4 py-2.5 text-sm break-words whitespace-pre-wrap text-accent-foreground">{turn.said}</p>
      <ReplyBody turn={turn} say={say} reopen={reopen} />
      {next}
    </div>
  );
}

function ReplyBody({ turn: { said, after, reply }, say, reopen }: { turn: AssistantTurn; say: (text: string) => void; reopen: () => void }) {
  const again = <Button size="sm" variant="secondary" onClick={() => say(said)}>Ask again</Button>;
  if (reply.kind === "waiting" || reply.kind === "answer") {
    const done = reply.kind === "answer" ? reply.answer : null;
    const so = reply.kind === "waiting" ? reply.so : null;
    // The AI reads documents and approved facts. What only the board's own record says is still worth showing.
    const onRecord = done ? done.abstained || citedIn(done).size === 0 : !so?.text;
    return (
      <div className="space-y-6">
        {done ? <Answer answer={done} asked={after ? `${after} ${said}` : said} />
          : so!.text ? <Unfinished so={so!}><Doing what={doing(so!)} /></Unfinished>
          : <Doing what={doing(so!)} />}
        {/* Out of sight and not away while the words arrive: it would read the whole record again after them. */}
        {(onRecord || so) && <div hidden={!onRecord}><Matches question={said} after={after} title={done ? "This is on record:" : "While you wait, this is on record:"} /></div>}
      </div>
    );
  }
  switch (reply.kind) {
    case "error":
      return (
        <div className="space-y-4">
          {/* What this is comes first, or it would pass for the AI's answer. */}
          {reply.down
            ? <><p role="alert" className="text-sm text-muted-foreground">I cannot write an answer right now, so I looked in the record myself.</p><Matches question={said} after={after} title="" down={again} /></>
            : <><div role="alert" className="text-sm text-danger-emphasis">{reply.text}</div>{again}</>}
        </div>
      );
    case "note":
      if (reply.so) return <Unfinished so={reply.so}><p className="text-sm text-muted-foreground">{reply.text}</p></Unfinished>;
      return (
        <p className="text-sm text-foreground">
          {reply.text}{" "}
          {reply.href && <Link href={reply.href} className="font-medium text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">{reply.see}</Link>}
        </p>
      );
    case "form":
      return (
        <div className="space-y-3">
          <p className="text-sm text-foreground">{reply.closed ? "The form was closed. Nothing was recorded." : "The form is open. Nothing is recorded until you save it."}</p>
          <Button size="sm" variant="secondary" onClick={reopen}>Open the form again</Button>
        </div>
      );
    case "view":
      return <AssistantView view={reply.view} about={reply.about} say={say} />;
  }
}

/** A step this long is worth a word, or it looks stuck. */
const LONG_MS = 8000;

/** What is being done right now. A new step slides in, so the wait is seen to move. */
function Doing({ what }: { what: string }) {
  const [long, setLong] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setLong(what), LONG_MS);
    return () => clearTimeout(t);
  }, [what]);
  return (
    <p className="flex items-center gap-3 text-sm text-muted-foreground">
      <MemoFlat className="h-6 w-auto shrink-0 animate-pulse" />
      <span key={what} className="rise-in min-w-0 break-words">{what}…{long === what && " This can take a minute."}</span>
    </p>
  );
}

/** What there is of an answer, and what it still lacks. */
function Unfinished({ so, children }: { so: Writing; children: ReactNode }) {
  // A bold word whose end has not arrived yet is bold already.
  const text = so.text.split("**").length % 2 ? so.text : `${so.text}**`;
  return (
    <div className="space-y-4">
      <div className="text-sm leading-relaxed break-words text-foreground"><AnswerText text={text} sources={so.passages ?? 0} /></div>
      {children}
    </div>
  );
}

function CopyAnswer({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => navigator.clipboard?.writeText(text).then(() => setCopied(true), () => {})}
      className="-ml-2 inline-flex h-8 items-center gap-2 rounded-(--radius-control) px-2 text-xs font-medium text-muted-foreground transition-colors duration-(--duration-hover) hover:bg-surface-sunken hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
    >
      {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

/** Facts shown before the rest are folded into a count; the panel is narrow. */
const MAX_CITATIONS = 4;

function Answer({ answer, asked }: { answer: AssistantAnswer; asked: string }) {
  const citations = citationsOf(answer, asked);
  const sources = sourcesOf(answer);
  const more = citations.length - MAX_CITATIONS;

  return (
    <div className="space-y-4">
      <div className={cn("text-sm leading-relaxed break-words", answer.abstained ? "text-muted-foreground" : "text-foreground")}><AnswerText text={answer.text} sources={answer.evidence.length} /></div>

      {answer.withheld === null && (
        <p className="text-sm text-warning-emphasis">Part of the search did not work just now. This answer may be incomplete.</p>
      )}
      {answer.withheld !== null && answer.withheld > 0 && (
        <p className="text-sm text-warning-emphasis">
          {answer.withheld} source{answer.withheld === 1 ? "" : "s"} withheld. This answer may be incomplete.
        </p>
      )}

      {/* The newer one is often found too, and the model does not always prefer it. */}
      {sources.length > 0 && sources.every((s) => s.replaced) && (
        <p role="note" className="text-sm text-warning-emphasis">This rests on a document that a newer version has replaced. Check the newer one before you rely on it.</p>
      )}

      {citations.slice(0, MAX_CITATIONS).map((c) => (
        <Passage key={`${c.statement}${c.quote}`} verified quote={c.quote} source={<span className="break-words">{c.statement}</span>} />
      ))}
      {more > 0 && (
        <p className="text-xs text-muted-foreground">
          {more} more approved fact{more === 1 ? "" : "s"} on this.
        </p>
      )}

      {sources.length > 0 && (
        <div>
          <p className="text-xs font-medium text-foreground">Sources</p>
          <ul className="mt-1.5 space-y-1">
            {sources.map(({ id, title, replaced, numbers }) => (
              <li key={numbers[0]} className="text-xs break-words text-muted-foreground">
                {numbers.map((n) => `[${n}]`).join("")} {id ? <DocumentLink id={id}>{title}</DocumentLink> : title}
                {replaced && <span className="font-medium text-warning-emphasis"> (replaced by a newer version)</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!answer.abstained && <CopyAnswer text={plainText(answer.text, answer.evidence.length)} />}
    </div>
  );
}
