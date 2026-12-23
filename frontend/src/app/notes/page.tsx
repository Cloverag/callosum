"use client";

import { NotebookPen } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { NotesPanel } from "./notes-panel";

export default function NotesPage() {
  return (
    <div className="p-8">
      <NotesPanel
        heading={(addNotes) => (
          <PageHeader
            title="Meeting notes"
            description="The AI suggests what to record. Nothing is recorded until you approve it."
            icon={<NotebookPen />}
            actions={addNotes}
          />
        )}
      />
    </div>
  );
}
