import { ApiError, apiGet, apiPost, apiPostFile } from "@/lib/http";
import type { Correction } from "@/lib/corrections";
import { readableTitle } from "@/lib/utils";

/**
 * Documents — the readable columns of the core `document` table.
 *
 * This is not a mock of the Documents *page*; it exists because
 * `board_pack_item` carries a `document_id` and nothing else. The pack contract
 * (`meridian/packs.py`) deliberately does not denormalise a title onto the item,
 * so any surface that renders a pack has to resolve documents separately — and
 * needs a shape to resolve them into.
 *
 * Columns mirror `schema/postgres.sql:51-63`. Only the fields a reader can
 * legitimately see are modelled: `raw_text`, `content_hash`, and `metadata` are
 * omitted because no board surface should be handing them to a browser.
 *
 * `document` is part of the FROZEN core schema. If this file and
 * `schema/postgres.sql` disagree, the SQL is right.
 */

/** `schema/postgres.sql:54`. */
export type DocType =
  | "board_deck"
  | "transcript"
  | "email"
  | "memo"
  | "contract"
  | "minutes"
  | "meeting_notes";

export const DOC_TYPE_LABEL: Record<DocType, string> = {
  board_deck: "Board deck",
  transcript: "Transcript",
  email: "Email",
  memo: "Memo",
  contract: "Contract",
  minutes: "Minutes",
  meeting_notes: "Meeting notes",
};

/**
 * The clearance ladder, from the `sensitivity` lookup table seeded by
 * `schema/postgres.sql:15-24` and mirrored in `meridian/packs.py:33-37`.
 *
 * A caller's clearance admits every document at or below their level. Keep this
 * in step with the table: a hard-coded maximum silently stops meaning "maximum"
 * the moment a level is added.
 */
// The clearance *ladder* deliberately does not live here any more. It moved to the
// server with CP-E: the API resolves a caller's clearance from their membership, so no
// client code has a legitimate use for the numbers. A `RESTRICTED_CLEARANCE = 4` left
// lying in the browser is an invitation to pass it somewhere, which is exactly the
// fail-open `clearance: int = 4` that `packs.list_packs` shipped with.
//
// `Sensitivity` stays, because a document's own level is data the caller may see and
// `SENSITIVITY_LABEL` renders it.

export type Sensitivity = 0 | 1 | 2 | 3 | 4;

export const SENSITIVITY_LABEL: Record<Sensitivity, string> = {
  0: "Public",
  1: "Investor",
  2: "Internal",
  3: "Confidential",
  4: "Restricted",
};

/**
 * What each level means, in the words the schema uses for it.
 *
 * `schema/postgres.sql:19-23` annotates every level with the material it is for —
 * "salary, legal, M&A" for confidential, "board packs, cap table" for investor. Those
 * annotations are the only thing that makes the choice answerable by someone who has
 * not read the schema, and the form is where that person is standing.
 */
export const SENSITIVITY_HINT: Record<Sensitivity, string> = {
  0: "Press releases, public metrics",
  1: "Board packs, cap table, KPIs shared with the board",
  2: "Team-wide docs, product decisions",
  3: "Salary, legal, M&A, termination discussions",
  4: "Founder-only",
};

/** Mirrors the readable columns of `document`. */
export type Document = {
  id: string;
  title: string;
  doc_type: DocType;
  source_uri: string | null;
  sensitivity: Sensitivity;
  authored_at: string | null; // ISO — when written, not when ingested
  ingested_at: string; // ISO
  /** 1-based position in the supersession chain (`0023_document_version`). */
  revision: number;
  /**
   * The revision that replaced this one, or `null`.
   *
   * **`null` also means "replaced by something you may not read."** A chain's
   * sensitivity may rise, so a document you can read may be superseded by one you
   * cannot, and the server nulls this rather than handing back an id — an id here is
   * derivable from the plaintext (`uuid5` over a public namespace), so returning one
   * would confirm content rather than merely dangle an unusable handle.
   *
   * The consequence for this client is that `superseded_by_id === null` is NOT the same
   * question as "is this the current revision". Ask `versions()` for that; its
   * `withheld` count is where a caller learns later revisions exist.
   */
  superseded_by_id: string | null;
  /** Whether the AI has read it for facts. `failed`: some part could not be read. */
  extraction: "pending" | "done" | "failed";
};

/**
 * One document's revision history, as this caller is permitted to see it.
 *
 * Mirrors `DocumentChainResponse` in `meridian/api/documents.py`.
 */
export type LeftOut = QuarantineItem & { document_title: string };
export type LeftOutPage = { items: LeftOut[]; total: number; next: string | null };
export type DocumentPage = { items: Document[]; total: number; next: string | null };

export type DocumentChain = {
  /** Readable revisions, oldest first. */
  revisions: Document[];
  /**
   * How many revisions this caller may not see. The whole disclosure — never a title,
   * an id or a date (`rules.md` §2, P4's exit criterion).
   */
  withheld: number;
  /**
   * The current revision's id, or `null` when the current revision is withheld.
   *
   * `null` rather than the newest readable revision, deliberately. That fallback would
   * mark a superseded document as current, and the reader would act on something the
   * board has already corrected with no signal that they were.
   */
  current_id: string | null;
};

// --- Mock store ------------------------------------------------------------

/**
 * Demo documents for the fictional Meridian board.
 *
 * Scenario data, in the same category as the meetings and decisions mocks — a
 * fictional company's paperwork, not a claim about anything Callosum measured.
 * The sensitivity spread is the point: it is what gives the board-pack surface
 * something real to withhold.
 */


// --- Intake ----------------------------------------------------------------

/**
 * The sensitivity levels intake accepts.
 *
 * **Four, not five.** `4 restricted` exists in the ladder and is deliberately not
 * creatable through intake — reserved pending the policy in #143 (who may create
 * restricted documents, whether founder-only is a role or a clearance, what audit it
 * carries). `SENSITIVITY_LABEL` still carries all five, because a document *filed*
 * elsewhere at level 4 must still render its label when a founder reads the list.
 */
export const INTAKE_SENSITIVITIES: readonly Sensitivity[] = [0, 1, 2, 3];

/**
 * What intake sends.
 *
 * `sensitivity` is REQUIRED and has no default here, mirroring the API. It used to
 * default to `0` — *public* — server-side, so a caller who said nothing published the
 * document at the widest visibility in the system. A default on the client would
 * reintroduce exactly that, one layer up: the form would submit a classification the
 * user never chose. See #143.
 */
export type IntakeRequest = {
  title: string;
  doc_type: DocType;
  raw_text: string;
  sensitivity: Sensitivity;
  source_uri?: string | null;
};

/** Why the evidence verifier refused an edge — `callosum.ontology.FailureReason`. */
export type FailureReason =
  | "quote_not_found"
  | "quote_empty"
  | "entity_not_extracted"
  | "self_reference"
  | string;

/**
 * Plain-language failure reasons. A director reading the quarantine queue is not
 * expected to know what `entity_not_extracted` means, and the raw enum is the kind of
 * label that makes a real safety mechanism look like a malfunction.
 */
export const FAILURE_REASON_LABEL: Record<string, string> = {
  quote_not_found: "Quote not found in the source",
  quote_empty: "No evidence quote offered",
  entity_not_extracted: "Referenced something never extracted",
  self_reference: "Linked a thing to itself",
};

/**
 * A rejected extraction, kept rather than deleted.
 *
 * Mirrors `QuarantineResponse` in `meridian/api/documents.py`. The quote is the point:
 * quarantine is not an error log, it is the record of what the verifier refused and
 * why, and a count alone would be a summary of exactly the thing this product exists
 * not to summarise.
 */
export type QuarantineItem = {
  id: string;
  workspace_id: string;
  document_id: string | null;
  chunk_id: string | null;
  source: string;
  relation: string;
  target: string;
  quote: string;
  confidence: number;
  reason: FailureReason;
  detail: string;
  provider: string;
  extractor_model: string;
  created_at: string; // ISO
};

// --- API client ------------------------------------------------------------

/**
 * Meridian documents API. **Live as of CP-E; the in-memory mock is gone.**
 *
 * It had to go. `packsApi` went live in CP-C while this stayed mocked, so the packs
 * page joined real `board_pack_item.document_id` values against fabricated ids. Every
 * item in every pack resolved to nothing and rendered "Document reference could not be
 * resolved" — a live surface making a false statement about real data.
 *
 * **`clearance` is no longer an argument, and that is the point.** The mock took one
 * because it filtered its own array; the real API resolves it from the caller's active
 * membership on every request (ADR-013). A client able to name its own clearance could
 * ask for every restricted document in the workspace, so there is deliberately nowhere
 * to pass one.
 */
const named = (doc: Document): Document => ({ ...doc, title: readableTitle(doc.title) });

/** What `POST /documents/read-file` reads. Mirrors `meridian/files.py`, as the limit does. */
export const FILE_KINDS = ["pdf", "docx", "txt", "md", "vtt"] as const;
export type FileKind = (typeof FILE_KINDS)[number];
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** Mirrors `LevelHistory` in `meridian/documents.py`. */
export type LevelHistory = {
  raised: Correction[];
  /** Records a person made from it that more people can read than the document. */
  written_from: { kind: "decision" | "commitment"; id: string; title: string }[];
  withheld: number;
};

export const documentsApi = {
  /** The words in a file, to look over before they are saved. The server keeps nothing. */
  readFile: (file: File, kind: FileKind) =>
    apiPostFile<{ text: string; pages_without_text: number[]; has_pictures: boolean }>("/documents/read-file", file, { kind }),

  async list(opts?: { doc_type?: DocType; published_in_meeting?: string }): Promise<Document[]> {
    return (await apiGet<Document[]>("/documents", opts)).map(named);
  },

  /** One page of the same list, newest first. */
  async page(opts: { limit: number; after?: string }): Promise<DocumentPage> {
    const page = await apiGet<DocumentPage>("/documents/page", opts);
    return { ...page, items: page.items.map(named) };
  },

  /** One document, or `null` when there is none this reader may see, or the address is no id at all. */
  async get(id: string): Promise<Document | null> {
    try {
      return named(await apiGet<Document>(`/documents/${encodeURIComponent(id)}`));
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.status === 422)) return null;
      throw error;
    }
  },

  /** Closes it to more people, for good. Founders and admins. */
  async raiseLevel(id: string, sensitivity: Sensitivity, reason: string): Promise<Document> {
    return apiPost<Document>(`/documents/${encodeURIComponent(id)}/raise-level`, { sensitivity, reason });
  },

  async levelHistory(id: string): Promise<LevelHistory> {
    return apiGet<LevelHistory>(`/documents/${encodeURIComponent(id)}/level-history`);
  },

  /** The document's own words. 404 unless the caller may read all of it (ADR-020). */
  async text(id: string): Promise<string> {
    return (await apiGet<{ text: string }>(`/documents/${encodeURIComponent(id)}/text`)).text;
  },

  /**
   * File a source document.
   *
   * **The clearance ceiling is not checked here, and cannot be.** `/auth/me`
   * deliberately does not return the caller's clearance — it is per-workspace and
   * resolved per request, so reporting it from a session read would be reporting a
   * cached authorization. The client therefore offers every level intake accepts and
   * lets the server refuse: a 403 carries the level the caller may actually use.
   *
   * That is the right shape rather than a limitation. A filtered list would be a
   * convenience the server must not trust anyway, and building one would need an
   * endpoint that publishes clearance to the browser.
   */
  async intake(req: IntakeRequest): Promise<Document> {
    return apiPost<Document>("/documents/intake", req);
  },

  /**
   * Rejected extractions, at the caller's clearance.
   *
   * A clearance-filtered surface exactly like the document list, not an internal
   * diagnostic — a quarantined quote is a verbatim span of a source document, so it
   * carries the sensitivity of whatever it was quoted from.
   */
  async quarantine(opts: { document_id: string }): Promise<QuarantineItem[]> {
    return apiGet<QuarantineItem[]>("/documents/quarantine", opts);
  },

  /** The same page by page, each with the name of its document. */
  async leftOut(opts: { limit: number; after?: string }): Promise<LeftOutPage> {
    const page = await apiGet<LeftOutPage>("/documents/quarantine/page", opts);
    return { ...page, items: page.items.map((q) => ({ ...q, document_title: readableTitle(q.document_title) })) };
  },

  /**
   * Every revision of one document, filtered to what this caller may read.
   *
   * Answers 404 for a document above the caller's clearance, exactly as `get` does — a
   * chain read is not a way around the clearance gate. Uses `apiGet`, not
   * `apiGetOrNull`: the caller asked about a document they were looking at, so a 404
   * here is a real failure to surface rather than an ordinary absence.
   */
  async versions(id: string): Promise<DocumentChain> {
    const chain = await apiGet<DocumentChain>(`/documents/${encodeURIComponent(id)}/versions`);
    return { ...chain, revisions: chain.revisions.map(named) };
  },

  /**
   * File a corrected revision of an existing document.
   *
   * Returns the NEW revision, matching what a 201 means. The predecessor is unchanged
   * apart from its forward link.
   *
   * **The client does not check the sensitivity floor, and must not be trusted to.** The
   * dialog raises its selector's floor to the predecessor's level as a convenience, for
   * the same reason it offers only the four levels intake accepts — but the server
   * refuses a downgrade with a 403 naming the floor, and that refusal is what holds. A
   * client-side check is a hint, never the rule.
   *
   * Three refusals a caller can act on:
   *   403 — below the predecessor's sensitivity, or above your own clearance
   *   409 — already superseded (re-read the chain and supersede its current revision)
   *   404 — no such document, or one you may not read
   */
  async supersede(id: string, req: IntakeRequest): Promise<Document> {
    return apiPost<Document>(`/documents/${encodeURIComponent(id)}/supersede`, req);
  },

  /** Has the AI read again the parts it could not. */
  async retry(id: string): Promise<void> {
    await apiPost(`/documents/${encodeURIComponent(id)}/retry`);
  },
};
