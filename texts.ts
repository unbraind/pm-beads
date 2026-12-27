/** Long texts, remarks and deleted records of a Beads file, and what pm keeps of them. */
import type { BeadsItem, PmItem } from "./index.ts";
import { readLink } from "./links.ts";

/** A remark of a person, as pm stores notes and comments. */
export interface Remark { author?: string; created_at?: string; text?: string }
/** Fields of a record that this module reads and writes. */
export const TEXT_FIELDS = ["acceptance_criteria", "estimated_minutes", "design", "notes", "comments"] as const;
const TYPE_TAG = "beads-type:";

/** The tag that keeps a type for which the workspace has no item type, such as `molecule`. */
export function typeTag(type: string): string {
  return `${TYPE_TAG}${type}`;
}

/** Read a text that is worth keeping. */
function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

/** Write a remark in the form that `--note` and `--comment` take, with every value quoted. */
function seed(remark: Remark): string {
  return Object.entries(remark).filter(([, value]) => value !== undefined).map(([key, value]) => `${key}=${JSON.stringify(value)}`).join(",");
}

/** Beads has one text for the notes of an issue, pm has a list. */
function joinedNotes(notes: readonly Remark[] | undefined): string {
  return (notes ?? []).map((note) => note.text ?? "").join("\n\n");
}

/**
 * Arguments for `pm create` and `pm update` that carry the texts of a record. The design becomes the body of the item.
 *
 * @param item - The record.
 * @param before - The item that an update changes. Remarks that it has already are not added again.
 */
export function textArgs(item: BeadsItem, before?: PmItem): string[] {
  const args: string[] = [];
  const criteria = text(item.acceptance_criteria), design = text(item.design), notes = text(item.notes);
  if (criteria) args.push("--acceptance-criteria", criteria);
  if (Number.isSafeInteger(item.estimated_minutes) && Number(item.estimated_minutes) >= 0) args.push("--estimated-minutes", String(item.estimated_minutes));
  if (design) args.push("--body", design);
  if (notes && joinedNotes(before?.notes) !== notes && !before?.notes?.some((note) => note.text === notes)) args.push("--note", seed({ text: notes }));
  for (const comment of Array.isArray(item.comments) ? item.comments as (Remark | null)[] : []) {
    const said = text(comment?.text);
    if (!said || before?.comments?.some((known) => known.text === said)) continue;
    const at = Date.parse(String(comment?.created_at));
    args.push("--comment", seed({ author: text(comment?.author), created_at: Number.isNaN(at) ? undefined : new Date(at).toISOString(), text: said }));
  }
  return args;
}

/** The fields of a record for the texts of an item, the other way round. */
export function textFields(item: PmItem, id: string | undefined): Partial<BeadsItem> {
  const notes = joinedNotes(item.notes);
  return {
    ...(text(item.acceptance_criteria) ? { acceptance_criteria: item.acceptance_criteria } : {}),
    ...(typeof item.estimated_minutes === "number" ? { estimated_minutes: item.estimated_minutes } : {}),
    ...(text(item.body) ? { design: item.body } : {}),
    ...(notes ? { notes } : {}),
    ...(item.comments?.length ? { comments: item.comments.map(({ author, text: said, created_at }, index) => ({ id: index + 1, issue_id: id, author, text: said, created_at })) } : {}),
  };
}

/** Add the tag for a type that the workspace does not have. */
export function tagsWithType(tags: string | undefined, type: string): string {
  const list = tags === undefined ? [] : tags.trim().startsWith("[") ? JSON.parse(tags) as string[] : tags.split(",");
  return JSON.stringify([...list, typeTag(type)]);
}

/** Take the tag for a type out of the labels again. */
export function typeFromTags(tags: readonly string[]): { type?: string; labels: string[] } {
  const tag = tags.find((entry) => entry.startsWith(TYPE_TAG));
  return { ...(tag ? { type: tag.slice(TYPE_TAG.length) } : {}), labels: tags.filter((entry) => !entry.startsWith(TYPE_TAG)) };
}

/** Beads keeps a deleted issue as a row with this status, so that other clones learn about it. */
export function isDeleted(item: BeadsItem): boolean {
  return typeof item?.status === "string" && item.status.trim().toLowerCase() === "tombstone";
}

/** Leave out the rows of deleted issues, and with them every link to one: what is gone blocks nothing and has no parts. */
export function withoutDeleted<T extends BeadsItem>(rows: T[]): T[] {
  const gone = new Set(rows.filter(isDeleted).map((row) => String(row.id).trim()));
  if (gone.size === 0) return rows;
  const stays = (value: unknown) => !gone.has(String(value).trim());
  return rows.filter((row) => !isDeleted(row)).map((row) => {
    if (!row || typeof row !== "object") return row;
    const kept: T = { ...row };
    if (kept.parent !== undefined && !stays(kept.parent)) delete kept.parent;
    if (Array.isArray(kept.dependencies)) kept.dependencies = kept.dependencies.filter((entry) => stays(readLink(entry)?.id));
    if (kept.blocked_by !== undefined) kept.blocked_by = [kept.blocked_by].flat().filter(stays);
    if (kept.blocks !== undefined) kept.blocks = [kept.blocks].flat().filter(stays);
    return kept;
  });
}

/** Count the fields with a value that the import has no place for, by name. */
export function unreadFields(rows: readonly BeadsItem[], known: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) for (const [key, value] of Object.entries(row)) {
    if (known.includes(key) || value === null || value === "" || value === false || (Array.isArray(value) && value.length === 0)) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}
