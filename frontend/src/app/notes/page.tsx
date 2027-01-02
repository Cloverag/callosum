"use client";

import { PageHeader } from "@/components/ui/page-header";
import { useCanEdit } from "@/components/session-gate";
import { NOTES_LINE, NotesPanel } from "./notes-panel";

export default function NotesPage() {
  const canEdit = useCanEdit();
  return (
    <div className="page">
      <NotesPanel
        heading={(addNotes) => (
          <PageHeader
            title="Notes"
            description={NOTES_LINE(canEdit)}
            actions={addNotes}
          />
        )}
      />
    </div>
  );
}
