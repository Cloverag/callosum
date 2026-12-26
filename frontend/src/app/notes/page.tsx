"use client";

import { PageHeader } from "@/components/ui/page-header";
import { NotesPanel } from "./notes-panel";

export default function NotesPage() {
  return (
    <div className="page">
      <NotesPanel
        heading={(addNotes) => (
          <PageHeader
            title="Meeting notes"
            description="The AI suggests what to record. Nothing is recorded until you approve it."
            actions={addNotes}
          />
        )}
      />
    </div>
  );
}
