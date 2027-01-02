/** Who corrected a decision or commitment, when, why, and from what. Mirrors `meridian/corrections.py`. */

export type Correction = {
  id: string;
  /** Field name to its old and new value. */
  changes: Record<string, { from: string | null; to: string | null }>;
  reason: string;
  corrected_by: string | null;
  corrected_at: string; // ISO
};

export type RecordHistory = {
  /** The words in the meeting notes it was approved from. `null` when it did not come from notes. */
  source: { notes_title: string; quote: string; suggested_text: string; approved_by: string | null; document_id?: string | null; /** Corrected after this was approved from them. */ notes_corrected?: boolean } | null;
  corrections: Correction[];
};
