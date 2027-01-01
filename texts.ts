/** Long texts, remarks and deleted records of a Beads file, and what pm keeps of them. */
import type { BeadsItem, PmItem } from "./index.ts";
import { linkTarget, word } from "./links.ts";

/** A remark of a person, as pm stores notes and comments. */
export interface Remark { author?: string; created_at?: string; text: string }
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
  return (notes ?? []).map((note) => note.text).join("\n\n");
}

/** The remarks of a record that an item does not have yet. The same words of another person or time are another comment. */
function newRemarks(item: BeadsItem, before: PmItem | undefined): { notes: Remark[]; comments: Remark[] } {
  const said = text(item.notes), known = before?.notes ?? [];
  const notes = said && joinedNotes(known) !== said && !known.some((note) => note.text === said) ? [{ text: said }] : [];
  const comments: Remark[] = [];
  for (const comment of Array.isArray(item.comments) ? item.comments as (Partial<Remark> | null)[] : []) {
    const words = text(comment?.text), author = text(comment?.author), time = Date.parse(text(comment?.created_at) ?? "");
    const created_at = Number.isNaN(time) ? undefined : new Date(time).toISOString();
    const same = (other: Remark) => other.text === words && (author === undefined || other.author === author) && (created_at === undefined || other.created_at === created_at);
    if (!words || [...before?.comments ?? [], ...comments].some(same)) continue;
    comments.push({ author, created_at, text: words });
  }
  return { notes, comments };
}

/**
 * Arguments for `pm create` and `pm update` that carry the texts of a record. The design becomes the body of the item.
 *
 * @param item - The record.
 * @param before - The item that an update changes. An empty text in the record clears the one of the item.
 */
export function textArgs(item: BeadsItem, before?: PmItem): string[] {
  const args: string[] = [];
  const criteria = text(item.acceptance_criteria), design = text(item.design), { notes, comments } = newRemarks(item, before);
  if (criteria) args.push("--acceptance-criteria", criteria);
  else if (item.acceptance_criteria !== undefined && before?.acceptance_criteria) args.push("--unset", "acceptance-criteria");
  if (Number.isSafeInteger(item.estimated_minutes) && Number(item.estimated_minutes) >= 0) args.push("--estimated-minutes", String(item.estimated_minutes));
  if (design || (item.design !== undefined && before?.body)) args.push("--body", design ?? "");
  for (const note of notes) args.push("--note", seed(note));
  for (const comment of comments) args.push("--comment", seed(comment));
  return args;
}

/** What an item looks like for the next row of the same file, once `item` is written to it. */
export function afterImport(item: BeadsItem, before: PmItem | undefined, id: string, tags: string): PmItem {
  const { notes, comments } = newRemarks(item, before);
  // A row that does not name a text leaves the one that is there.
  const texts = { acceptance_criteria: text(item.acceptance_criteria ?? before?.acceptance_criteria), body: text(item.design ?? before?.body) };
  return { ...before, ...texts, id, tags: tagList(tags), notes: [...before?.notes ?? [], ...notes], comments: [...before?.comments ?? [], ...comments] };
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

/** Read the value of `--tags`, which can be a JSON array or a list with commas. */
export function tagList(tags: string): string[] {
  if (tags.trim().startsWith("[")) {
    // A list with commas can begin with a tag such as "[draft]".
    try { return JSON.parse(tags) as string[]; } catch { return tags.split(","); }
  }
  return tags.split(",");
}

/** Name a type that the workspace does not have among the tags, in place of an earlier one. */
export function tagsWithType(tags: string, type: string): string {
  return JSON.stringify([...typeFromTags(tagList(tags)).labels, typeTag(type)]);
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

/** The ids of the deleted issues in a file. */
export function deletedIds(rows: readonly BeadsItem[]): Set<string> {
  return new Set(rows.filter(isDeleted).flatMap((row) => word(row.id) ?? []));
}

/** Take every link to a deleted issue out of a record: what is gone blocks nothing and has no parts. */
export function withoutLinksTo<T extends BeadsItem>(gone: ReadonlySet<string>, row: T): T {
  if (gone.size === 0) return row;
  const stays = (value: unknown) => !gone.has(word(value) ?? "");
  const kept: T = { ...row };
  // An empty parent clears the one that an item got when the issue still existed.
  if (kept.parent !== undefined && !stays(kept.parent)) kept.parent = "";
  if (Array.isArray(kept.dependencies)) kept.dependencies = kept.dependencies.filter((entry) => stays(linkTarget(entry)));
  for (const field of ["blocked_by", "blocks"] as const) {
    const left = [kept[field] ?? []].flat().filter(stays);
    if (left.length > 0) kept[field] = left;
    else delete kept[field];
  }
  return kept;
}

/** Leave out the rows of deleted issues and the links to them. */
export function withoutDeleted<T extends BeadsItem>(rows: T[]): T[] {
  const gone = deletedIds(rows);
  return rows.filter((row) => !isDeleted(row)).map((row) => withoutLinksTo(gone, row));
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
