/** Why and when an issue ended: the reason and the day of a Beads record, and what pm keeps of them. */
import type { BeadsItem, PmItem } from "./index.ts";

/** The end of an item, as pm stores it. */
export interface Closing { close_reason?: string; completed_at?: string }

/** Read a reason: a text, or a list of texts. Other trackers also write objects, numbers or false into these fields, and those explain nothing. */
export function closingText(value: unknown): string | undefined {
  const texts = [value].flat();
  return texts.every((entry) => typeof entry === "string") ? texts.map((entry) => entry.trim()).filter(Boolean).join(", ") || undefined : undefined;
}
/** Whether the work on an item ended. */
const ended = (status: string | undefined): boolean => status === "closed" || status === "canceled";

/**
 * Keep of a record what belongs to an item with this status.
 *
 * @param named - The reason and the day that the record names, in any of the accepted fields.
 * @param status - Its status in pm. Only a closed item was completed, so a canceled one has no day.
 * @returns The values to write, or nothing for an open item.
 */
export function closingOf(named: Closing, status: string): Closing {
  if (!ended(status)) return {};
  const { close_reason, completed_at } = named;
  // No command can take this character. Refused here, the record leaves no half-imported item behind.
  if (close_reason?.includes("\0")) throw new Error("the reason has a NUL character");
  return { ...(close_reason ? { close_reason } : {}), ...(status === "closed" && completed_at ? { completed_at } : {}) };
}

/**
 * Arguments for `pm create` and `pm update` that carry the end of a record.
 *
 * A record that closes an item needs none: `pm close` writes both. Without a
 * reason or a day in the record, an item that has the status already keeps its own.
 *
 * @param closing - What the record says, from {@link closingOf}.
 * @param status - Its status in pm.
 * @param before - The item that an update changes, with the status that it has now.
 */
export function closingArgs(closing: Closing, status: string, before?: Pick<PmItem, "status" | "close_reason" | "completed_at" | "closed_at">): string[] {
  const { close_reason: reason, completed_at: day } = closing;
  if (status === "closed" && before?.status !== "closed") return [];
  return [
    ...(reason && reason !== before?.close_reason ? ["--close-reason", reason] : []),
    ...(day && Date.parse(day) !== Date.parse(before?.completed_at ?? before?.closed_at ?? "") ? ["--completed-at", day] : []),
  ];
}

/**
 * What the next record of the same file finds. An item that gets another status loses the reason and the day of its former end.
 *
 * @param closing - What the record says, from {@link closingOf}.
 * @param sameStatus - Whether the item had the status of the record already.
 */
export function closingAfter(closing: Closing, sameStatus: boolean): Closing & { closed_at?: undefined } {
  return sameStatus ? closing : { close_reason: undefined, completed_at: undefined, closed_at: undefined, ...closing };
}

/**
 * The fields of a record for the end of an item, the other way round.
 *
 * @param item - The item. Older versions of pm kept only the day on which it was closed in the tracker.
 * @returns The fields, or nothing for an open item.
 */
export function closingFields(item: PmItem): Partial<BeadsItem> {
  if (!ended(item.status)) return {};
  const reason = closingText(item.close_reason), day = item.status === "closed" ? item.completed_at ?? item.closed_at : undefined;
  return { ...(reason ? { close_reason: reason } : {}), ...(day ? { closed_at: day } : {}) };
}
