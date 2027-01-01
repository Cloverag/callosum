"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

/** The link, once. Nobody can read it again, so closing says what to do if it is lost. */
export function InviteLink({ name, email, link, onClose }: { name: string; email: string; link: string; onClose: () => void }) {
  const [copy, setCopy] = useState<"ready" | "copied" | "failed">("ready");
  return (
    <Dialog
      open
      savesAsYouGo
      onClose={onClose}
      title={`Send this link to ${name}`}
      description={`Meridian does not send it for you. It works once, for 7 days, and only for somebody who signs in as ${email}.`}
      footer={<Button variant="secondary" onClick={onClose}>Done</Button>}
    >
      <label htmlFor="invite-link" className="block text-sm font-medium text-foreground">Invitation link</label>
      <div className="mt-2 flex gap-2">
        <Input id="invite-link" readOnly value={link} onFocus={(e) => e.target.select()} />
        <Button
          onClick={() => Promise.resolve(navigator.clipboard?.writeText(link) ?? Promise.reject()).then(() => setCopy("copied"), () => setCopy("failed"))}
        >
          {copy === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
          {copy === "copied" ? "Copied" : "Copy"}
        </Button>
      </div>
      <p role="status" className="mt-2 text-sm text-muted-foreground">
        {copy === "copied" ? "Copied. Paste it in a message to them."
          : copy === "failed" ? "The browser refused the copy. Select the link and copy it yourself."
          : "It is shown only now. If it gets lost, make a new one from the list."}
      </p>
    </Dialog>
  );
}
