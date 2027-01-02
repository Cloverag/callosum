import { nodeTypeLabel } from "@/lib/graph";
import { apiGet, apiPost } from "@/lib/http";
import { readableTitle } from "@/lib/utils";

/** Facts the AI read in documents, waiting for a person. Mirrors `meridian/facts.py`. */
export type Fact = {
  id: string;
  /** A name (`source` is a `type`) or a relationship (`source` `type` `target`). */
  kind: "add_entity" | "add_relationship";
  source: string;
  type: string;
  target: string | null;
  attributes: Record<string, unknown>;
  /** For a name that waits: the same name under another type, as far as the reader may see. */
  twins: { type: string; /** Ids of those still waiting. */ waiting: string[]; approved: boolean }[];
  /** The exact words that support a relationship. A name has none. */
  quote: string | null;
  /** The label of the turn the quote stands in, in a transcript. Null when it cannot be told. */
  speaker: string | null;
  /** False for a name its passage never uses: the AI's own wording, or its invention. */
  in_text: boolean;
  /** The sentence that first uses a name. Null for a relationship, which has its quote. */
  line: string | null;
  document_id: string;
  document_title: string;
  /** A newer version has replaced the document. */
  replaced: boolean;
  created_at: string;
};

/** The first page of the queue, everything waiting, and a count of what the reader may not see. */
export type FactQueue = {
  facts: Fact[];
  total: number;
  withheld: number;
  /** How many of `total` each document has. */
  by_document: Record<string, number>;
};

export type RejectedFact = Fact & { reason: string | null; decided_by: string | null; decided_at: string | null };

export const factsApi = {
  async list(): Promise<FactQueue> {
    const queue = await apiGet<FactQueue>("/facts");
    return { ...queue, facts: queue.facts.map((f) => ({ ...f, document_title: readableTitle(f.document_title) })) };
  },
  async decide(id: string, action: "approve" | "reject", reason?: string): Promise<void> {
    await apiPost(`/facts/${encodeURIComponent(id)}/${action}`, reason ? { reason } : undefined);
  },
  /** The name is one thing, and this is its type: the others are turned down, each on its own. It waits on itself. */
  async keepOnly(fact: Fact): Promise<string[]> {
    const others = fact.twins.flatMap((t) => t.waiting);
    for (const id of others) await factsApi.decide(id, "reject", `Kept as ${nodeTypeLabel(fact.type)}`);
    return others;
  },
  /** Each is approved on its own; what could not be comes back with the reason. */
  async approveSeveral(fact_ids: string[]): Promise<{ approved: string[]; left: { id: string; why: string }[] }> {
    return apiPost("/facts/approve", { fact_ids });
  },
  async rejected(): Promise<{ facts: RejectedFact[]; total: number; withheld: number }> {
    return apiGet("/facts/rejected");
  },
  /** A rejected fact waits for review again. */
  async putBack(id: string): Promise<void> {
    await apiPost(`/facts/${encodeURIComponent(id)}/return`);
  },
};
