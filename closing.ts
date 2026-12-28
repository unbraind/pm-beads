/** Why and when an issue ended: `close_reason` and `closed_at` of a Beads record, and what pm keeps of them. */
import type { BeadsItem, PmItem } from "./index.ts";

/** The end of an item, as pm stores it. */
export interface Closing { close_reason?: string; completed_at?: string }

/** Read a text that is worth keeping. */
const text = (value: unknown): string | undefined => typeof value === "string" && value.trim() ? value.trim() : undefined;
/** Whether the work on an item ended. */
const ended = (status: string | undefined): boolean => status === "closed" || status === "canceled";

/**
 * Read the end that a record names in the fields of Beads itself.
 *
 * @param item - The record.
 * @param status - Its status in pm. Only a closed item was completed, so a canceled one has no day.
 * @returns The reason and the day that the record gives, or nothing for an open one.
 */
export function closingOf(item: BeadsItem, status: string | undefined): Closing {
  if (!ended(status)) return {};
  const reason = text(item.close_reason), time = Date.parse(text(item.closed_at) ?? "");
  // No command can take this character. Refused here, the record leaves no half-imported item behind.
  if ([item.close_reason, item.resolution, item.state_reason].some((value) => typeof value === "string" && value.includes("\0"))) throw new Error("the reason has a NUL character");
  return { ...(reason ? { close_reason: reason } : {}), ...(status === "closed" && !Number.isNaN(time) ? { completed_at: new Date(time).toISOString() } : {}) };
}

/**
 * Arguments for `pm create` and `pm update` that carry the end of a record.
 *
 * A record that closes an open item needs none: `pm close` writes both. Without
 * a reason or a day in the record, the item keeps its own.
 *
 * @param item - The record.
 * @param status - Its status in pm.
 * @param before - The item that an update changes, with the status that it has now.
 */
export function closingArgs(item: BeadsItem, status: string, before?: Pick<PmItem, "status" | "close_reason" | "completed_at" | "closed_at">): string[] {
  const { close_reason: reason, completed_at: day } = closingOf(item, status);
  if (status === "closed" && before?.status !== "closed") return [];
  return [
    ...(reason && reason !== before?.close_reason ? ["--close-reason", reason] : []),
    ...(day && Date.parse(day) !== Date.parse(before?.completed_at ?? before?.closed_at ?? "") ? ["--completed-at", day] : []),
  ];
}

/**
 * The fields of a record for the end of an item, the other way round.
 *
 * @param item - The item. Older versions of pm kept only the day on which it was closed in the tracker.
 * @returns The fields, or nothing for an open item.
 */
export function closingFields(item: PmItem): Partial<BeadsItem> {
  if (!ended(item.status)) return {};
  const reason = text(item.close_reason), day = item.completed_at ?? item.closed_at;
  return { ...(reason ? { close_reason: reason } : {}), ...(day ? { closed_at: day } : {}) };
}
