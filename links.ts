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
function word(value: unknown): string | undefined {
  const text = typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
  return text || undefined;
}

/** The type that a row names, for messages; `undefined` for a plain id. */
export function linkType(row: DependencyRow): string | undefined {
  return row && typeof row === "object" ? word(row.type) ?? word(row.kind) : undefined;
}

/**
 * Read one row. In the form with `id` instead of `depends_on_id`, `blocks` names the opposite direction, so the row says
 * nothing about this record.
 *
 * @returns The link, or `undefined` for a row that pm has no kind for.
 */
export function readLink(row: DependencyRow): BeadsLink | undefined {
  if (!row || typeof row !== "object") {
    const id = word(row);
    return id === undefined ? undefined : { id, kind: "blocked_by" };
  }
  const target = word(row.depends_on_id);
  const id = target ?? word(row.id);
  const type = (target ? linkType(row) ?? "blocks" : word(row.kind) ?? word(row.type) ?? "blocked_by").toLowerCase().replace(/-/g, "_");
  const kind = KINDS.get(type);
  return id === undefined || kind === undefined || (!target && type === "blocks") ? undefined : { id, kind };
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
