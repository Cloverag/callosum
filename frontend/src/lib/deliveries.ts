import { apiGet, apiPost } from "@/lib/http";

/**
 * What has been sent about a commitment, and sending it. Mirrors `meridian/delivery.py` (migration `0041`).
 * Nothing is sent until a person has seen the exact words and confirmed them.
 */

export type DeliveryKind = "reminder" | "task";

export type Delivery = {
  id: string;
  kind: DeliveryKind;
  status: "waiting" | "sending" | "delivered" | "failed" | "unclear" | "cancelled";
  /** An e-mail address for a reminder, the name of the other system for a task. */
  recipient: string;
  /** The name of the person who confirmed it. */
  confirmed_by: string;
  confirmed_at: string;
  attempts: number;
  /** A short sentence of the server's own. */
  last_error: string | null;
  external_id: string | null;
  external_url: string | null;
  finished_at: string | null;
};

export type Channels = { reminder: boolean; task: boolean; task_name: string | null };

export type Words = { recipient: string; subject: string; body: string };

export const deliveriesApi = {
  channels: () => apiGet<Channels>("/deliveries/channels"),
  /** Stores nothing. */
  preview: (commitment_id: string, kind: DeliveryKind) => apiPost<Words>("/deliveries/preview", { commitment_id, kind }),
  /** Refused with a 409 if the words are no longer what the server would build now. */
  send: (commitment_id: string, kind: DeliveryKind, words: Words) => apiPost<Delivery>("/deliveries", { commitment_id, kind, ...words }),
  retry: (id: string) => apiPost<Delivery>(`/deliveries/${encodeURIComponent(id)}/retry`),
  /** Calls off one that waits, or settles an unclear task somebody looked for and did not find. */
  cancel: (id: string) => apiPost<Delivery>(`/deliveries/${encodeURIComponent(id)}/cancel`),
};
