"use client";

import * as React from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBack } from "@/lib/use-back";
import { cn } from "@/lib/utils";

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: React.ReactNode;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  /** The dialog saves each change as it is made, so closing it loses nothing. */
  savesAsYouGo?: boolean;
  /** Text from before is already in it, so closing it would lose that too. */
  unsaved?: boolean;
  /** The fields that must still be filled in before it can be saved. Said beside the grey button. */
  needed?: string[];
  /** Why the last try was not saved (`SaveFailed`). Beside the button, where it cannot scroll out of view. */
  failed?: React.ReactNode;
}

/**
 * Modal built on Base UI's Dialog: focus is trapped, Escape and backdrop clicks
 * close, and the rest of the page is made inert by the primitive.
 *
 * This replaced a native `<dialog>` implementation, which was correct about
 * focus but wrong about labelling: it hardcoded `id="dialog-title"` and pointed
 * `aria-labelledby` at that literal. The calendar mounts two dialogs
 * (`meeting-detail`, `meeting-form`), so the id was not unique and a screen
 * reader could resolve the accessible name to the wrong heading. Base UI wires
 * `aria-labelledby` / `aria-describedby` to the Title and Description parts with
 * generated ids, so the defect is structurally impossible here rather than
 * fixed by hand.
 */
export function Dialog({ open, onClose, title, description, children, footer, className, savesAsYouGo, unsaved = false, needed = [], failed }: DialogProps) {
  const popup = React.useRef<HTMLDivElement>(null);
  const typed = React.useRef(false);
  const field = React.useRef<HTMLElement | null>(null);
  const [asking, setAsking] = React.useState(false);

  React.useEffect(() => {
    typed.current = false;
  }, [open]);

  // Reload, a closed tab, an address typed over this one: the browser asks, as Escape does here.
  React.useEffect(() => {
    if (!open || savesAsYouGo) return;
    const leaving = (e: BeforeUnloadEvent) => {
      if (typed.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", leaving);
    return () => window.removeEventListener("beforeunload", leaving);
  }, [open, savesAsYouGo]);

  /** Every way out asks alike: Escape, the cross, a click outside, Cancel and the browser's Back. */
  function leave() {
    // It is being saved. Closing now would look like it was not.
    if (popup.current?.querySelector("[aria-busy=true]")) return;
    if ((typed.current || unsaved) && !savesAsYouGo) {
      setAsking(!asking);
      if (asking) setTimeout(() => field.current?.focus()); // back to what was being written
    }
    else onClose();
  }
  useBack(open, leave);

  function discard() {
    setAsking(false);
    onClose();
  }

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next) => !next && leave()}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop
          className={cn(
            "fixed inset-0 z-50 bg-black/40",
            "transition-opacity duration-(--duration-state) ease-(--ease-out-quart)",
            "data-starting-style:opacity-0 data-ending-style:opacity-0"
          )}
        />
        <DialogPrimitive.Popup
          ref={popup}
          onChange={(e) => {
            typed.current = true;
            field.current = e.target as HTMLElement;
          }}
          onKeyDown={(e) => {
            // Enter in a line of text saves, as in any form. Not where each change is saved as it is made.
            const at = e.target;
            if (e.key !== "Enter" || e.defaultPrevented || e.nativeEvent.isComposing || savesAsYouGo || asking || !(at instanceof HTMLInputElement) || at.form || /^(?:checkbox|radio|file)$/.test(at.type)) return;
            e.preventDefault();
            popup.current?.querySelector<HTMLElement>("[data-foot] button:last-of-type:not([data-cancel])")?.click();
          }}
          initialFocus={() => popup.current?.querySelector<HTMLElement>("[data-first]") ?? popup.current?.querySelector<HTMLElement>("input, select, textarea") ?? popup.current?.querySelector<HTMLElement>("[data-cancel]") ?? true}
          className={cn(
            "border border-border bg-surface-raised shadow-overlay fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg flex-col overflow-hidden -translate-x-1/2 -translate-y-1/2",
            "rounded-(--radius-modal) p-0 text-foreground outline-none",
            // A window this low, or a page this enlarged: the head and the foot would leave a line and a half.
            "[@media(max-height:30rem)]:block [@media(max-height:30rem)]:overflow-y-auto",
            "transition-[opacity,transform] duration-(--duration-state) ease-(--ease-out-quart)",
            "data-starting-style:scale-95 data-starting-style:opacity-0",
            "data-ending-style:scale-95 data-ending-style:opacity-0",
            className
          )}
        >
          <div className="flex shrink-0 items-start justify-between gap-4 px-6 pt-6 pb-2">
            <div className="min-w-0">
              <DialogPrimitive.Title className="text-xl font-bold tracking-[-0.02em] text-foreground">
                {title}
              </DialogPrimitive.Title>
              {description && (
                <DialogPrimitive.Description
                  render={<div />}
                  className="mt-0.5 text-sm text-muted-foreground"
                >
                  {description}
                </DialogPrimitive.Description>
              )}
            </div>
            <DialogPrimitive.Close
              aria-label="Close"
              className="-mr-1 flex size-8 max-sm:-mt-2 max-sm:-mr-3 max-sm:size-11 shrink-0 items-center justify-center rounded-(--radius-control) text-muted-foreground transition-colors duration-(--duration-hover) hover:bg-surface-sunken hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              <X className="size-4" />
            </DialogPrimitive.Close>
          </div>

          {/* This part scrolls, so the way to save is never below the edge. */}
          {children && <div className="min-h-0 overflow-y-auto px-6 py-4 [@media(max-height:30rem)]:overflow-visible">{children}</div>}
          {asking ? (
            <div role="group" aria-label="Unsaved text" className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border px-6 py-5">
              <p role="alert" className="mr-auto text-sm text-foreground max-sm:basis-full">Discard what you typed?</p>
              <Button variant="secondary" autoFocus onClick={leave}>Keep editing</Button>
              <Button variant="danger" onClick={discard}>Discard</Button>
            </div>
          ) : footer && (
            <div data-foot className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border px-6 py-5">
              {/* Said aloud as it shortens: the grey button cannot say it. */}
              {failed && <p role="alert" className="basis-full text-sm text-danger-emphasis">{failed}</p>}
              <p role="status" className="mr-auto min-w-0 flex-[1_1_10rem] text-sm text-muted-foreground empty:hidden max-sm:basis-full">{needed.length > 0 && `Still needed: ${needed.join(", ")}`}</p>
              {footer}
            </div>
          )}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Leaves without saving, and asks first when something was typed. For the footer of a form. */
export function DialogCancel({ children = "Cancel" }: { /** Where "Cancel" would be read as the thing it closes. */ children?: React.ReactNode }) {
  return <DialogPrimitive.Close data-cancel render={<Button variant="secondary" type="button">{children}</Button>} />;
}
