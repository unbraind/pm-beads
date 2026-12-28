/** What the dependency rows of a Beads record mean. Beads uses one list for everything that connects two issues. */
import type { BeadsItem } from "./index.ts";

/** One row of `dependencies`, in the current form of `bd export` or an older one. */
type DependencyRow = NonNullable<BeadsItem["dependencies"]>[number];
/** The kinds of pm that a row can become; `parent` is the place in the hierarchy. */
export type BeadsLinkKind = "blocked_by" | "parent" | "related" | "discovered_from";
/** A link from the record to another one. */
export interface BeadsLink { id: string; kind: BeadsLinkKind }

/**
 * Types that Beads writes today (`internal/types/types.go`) and names that older files use, with `-` read as `_`.
 * Only the first group keeps an issue from being ready in Beads. Every other type is a remark about two issues.
 */
const KINDS = new Map<string, BeadsLinkKind>([
  ["blocks", "blocked_by"], ["conditional_blocks", "blocked_by"], ["waits_for", "blocked_by"],
  ["blocked_by", "blocked_by"], ["depends_on", "blocked_by"], ["blocks_me", "blocked_by"],
  ["parent_child", "parent"], ["parent", "parent"],
  ["related", "related"], ["relates_to", "related"], ["related_to", "related"],
  ["discovered_from", "discovered_from"],
]);

/** The type that Beads uses for each kind of pm that it can keep; the parent has a field in pm. */
export const BEADS_TYPES = new Map([["blocked_by", "blocks"], ["related", "related"], ["discovered_from", "discovered-from"]]);

/** Accept text and numbers as ids and names, as the rest of the importer does. */
export function word(value: unknown): string | undefined {
  const text = typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
  return text || undefined;
}

/** Write a type as the table above does. */
function normalized(type: string): string {
  return type.toLowerCase().replace(/-/g, "_");
}

/** The issue that a row points to, whatever its type. */
export function linkTarget(row: DependencyRow): string | undefined {
  return row && typeof row === "object" ? word(row.depends_on_id) ?? word(row.id) : word(row);
}

/** The type that counts for a row. Current rows use `type`, those with `id` instead of `depends_on_id` use `kind`. */
function rowType(row: Exclude<DependencyRow, string>): string | undefined {
  return word(row.depends_on_id) ? word(row.type) ?? word(row.kind) : word(row.kind) ?? word(row.type);
}

/** The type of a row when pm has no kind for it, as the file writes it. */
export function unsupportedType(row: DependencyRow): string | undefined {
  const type = row && typeof row === "object" ? rowType(row) : undefined;
  return type === undefined || KINDS.has(normalized(type)) ? undefined : type;
}

/**
 * Read one row. In the form with `id` instead of `depends_on_id`, `blocks` names the opposite direction, so the row says
 * nothing about this record.
 *
 * @returns The link, or `undefined` for a row that pm has no kind for.
 */
export function readLink(row: DependencyRow): BeadsLink | undefined {
  const id = linkTarget(row);
  if (id === undefined) return undefined;
  if (typeof row !== "object") return { id, kind: "blocked_by" };
  const type = normalized(rowType(row) ?? "blocked_by"), kind = KINDS.get(type);
  return kind === undefined || (type === "blocks" && !word(row.depends_on_id)) ? undefined : { id, kind };
}

/** Every link of a record that pm can keep, each target and kind once. */
export function readLinks(item: BeadsItem): BeadsLink[] {
  const links = new Map<string, BeadsLink>();
  for (const row of Array.isArray(item.dependencies) ? item.dependencies : []) {
    const link = readLink(row);
    if (link) links.set(`${link.kind} ${link.id}`, link);
  }
  return [...links.values()];
}

/** The links that say something about two records without keeping one of them from starting. */
export function readLooseLinks(item: BeadsItem): BeadsLink[] {
  return readLinks(item).filter((link) => link.kind === "related" || link.kind === "discovered_from");
}

/** The parent of a record: its own field, or else the row that current Beads versions write instead of it. */
export function beadParent(item: BeadsItem): unknown {
  return item.parent ?? readLinks(item).find((link) => link.kind === "parent")?.id;
}

/** Give a record the field `parent` when only a row names it, so that everything after the parser needs one place. */
export function withParent<T extends BeadsItem>(item: T): T {
  if (!item || typeof item !== "object") return item;
  const parent = beadParent(item);
  return parent === undefined || parent === item.parent ? item : { ...item, parent };
}
