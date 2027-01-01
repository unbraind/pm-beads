// pm-beads — Beads JSONL importer/exporter for pm-cli
//
// Capabilities (see manifest.json):
//   commands  — `pm beads-import` / `pm beads-export` / `pm beads-validate`
//               (rich-help aliases of the import/export/validate pipelines)
//   importers — `pm beads import` (native import pipeline, with `--upsert`)
//   exporters — `pm beads export` (serialize pm items back to Beads JSONL)
//   schema    — declares the `bead_id` item field
//
// Fail-fast import gate: the import core itself validates the whole JSONL file
// (same structural rules as `pm beads validate`) BEFORE any pm-store write and
// aborts with a nonzero exit on structural errors. The gate deliberately does
// NOT live on the preflight override surface: preflight overrides are
// single-winner, so a co-installed package (e.g. pm-todos) silently shadows
// them (`extension_preflight_override_collision`) and a gate registered there
// stops running entirely — letting a malformed file partially import.
//
// Imports persist native identities in the registered bead_id field. User
// descriptions remain verbatim. Exact historical suffixes are a migration-only
// fallback when that field is absent; body text never supplies identity.

import { CommandError, EXIT_CODE, DIFF_FIELDS, isEncodableBeadId, type DiffField } from "./contracts.ts";
export { CommandError, EXIT_CODE, DIFF_FIELDS, isEncodableBeadId, type DiffField } from "./contracts.ts";
import type {
  CommandDefinition,
  CommandHandlerContext,
  Exporter,
  ExtensionApi,
  ExtensionModule,
  FlagDefinition,
  ImportExportContext,
  Importer,
  SchemaFieldDefinition,
} from "@unbrained/pm-cli/sdk/authoring";
import { BEADS_TYPES, beadParent, readLinks, readLooseLinks, unsupportedType, withParent, type BeadsLink } from "./links.ts";
import { compareBeadsIdentities } from "./snapshot-schema.ts";
export * from "./snapshot-schema.ts";
import { registerOutgoingCommands } from "./outgoing.ts";
export * from "./outgoing.ts";
import { registerReconcileCommands } from "./reconcile.ts";
export * from "./reconcile.ts";
import { BEADS_NATIVE_FIELDS, registerSidecarCommands } from "./sidecar.ts";
import { closingAfter, closingArgs, closingFields, closingOf, closingText, type Closing } from "./closing.ts";
import { TEXT_FIELDS, afterImport, deletedIds, isDeleted, tagsWithType, textArgs, textFields, typeFromTags, typeTag, unreadFields, withoutDeleted, withoutLinksTo, type Remark, tagList } from "./texts.ts";
export * from "./sidecar.ts";
import { registerTransferCommands } from "./transfer.ts";
export * from "./transfer.ts";
import { assertBeadsParentGraph, BeadsParentRefusal, beadsParentRefusalIssue } from "./parents.ts";
export * from "./parents.ts";
import { registerForecastCommands, assertBeadsDialectImportable, readBeadsProducerContract, BeadsDialectRefusal } from "./forecast.ts";
export * from "./forecast.ts";
import { registerRepairCommands } from "./repair.ts";
export * from "./repair.ts";
import { inspectCompleteListResult, preserveMutationStdinTokenFields, resolveTypeSynonym, suppressHostOutput, listAllItemMetadata, readSettings, assertInitializedTracker, PmCliError, type PmClientFullMutationOptions } from "@unbrained/pm-cli/sdk";
import { beadsMutationAuthor, sourceDependency } from "./mutation.ts";
import { legacyBeadIdentity, reportLegacyBeadIdentities, registerIdentityMigrationCommand } from "./identity.ts";
import { commandsWithPackageTypes, trackerClient, trackerTypes } from "./workspace.ts";
// Top-level SDK runtime import. This fleet once believed extensions could not
// resolve `@unbrained/pm-cli` at runtime and hid SDK access behind inline
// dynamic-import shims laundered through `any`; that premise was disproven (a
// populated node_modules is the only requirement), so the store read below
// imports its binding the same way every other fleet package does.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { spawnPm } from "./running-pm.ts";
import { beadsStatuses } from "./status.ts";



// ---------------------------------------------------------------------------
// Error contract
// ---------------------------------------------------------------------------

// pm's extension command runtime only treats a thrown error as a cleanly
// handled non-zero exit when the error carries a numeric `exitCode` property
// (see @unbrained/pm-cli runCommandHandler). A plain `Error` makes the runtime
// fall through to its "unhandled" path, which RE-INVOKES the command handler a
// second time and exits with a generic code. We mirror the SDK's EXIT_CODE
// values here rather than re-exporting them: EXIT_CODE is part of this
// package's own public surface (imported by tests and downstream tooling), and
// the mirror keeps that surface byte-stable (same three members, same values)
// regardless of how the SDK's constant grows.
/**
 * Extract a human-readable message from an unknown thrown value.
 *
 * Spawn and fs failures surface as `Error` instances, but this package sits at
 * a process boundary where a thrown non-Error (a string from a shell snippet,
 * a rejected non-Error promise) must still render as text rather than
 * "[object Undefined]". Centralized so every call site reports both shapes
 * identically.
 *
 * @param err - The thrown value to render.
 * @returns `err.message` for Error instances, `String(err)` otherwise.
 */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * A workspace read that SUCCEEDED but cannot be trusted as the whole workspace.
 *
 * Distinct from every other read failure, because callers must treat the two
 * differently. "No workspace here" is a legitimate state that optional
 * cross-checks degrade around; "the workspace answered, and the answer is
 * provably partial" is not — degrading around it silently produces a wrong
 * answer computed from a fraction of the data. Callers that catch a read
 * failure to fall back must therefore let this one through.
 */
export class IncompleteWorkspaceReadError extends CommandError {
  constructor(message: string) {
    super(message);
    this.name = "IncompleteWorkspaceReadError";
  }
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

// A "dependency" or "blocker" edge in a Beads record. Beads variants spell these
// a few different ways; we accept all of them on import and emit the canonical
// `dependencies`/`blocked_by` form on export.
/** Accepted Beads JSONL aliases and provider metadata for typed snapshot callers. */
export interface BeadsItem {
  id?: string;
  title?: string;
  name?: string;
  description?: string;
  status?: string;
  type?: string;
  issue_type?: string;
  priority?: number | string;
  tags?: string[];
  labels?: string[];
  assignee?: unknown;
  owner?: unknown;
  parent?: string;
  deadline?: string;
  due_date?: string;
  due_at?: string;
  sprint?: string;
  release?: string;
  created_at?: string;
  updated_at?: string;
  // Closure provenance a source tracker may record on a closed record. Real
  // Beads (`bd`) writes `closed_at` and `close_reason`; foreign variants are
  // accepted (`resolution`, `state_reason`, `completed_at`) so the importer
  // can carry genuine closure evidence through to `pm close` instead of
  // inventing a reason (see beadCloseReason).
  closed_at?: string;
  completed_at?: string;
  close_reason?: string;
  resolution?: string;
  state_reason?: string;
  dependencies?: Array<string | {
    id?: string;
    kind?: string;
    issue_id?: string;
    depends_on_id?: string;
    type?: string;
  }>;
  blocked_by?: string | string[];
  blocks?: string | string[];
  [key: string]: unknown;
}

interface PmDependency {
  id?: string;
  kind?: string;
}

/** Tracker fields consumed by Beads export and snapshot normalization. */
export interface PmItem {
  id?: string;
  title?: string;
  status?: string;
  type?: string;
  priority?: number | string;
  body?: string;
  description?: string;
  tags?: string[];
  assignee?: string;
  parent?: string;
  deadline?: string;
  due_date?: string;
  sprint?: string;
  release?: string;
  created_at?: string;
  updated_at?: string;
  dependencies?: PmDependency[];
  blocked_by?: string;
  bead_id?: string;
  acceptance_criteria?: string;
  estimated_minutes?: number;
  notes?: Remark[];
  comments?: Remark[];
  close_reason?: string;
  completed_at?: string;
  closed_at?: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Read a boolean option honoring both the kebab-case long flag and the
 * camelCase key the runtime normalizes it to (e.g. `--dry-run` -> `dryRun`).
 * Without this, `ctx.options["dry-run"]` is silently `undefined`.
 */
export function readBoolOption(options: Record<string, unknown>, ...keys: string[]): boolean {
  for (const key of keys) {
    if (options[key] !== undefined) return Boolean(options[key]);
  }
  return false;
}

/**
 * Read the first non-empty trimmed string value under any of the given keys.
 *
 * Checks both the raw kebab-case key and the camelCase form the runtime may
 * normalize it to.
 *
 * @param options - The raw option object from the command handler.
 * @param keys - The keys to try, in priority order.
 * @returns The first non-empty trimmed value, or `undefined`.
 */
export function optionString(options: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const k of keys) {
    const v = options[k];
    if (typeof v === "string" && v.trim().length > 0) return v.trim();
  }
  return undefined;
}

/**
 * Resolve the tri-state of `--preserve-ids` / `--no-preserve-ids`.
 * Commander normalizes a `--no-foo` flag to `{ foo: false }`, but depending on
 * runtime it may surface as `preserveIds`, `preserve-ids`, or an explicit
 * `no-preserve-ids: true`. Default is ON (preserve) when nothing was passed.
 */
export function resolvePreserveIds(options: Record<string, unknown>): boolean {
  if (options["no-preserve-ids"] === true || options["noPreserveIds"] === true) return false;
  for (const k of ["preserveIds", "preserve-ids"]) {
    const v = options[k];
    if (v !== undefined) return v !== false && v !== "false" && v !== "0";
  }
  return true;
}

/**
 * Resolve the tri-state of `--workspace` / `--no-workspace` for validate.
 * Same normalization rules as resolvePreserveIds: the runtime may surface
 * `--no-workspace` as `{ workspace: false }`, `noWorkspace: true`, or a
 * literal `no-workspace: true`. Default is ON (cross-check the workspace).
 */
export function resolveWorkspaceCheck(options: Record<string, unknown>): boolean {
  if (options["no-workspace"] === true || options["noWorkspace"] === true) return false;
  for (const k of ["workspace"]) {
    const v = options[k];
    if (v !== undefined) return v !== false && v !== "false" && v !== "0";
  }
  return true;
}

/**
 * Map a raw Beads status string onto a canonical pm status.
 *
 * Accepts common aliases (todo/wip/done/cancelled/…) and falls back to `open`
 * for an unrecognized value so an import never invents a state.
 *
 * @param raw - The status value from a Beads record.
 * @returns The canonical pm status.
 */
export function mapStatus(raw: unknown): string {
  if (raw === undefined || raw === null) return "open";
  const s = textOf(raw).trim().toLowerCase();
  if (!s) return "open";
  const map: Record<string, string> = {
    open: "open", todo: "open", new: "open",
    "in_progress": "in_progress", wip: "in_progress", doing: "in_progress",
    blocked: "blocked", on_hold: "blocked",
    closed: "closed", done: "closed", complete: "closed",
    canceled: "canceled", cancelled: "canceled",
    draft: "draft",
    // Put on ice, claimed by a worker, open for good, and deleted: see withoutDeleted.
    deferred: "blocked", hooked: "in_progress", pinned: "open", tombstone: "canceled",
  };
  return Object.hasOwn(map, s) ? map[s] : "open";
}

/**
 * Inverse of {@link mapStatus} for export: map a pm status back to a stable
 * Beads status string.
 *
 * @param raw - The canonical pm status.
 * @returns The Beads status string.
 */
export function pmStatusToBeads(raw: string | undefined): string {
  switch ((raw || "").trim().toLowerCase()) {
    case "in_progress": return "in_progress";
    case "blocked": return "blocked";
    case "closed": return "closed";
    case "canceled": return "canceled";
    case "draft": return "draft";
    default: return "open";
  }
}

/**
 * Clamp a raw Beads priority onto pm's 0–4 scale.
 *
 * String values go through `parseInt`, which reads the **leading numeric prefix**
 * rather than validating the whole string: `"3abc"` yields `3`, not `undefined`.
 * Only a missing value, or one with no numeric prefix at all, returns
 * `undefined` so the caller can omit `--priority`. Values outside the scale are
 * clamped to its ends rather than rejected, so an out-of-range import still
 * lands somewhere meaningful instead of failing the whole item.
 *
 * @param raw - The priority as a number, or a string whose numeric prefix is read.
 * @returns The clamped priority as a string, or `undefined` when none can be read.
 */
export function mapPriority(raw: number | string | undefined): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const n = typeof raw === "number" ? raw : parseInt(textOf(raw), 10);
  if (isNaN(n)) return undefined;
  return String(Math.min(4, Math.max(0, n)));
}

/** Produce the historical envelope for compatibility fixtures; production writes use bead_id. */
export function encodeBeadId(description: string, beadId: string | undefined): string {
  if (!beadId) return description;
  if (!isEncodableBeadId(beadId)) throw new CommandError(`bead id cannot be persisted: it is ${beadId.length} characters and the legacy marker cannot read it back`, EXIT_CODE.USAGE);
  if (legacyBeadIdentity(description)?.id === beadId) return description;
  const trimmed = description.trim();
  return trimmed ? `${trimmed}\n\n[bead_id: ${beadId}]` : `[bead_id: ${beadId}]`;
}

/** Read authoritative metadata; only absent metadata permits an exact legacy envelope fallback. */
export function decodeBeadId(item: PmItem): string | undefined {
  if (item.bead_id !== undefined) return typeof item.bead_id === "string" && item.bead_id.trim() ? item.bead_id : undefined;
  return legacyBeadIdentity(item.description)?.id;
}

/** Remove only a historical terminal envelope, preserving all other text verbatim. */
export function stripBeadIdMarker(text: string | undefined): string {
  return legacyBeadIdentity(text)?.description ?? text ?? "";
}

/**
 * Beads status spellings that map to a recognized pm status.
 *
 * Used by `beads validate` to flag a record whose status fell back to `open`
 * only because it was unrecognized, versus one that is genuinely `open`.
 */
export const KNOWN_BEADS_STATUSES = new Set<string>([
  "open", "todo", "new",
  "in_progress", "wip", "doing",
  "blocked", "on_hold",
  "closed", "done", "complete",
  "canceled", "cancelled",
  "draft",
  "deferred", "hooked", "pinned", "tombstone",
]);

/**
 * Normalize a raw Beads id into a stable dedup/upsert key.
 *
 * Trims but does NOT lowercase the id: bead ids are case-sensitive, and keying
 * off case-preserving structured identity is what keeps
 * re-import idempotent.
 *
 * @param id - The raw id value from a record.
 * @returns The trimmed id, or `undefined` when blank.
 */
export function normalizeBeadKey(id: unknown): string | undefined {
  if (id === undefined || id === null) return undefined;
  const t = textOf(id).trim();
  return t.length ? t : undefined;
}

/**
 * Turn any JSON value into text without throwing. `String` fails on an object with its own
 * `toString` field and on arrays nested thousands of levels deep.
 */
function textOf(value: unknown): string {
  try { return String(value); }
  catch { return Object.prototype.toString.call(value); }
}

/** Read the title that a row gives, in either spelling and before its type is checked. */
function givenTitle(item: BeadsItem): unknown {
  return [item.title, item.name].find((value: unknown) => value !== undefined && value !== null && value !== "") ?? "";
}

/**
 * Resolve a Beads record's display title from either accepted spelling.
 *
 * The trailing `|| ""` is load-bearing, not stylistic: without it,
 * `String(undefined)` on a record missing both fields would yield the literal
 * string `"undefined"`, and a record reaching the import loop unvalidated
 * would be created under that title instead of an empty one. The fail-fast
 * gate (`assertBeadsImportable`) rejects blank titles using this same helper,
 * so the gate and the import loop cannot drift apart on the definition of a
 * usable title.
 *
 * @param item - The Beads record to read a title from.
 * @returns The trimmed title, or the empty string when both spellings are absent
 * or the title is neither text nor a number.
 */
export function beadTitle(item: BeadsItem): string {
  const title = givenTitle(item);
  return typeof title === "string" || typeof title === "number" ? String(title).trim() : "";
}

/**
 * Flatten the many ways a Beads record can express blocker edges into one list.
 *
 * Reads `dependencies` and `blocked_by`, returning the upstream bead ids that
 * block this item, de-duplicated. The type of a row decides: a parent or a
 * related issue blocks nothing; see {@link readLink}. `blocks` names the
 * opposite direction and is not read here; see {@link unlistedBlocks}.
 *
 * @param item - The Beads record to read edges from.
 * @returns The upstream blocker bead ids.
 */
export function extractBlockerIds(item: BeadsItem): string[] {
  const ids = new Set<string>();
  const push = (v: unknown) => {
    const value = scalarString(v);
    if (value) ids.add(value);
  };
  for (const link of readLinks(item)) if (link.kind === "blocked_by") push(link.id);
  if (Array.isArray(item.blocked_by)) item.blocked_by.forEach(push);
  else push(item.blocked_by);
  return [...ids];
}

/**
 * Resolve the item type from a Beads record.
 *
 * Prefers `issue_type` then `type`, returning `undefined` when neither carries a
 * usable string.
 *
 * @param item - The Beads record to read.
 * @returns The trimmed type, or `undefined`.
 */
function beadType(item: BeadsItem): string | undefined {
  const raw = typeof item.issue_type === "string" && item.issue_type.trim()
    ? item.issue_type
    : typeof item.type === "string" && item.type.trim()
      ? item.type
      : undefined;
  return raw?.trim();
}

function beadLabels(item: BeadsItem): string[] {
  const values = Array.isArray(item.labels) ? item.labels : Array.isArray(item.tags) ? item.tags : [];
  return values.map((tag) => scalarString(tag)).filter((tag): tag is string => Boolean(tag));
}

function scalarString(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const value = textOf(raw).trim();
  return value ? value : undefined;
}

function beadAssignee(item: BeadsItem): string | undefined {
  return scalarString(item.assignee) ?? scalarString(item.owner);
}

// ---------------------------------------------------------------------------
// Timestamp fidelity — preserve bead created_at/updated_at on import
// ---------------------------------------------------------------------------

// The SDK owns canonical timestamps. Source timestamp writes require a public
// import/update API; do not patch item files or rewrite history to emulate it.

/**
 * Validate and normalize an ISO-8601 timestamp.
 *
 * Accepts only well-formed instants so garbage is never written into item front
 * matter. Returns the round-tripped canonical ISO string, or `undefined`.
 *
 * @param raw - The raw timestamp value.
 * @returns The normalized ISO string, or `undefined` when unparseable.
 */
export function normalizeIsoTimestamp(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const t = Date.parse(trimmed);
  if (Number.isNaN(t)) return undefined;
  return new Date(t).toISOString();
}

/** Report unsupported timestamp preservation without touching canonical items or history. */
function reportUnsupportedTimestamps(bead: BeadsItem): void {
  if (!normalizeIsoTimestamp(bead.created_at) && !normalizeIsoTimestamp(bead.updated_at)) return;
  console.error("  timestamp skipped: the pm SDK has no canonical source timestamp import/update API.");
}

/**
 * Resolve the deadline field from a Beads record.
 *
 * Reads `deadline`, then `due_date`, then `due_at`, returning the first
 * non-empty value.
 *
 * @param item - The Beads record to read.
 * @returns The trimmed deadline, or `undefined`.
 */
function beadDeadline(item: BeadsItem): string | undefined {
  const raw = typeof item.deadline === "string" && item.deadline.trim()
    ? item.deadline
    : typeof item.due_date === "string" && item.due_date.trim()
      ? item.due_date
      : typeof item.due_at === "string" && item.due_at.trim()
        ? item.due_at
        : undefined;
  return raw?.trim();
}

/**
 * Append the planning-related pm CLI args derived from a Beads record.
 *
 * Adds present planning values; replacement updates explicitly unset empty
 * optional values and parents while preserving omitted fields.
 *
 * @param args - The argv array being built (mutated).
 * @param item - The Beads record to source values from.
 * @param replace - Whether explicit empty values clear existing receiver fields.
 */
function appendPlanningArgs(args: string[], item: BeadsItem, replace = false): void {
  const slots = [
    { name: "deadline", aliases: ["deadline", "due_date", "due_at"], value: beadDeadline(item) },
    { name: "assignee", aliases: ["assignee", "owner"], value: beadAssignee(item) },
    { name: "sprint", aliases: ["sprint"], value: scalarString(item.sprint) },
    { name: "release", aliases: ["release"], value: scalarString(item.release) },
  ];
  for (const slot of slots) {
    if (slot.value) args.push(`--${slot.name}`, slot.value);
    else if (replace && slot.aliases.some(alias => typeof item[alias] === "string")) args.push("--unset", slot.name);
  }
  // Taking a parent away closes no cycle, so it is part of the update of the record. Parents are set in pass 2.
  if (replace && typeof item.parent === "string" && !item.parent.trim()) args.push("--unset", "parent");
}

function resolveParentId(parent: unknown, beadToPm: Map<string, string>): string | undefined {
  if (typeof parent !== "string" || !parent.trim()) return undefined;
  return beadToPm.get(parent.trim());
}

// ---------------------------------------------------------------------------
// Row filters — selectively import/export a subset by status or type
// ---------------------------------------------------------------------------

/**
 * A status/type filter narrowing which records an import or export touches.
 *
 * An unset dimension means “no constraint on that dimension”; an empty filter
 * selects everything.
 */
export interface RowFilter {
  /** Lower-cased mapped pm statuses to keep (undefined = any). */
  statuses?: Set<string>;
  /** Lower-cased item types to keep (undefined = any). */
  types?: Set<string>;
}

/** Split a comma-separated filter value into lower-cased, trimmed, non-empty entries.
 * Returns `undefined` for an unset or empty value, which means "no constraint". */
function parseFilterCsv(raw: string | undefined): Set<string> | undefined {
  if (!raw) return undefined;
  const parts = raw
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter((p) => p.length > 0);
  return parts.length ? new Set(parts) : undefined;
}

/** Does a bead pass the import filter? Status is compared against the MAPPED pm
 * status (so `--filter-status closed` matches beads whose `done`/`complete`
 * status maps to `closed`); type is compared case-insensitively against the
 * effective type (override or the bead's own type, default Task). An item that
 * fails either dimension is out; a filter with no constraints lets everything through. */
export function beadPassesFilter(
  bead: BeadsItem,
  typeOverride: string | undefined,
  filter: RowFilter,
): boolean {
  if (filter.statuses) {
    const status = mapStatus(bead.status);
    if (!filter.statuses.has(status.toLowerCase())) return false;
  }
  if (filter.types) {
    const type = (typeOverride || beadType(bead) || "Task").toLowerCase();
    if (!filter.types.has(type)) return false;
  }
  return true;
}

/** Does a pm item pass the export filter? Status compared against the BEADS form
 * (the value the exporter emits) so the flag is symmetric with import. Type
 * defaults to Task, as the exporter does. */
export function pmItemPassesFilter(item: PmItem, filter: RowFilter): boolean {
  if (filter.statuses) {
    const status = pmStatusToBeads(item.status).toLowerCase();
    if (!filter.statuses.has(status)) return false;
  }
  if (filter.types) {
    const type = (typeFromTags(item.tags ?? []).type ?? (item.type || "Task")).toLowerCase();
    if (!filter.types.has(type)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Validate core — structural checks over a Beads JSONL file
// ---------------------------------------------------------------------------

/** One finding of the structural validator. `line` is 1-based, or 0 for a finding about
 * the whole file; `severity` decides the exit: errors fail the file, warnings do not. */
export interface ValidationIssue {
  line: number; // 1-based line number, or 0 for file-level issues
  severity: "error" | "warning";
  code: string;
  message: string;
}

/** The validator's complete result over one file. `records` counts the parsed lines;
 * `valid` is false as soon as one error-severity issue exists, whatever the warnings. */
export interface ValidationReport {
  file?: string;
  records: number;
  valid: boolean; // false when any "error"-severity issue is present
  issues: ValidationIssue[];
}

/**
 * Detect directed cycles in the in-file "blocked-by" dependency graph.
 *
 * `adj` maps a bead id to the ids it is blocked by (each edge points at the
 * blocker). A directed cycle is a circular dependency — a deadlock that the
 * real `bd` tooling rejects and that produces an unschedulable graph once
 * imported into pm. Only in-file ids should be present in `adj` (cross-workspace
 * / dangling references are handled separately), so this never false-positives
 * on edges that leave the file.
 *
 * Returns one representative ordered path per distinct cycle (deduped by member
 * set), closed back to its start for readability, e.g. `["a","b","a"]`. A
 * self-dependency (`a` blocked by `a`) is reported as `["a","a"]`.
 */
export function detectDependencyCycles(adj: Map<string, string[]>): string[][] {
  const cycles: string[][] = [];
  const seenCycleKeys = new Set<string>();
  // 0 = unvisited, 1 = on the current DFS stack (gray), 2 = done (black)
  const color = new Map<string, 0 | 1 | 2>();

  for (const start of adj.keys()) {
    if ((color.get(start) ?? 0) !== 0) continue;

    // Use explicit frames instead of recursive DFS so agent-generated graphs
    // with tens of thousands of dependencies cannot exhaust the JS call stack.
    const path: string[] = [start];
    const pathIndex = new Map<string, number>([[start, 0]]);
    // start comes from adj.keys(), so its neighbor list always exists.
    const frames: Array<{ node: string; neighbors: string[]; nextIndex: number }> = [
      { node: start, neighbors: adj.get(start)!, nextIndex: 0 },
    ];
    color.set(start, 1);

    while (frames.length > 0) {
      const frame = frames[frames.length - 1];
      if (frame.nextIndex >= frame.neighbors.length) {
        frames.pop();
        const completed = path.pop()!;
        pathIndex.delete(completed);
        color.set(frame.node, 2);
        continue;
      }

      const next = frame.neighbors[frame.nextIndex++];
      const nextColor = color.get(next) ?? 0;
      if (nextColor === 1) {
        const idx = pathIndex.get(next);
        if (idx !== undefined) {
          const cycle = path.slice(idx);
          const key = [...cycle].sort(compareBeadsIdentities).join("\u001f");
          if (!seenCycleKeys.has(key)) {
            seenCycleKeys.add(key);
            cycles.push([...cycle, next]);
          }
        }
        continue;
      }

      if (nextColor === 0) {
        color.set(next, 1);
        pathIndex.set(next, path.length);
        path.push(next);
        frames.push({ node: next, neighbors: adj.get(next) ?? [], nextIndex: 0 });
      }
    }
  }
  return cycles;
}

/**
 * Report `blocks` edges that the import would lose.
 *
 * The import stores an edge on the blocked item, from its `dependencies` or `blocked_by`.
 * Every imported row of the blocked item must list the edge, because the options decide which row wins.
 *
 * @param rows - The parsed rows with their line numbers.
 * @param imports - Tells whether the import writes a row.
 * @returns One error for each edge that would be lost.
 */
function unlistedBlocks(rows: Array<{ line: number; item: BeadsItem }>, imports: (item: BeadsItem) => boolean): ValidationIssue[] {
  const byId = new Map<string | undefined, BeadsItem[]>();
  for (const { item } of rows) {
    const id = normalizeBeadKey(item.id);
    const same = byId.get(id) ?? [];
    same.push(item);
    byId.set(id, same);
  }
  // A row without an id that is not imported either names nothing that could be linked.
  return rows.filter(({ item }) => imports(item) || normalizeBeadKey(item.id)).flatMap(({ line, item }) => {
    const id = normalizeBeadKey(item.id);
    const lost = (blocked: string | undefined) => blocked !== undefined &&
      (byId.get(blocked)?.some(row => imports(row) && !(id && extractBlockerIds(row).includes(id))) ?? imports(item));
    return [item.blocks].flat().map(normalizeBeadKey).filter(lost)
      .map(blocked => ({ line, severity: "error" as const, code: "unsupported_blocks",
        message: `"blocks" is not imported from this row; list ${id ? `"${id}"` : "its id"} in "blocked_by" of "${blocked}"` }));
  });
}

/**
 * Structurally validate the raw text of a Beads JSONL file.
 *
 * Pure (no I/O) so it can be unit-tested directly. Errors (nonzero exit):
 * invalid JSON, missing required `title`, dangling dependency references
 * (an edge that names a bead id not defined in the file). Warnings (exit 0):
 * unknown status strings, duplicate ids.
 *
 * When `workspaceBeadIds` is supplied (the bead ids already present in the
 * current pm workspace, recovered from structured identity or a legacy suffix,
 * and the pm ids of its items),
 * dangling references are cross-checked against the workspace: an edge that is
 * not defined in the file BUT exists in the workspace is downgraded from an
 * error to a `cross_workspace_dependency` warning (it resolves at import time),
 * while an edge present in neither stays a hard `dangling_dependency` error.
 * Omit the set to keep the original file-only behavior.
 */
export function validateBeadsText(
  text: string,
  file?: string,
  workspaceBeadIds?: Set<string>,
  imports?: (item: BeadsItem) => boolean,
): ValidationReport {
  const issues: ValidationIssue[] = [];
  const lines = text.split("\n");
  const everyRow: Array<{ line: number; item: BeadsItem }> = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim()) continue; // blank lines are allowed/ignored
    let obj: unknown;
    try {
      obj = JSON.parse(raw);
    } catch {
      issues.push({ line: i + 1, severity: "error", code: "invalid_json", message: "line is not valid JSON" });
      continue;
    }
    if (obj === null || typeof obj !== "object" || Array.isArray(obj)) {
      issues.push({ line: i + 1, severity: "error", code: "not_object", message: "line is not a JSON object" });
      continue;
    }
    everyRow.push({ line: i + 1, item: obj as BeadsItem });
  }

  // A deleted issue has no title rule, no links and no part in a circle.
  const gone = deletedIds(everyRow.map(({ item }) => item));
  const parsed = everyRow.filter(({ item }) => !isDeleted(item)).map(({ line, item }) => ({ line, item: withoutLinksTo(gone, item) }));

  // Collect known ids for dangling-reference detection.
  const knownIds = new Set<string>();
  const seenIds = new Map<string, number>();
  for (const { line, item } of parsed) {
    const id = normalizeBeadKey(item.id);
    if (id) {
      if (seenIds.has(id)) {
        issues.push({
          line,
          severity: "warning",
          code: "duplicate_id",
          message: `duplicate id "${id}" (first seen on line ${seenIds.get(id)})`,
        });
      } else {
        seenIds.set(id, line);
      }
      knownIds.add(id);
    }
  }

  for (const { line, item } of parsed) {
    const title = beadTitle(item);
    if (!title) {
      const wrongType = typeof givenTitle(item) !== "string";
      issues.push({ line, severity: "error", code: "missing_title",
        message: wrongType ? "title must be text or a number" : "missing required field: title" });
    }
    if (typeof item.status === "string" && item.status.trim() &&
        !KNOWN_BEADS_STATUSES.has(item.status.trim().toLowerCase())) {
      issues.push({
        line,
        severity: "warning",
        code: "unknown_status",
        message: `unknown status "${item.status}" (will map to "open")`,
      });
    }
    for (const blockerId of extractBlockerIds(item)) {
      if (knownIds.has(blockerId)) continue;
      if (workspaceBeadIds?.has(blockerId)) {
        // Not in this file, but the dependency already exists in the workspace
        // (a prior import). It will resolve — flag informationally, do not fail.
        issues.push({
          line,
          severity: "warning",
          code: "cross_workspace_dependency",
          message: `dependency "${blockerId}" is not in this file but exists in the workspace`,
        });
      } else {
        issues.push({
          line,
          severity: "error",
          code: "dangling_dependency",
          message: workspaceBeadIds
            ? `dependency references bead id "${blockerId}" not found in file or workspace`
            : `dependency references unknown bead id "${blockerId}"`,
        });
      }
    }
  }

  for (const { line, item } of parsed) {
    for (const row of Array.isArray(item.dependencies) ? item.dependencies : []) {
      const type = unsupportedType(row);
      if (type !== undefined) issues.push({ line, severity: "warning", code: "unsupported_link", message: `a dependency of the type "${type}" has no counterpart in pm and is not imported` });
    }
    for (const link of readLooseLinks(item)) {
      if (knownIds.has(link.id) || workspaceBeadIds?.has(link.id)) continue;
      issues.push({ line, severity: "warning", code: "dangling_link", message: `the link to unknown bead id "${link.id}" is not imported` });
    }
  }

  // Circular-dependency detection over the in-file "blocked-by" graph. Build
  // adjacency from each item's id to the blockers that are also defined in this
  // file (cross-workspace / dangling blockers were reported above and are
  // excluded here, so a cycle can only be a genuine in-file deadlock). Reported
  // at the line of the cycle's entry id for locality.
  const idToLine = new Map<string, number>(seenIds);
  const adjacency = new Map<string, string[]>();
  for (const { item } of parsed) {
    const id = normalizeBeadKey(item.id);
    if (!id) continue;
    const blockers = extractBlockerIds(item).filter((b) => knownIds.has(b));
    const existing = adjacency.get(id);
    if (existing) existing.push(...blockers);
    else adjacency.set(id, [...blockers]);
  }
  for (const cycle of detectDependencyCycles(adjacency)) {
    const entry = cycle[0];
    issues.push({
      // Every entry of a cycle has blockers, so it comes from a record of this file.
      line: idToLine.get(entry)!,
      severity: "error",
      code: "dependency_cycle",
      message: `circular dependency: ${cycle.join(" → ")}`,
    });
  }

  // Only an import loses these edges. Snapshots keep the field.
  if (imports) issues.push(...unlistedBlocks(parsed, imports));

  const valid = !issues.some((iss) => iss.severity === "error");
  const report: ValidationReport = { records: everyRow.length, valid, issues };
  if (file) report.file = file;
  return report;
}

// Collect the bead ids already present in the current pm workspace, keyed off
// the same `[bead_id: <id>]` provenance marker the importer writes. Used by
// `beads validate` to cross-check dependency references against the workspace.
//
// Prefers the SDK item-store (`listAllItemMetadata`) per the SDK contract and
// falls back to spawning canonical `pm list --all` (the exporter data path)
// when the store read fails. Either way a failure degrades to "no workspace
// data" so validation still runs.
//
// Project structured metadata without treating invalid present fields as absent.
/**
 * Project SDK item metadata onto the minimal {@link PmItem} shape the bead-id
 * cross-check reads.
 *
 * `bead_id`/`body` arrive via the ItemMetadata index signature as `unknown`,
 * so they are narrowed with typeof guards rather than trusted blindly; a
 * non-string value remains present as an invalid identity and cannot enable legacy fallback.
 *
 * @param metas - Metadata rows returned by the SDK item store.
 * @returns One narrowed item per row.
 */
export function metadataToPmItems(
  metas: Array<{ id?: string; bead_id?: unknown; description?: unknown; body?: unknown }>,
): PmItem[] {
  return metas.map((meta) => ({
    ...(meta.id === undefined ? {} : { id: meta.id }),
    bead_id: meta.bead_id === undefined ? undefined : typeof meta.bead_id === "string" ? meta.bead_id : "",
    description: typeof meta.description === "string" ? meta.description : undefined,
    body: typeof meta.body === "string" ? meta.body : undefined,
  }));
}

/**
 * Name why a spawned `pm` child failed, preferring the most specific signal.
 *
 * A spawn error (the child never started) outranks captured stderr, which
 * outranks a bare exit status — the last being the only signal a killed child
 * leaves.
 *
 * @param repair - The finished spawn result to summarize.
 * @returns The most specific failure message available.
 */
export function describeRepairFailure(repair: {
  error?: Error | null;
  stderr?: string | null;
  status: number | null;
}): string {
  return repair.error?.message || repair.stderr?.trim() || `exit ${repair.status ?? "unknown"}`;
}

/** Collect the ids by which a file can name the items already in a workspace: Beads ids and pm ids. Returns `undefined` only when
 * the path holds no tracker, which is the one case where the cross-check is skipped; a
 * tracker that exists but cannot be read falls back to the CLI read and, if that fails
 * too, throws rather than passing an empty set off as the workspace. */
async function readWorkspaceBeadIds(pmRoot: string): Promise<Set<string> | undefined> {
  let items: PmItem[] | undefined;
  try {
    // Without the workspace settings the SDK reads only the built-in item types.
    const settings = await readSettings(pmRoot);
    items = metadataToPmItems(await listAllItemMetadata(pmRoot, settings.item_format,
      trackerTypes(settings).type_to_folder, undefined, settings.schema));
  } catch {
    /* SDK store read failed — fall back to the CLI read path below. */
  }
  if (items === undefined) {
    // The SDK read failed. Absence is the ONE case that legitimately degrades --
    // the cross-check is optional and a caller may point at a path with no
    // tracker, which is exactly what `listAllItemMetadata` throws for ("Tracker
    // root does not exist"). Testing that here rather than inferring it from the
    // failure is what separates it from every other cause.
    if (!existsSync(pmRoot)) return undefined;
    // The workspace is there and the SDK could not read it, so fall back to the
    // CLI. Deliberately NOT wrapped in a catch: an ENOBUFS overrun on a large
    // workspace, a nonzero exit, malformed JSON and a truncated envelope are all
    // failures to read a workspace that EXISTS, and swallowing any of them left
    // the cross-check with an empty set. Validation then reported a dependency
    // that DOES exist as `dangling_dependency`, so the import gate rejected a
    // valid file and blamed the operator's input for a read failure they were
    // never told about.
    items = readPmItems(pmRoot);
  }
  reportLegacyBeadIdentities(items);
  const ids = new Set<string>();
  for (const item of items) {
    const beadId = normalizeBeadKey(decodeBeadId(item));
    if (beadId) ids.add(beadId);
    // An export names an item of this project by its pm id, and the import links to it by that id too.
    if (item.id) ids.add(item.id);
  }
  return ids;
}

/** Write the human validation diagnostics and signal a structural failure after printing. */
function printValidationReport(report: ValidationReport, validateOnly: boolean): void {
  const errors = report.issues.filter((i) => i.severity === "error").length;
  if (report.issues.length === 0) {
    console.error(`OK${validateOnly ? " (validate-only)" : ""}: ${report.records} record(s), no issues.`);
  } else {
    for (const iss of report.issues) {
      console.error(`  ${iss.severity.toUpperCase()} [${iss.code}] ${validateOnly && !iss.line ? "file" : `line ${iss.line}`}: ${iss.message}`);
    }
    const warns = report.issues.length - errors;
    console.error(`${report.records} record(s): ${errors} error(s), ${warns} warning(s).`);
  }

  // Nonzero exit when structurally invalid (errors present). Warnings alone
  // keep a zero exit so a clean-but-imperfect file still passes CI gates.
  if (!report.valid) {
    throw new CommandError(
      `Validation failed: ${errors} structural error(s).`,
      EXIT_CODE.GENERIC_FAILURE,
    );
  }
}

/** Run `pm beads validate <file>`. In JSON mode the report is returned and an invalid file
 * only sets the exit code, so the structured report still reaches the caller; otherwise
 * the report is printed and an invalid file throws. */
async function runValidate(
  filePath: string | undefined,
  opts: { json: boolean; workspace: boolean; pmRoot?: string },
) {
  if (!filePath) {
    throw new CommandError("Usage: pm beads validate <file> [--json] [--no-workspace]", EXIT_CODE.USAGE);
  }
  const report = await readAndValidateBeads(filePath, opts.workspace ? opts.pmRoot : undefined);
  if (opts.json) {
    // In JSON mode, return the report so the runtime serializes it (and it is
    // not discarded the way a thrown error would discard handler stdout). The
    // report carries `valid: false`; signal a nonzero process exit without
    // throwing so the structured report still reaches the caller.
    if (!report.valid) process.exitCode = EXIT_CODE.GENERIC_FAILURE;
    return report;
  }

  printValidationReport(report, false);
  return report;
}

// ---------------------------------------------------------------------------
// Import core — shared by the legacy command and the native importer
// ---------------------------------------------------------------------------

// How an `--upsert` import handles a bead whose id already maps to an existing
// pm item (a duplicate). Only consulted when `--upsert` is on.
//   update — replace the matched item in place (the original --upsert behavior)
//   skip   — leave the existing item untouched and move on (no create, no update)
//   fail   — abort the import with a nonzero exit on the first duplicate
/** How an `--upsert` import handles a bead whose id already maps to an existing
 * pm item (a duplicate). Only consulted when `--upsert` is on.
 *   update — replace the matched item in place (the original --upsert behavior)
 *   skip   — leave the existing item untouched and move on (no create, no update)
 *   fail   — abort the import with a nonzero exit on the first duplicate */
export type MergeStrategy = "update" | "skip" | "fail";

/**
 * The recognized `--merge-strategy` values, in display order.
 *
 * Each controls how an `--upsert` import handles a bead whose id already maps to
 * an existing pm item: `update` (replace in place), `skip` (leave untouched),
 * or `fail` (abort on the first duplicate).
 */
export const MERGE_STRATEGIES: readonly MergeStrategy[] = ["update", "skip", "fail"];

interface ImportOptions {
  author: string;
  dryRun: boolean;
  validateOnly: boolean;
  preserveIds: boolean;
  preserveTimestamps: boolean;
  upsert: boolean;
  mergeStrategy: MergeStrategy;
  batchSize?: number;
  dialect?: string;
  typeOverride?: string;
  priorityOverride?: string;
  tagsOverride?: string;
  filter: RowFilter;
}

/** Validate the effective parent graph, combining explicit source edits with receiver relationships before any write. */
function assertImportParentGraph(records: BeadsItem[], items: PmItem[], existing: Map<string, ExistingBeadItem>, legacy: ReadonlySet<string | undefined>, opts: ImportOptions): void {
  if (!records.some(row => row.parent !== undefined && row.parent !== null)) return;
  const tokens = new Map(items.map((item, index) => [item.id!, `existing${index}`]));
  const identities = new Map<string, string>();
  const parents = new Map<string, string | undefined>();
  for (const item of items) {
    const token = tokens.get(item.id!)!;
    identities.set(item.id!, token);
    parents.set(token, item.parent ? tokens.get(item.parent) : undefined);
  }
  // Input references are external first; native fallback cannot overwrite an external alias.
  for (const [external, item] of buildBeadIndex(items)) identities.set(external, tokens.get(item.pmId)!);
  const targets = new Map([...existing].map(([id, item]) => [id, tokens.get(item.pmId)!]));
  const itemsById = new Map(items.map(item => [item.id, item])), waiting = new Set([...legacy].map(id => tokens.get(id!)));
  const edits: Array<{ token: string; row: BeadsItem; create: boolean }> = [];
  for (const [index, row] of records.entries()) {
    if (!beadPassesFilter(row, opts.typeOverride, opts.filter)) continue;
    const id = opts.preserveIds ? normalizeBeadKey(row.id) : undefined;
    const matched = opts.upsert && id ? matchRecord(row, targets, itemsById, item => tokens.get(item.id!)!) : undefined;
    if (matched && (opts.mergeStrategy === "skip" || waiting.has(matched))) continue;
    const token = matched ?? `incoming${index}`;
    if (id) { identities.set(id, token); if (!matched) targets.set(id, token); }
    edits.push({ token, row, create: !matched });
  }
  const changed = new Set<string>();
  for (const { token, row, create } of edits) {
    if (!create && (row.parent === undefined || row.parent === null)) continue;
    const parent = normalizeBeadKey(row.parent);
    if (parent && !identities.has(parent)) throw new BeadsParentRefusal();
    parents.set(token, parent ? identities.get(parent) : undefined); changed.add(token);
  }
  // Inspect only changed ancestry: unrelated foreign tracker records are not this import's to repair.
  const reachable = new Set<string>(), pending = [...changed];
  for (let index = 0; index < pending.length; index++) {
    const token = pending[index]; if (reachable.has(token)) continue;
    reachable.add(token); const parent = parents.get(token); if (parent) pending.push(parent);
  }
  assertBeadsParentGraph([...reachable].map(id => ({ id, parent: parents.get(id) })));
}

/**
 * Read a file as UTF-8 text, mapping failures to a {@link CommandError}.
 *
 * A missing file (ENOENT) yields a NOT_FOUND exit code; any other read failure
 * yields GENERIC_FAILURE, so the caller gets a semantic exit rather than a bare
 * thrown Error.
 *
 * @param absolutePath - Absolute path to the file.
 * @returns The file contents.
 */
function readFileOrThrow(absolutePath: string): string {
  try {
    return readFileSync(absolutePath, "utf-8");
  } catch (err: unknown) {
    const msg = errorMessage(err);
    const code = typeof (err as NodeJS.ErrnoException)?.code === "string" ? (err as NodeJS.ErrnoException).code : "";
    const exitCode = code === "ENOENT" ? EXIT_CODE.NOT_FOUND : EXIT_CODE.GENERIC_FAILURE;
    throw new CommandError(`Failed to read file: ${msg}`, exitCode);
  }
}

/**
 * Detect pm's "Invalid type value" rejection in `pm update` stderr. `pm create`
 * resolves synonym types (bug -> Issue, story -> Feature, ...) through a fallback
 * table but `pm update` validates strictly; the upsert path uses this to retry an
 * update without `--type` instead of failing the record. Exported for tests.
 */
export function isInvalidTypeValueError(stderr: string | null | undefined): boolean {
  if (!stderr) return false;
  return stderr.includes("invalid_argument_value") && stderr.includes("Invalid type value");
}

// ---------------------------------------------------------------------------
// Terminal-status closure — route `closed` transitions through `pm close`
// ---------------------------------------------------------------------------

// pm-cli >= 2026.8.3 enforces governance.require_close_reason on EVERY
// programmatic transition into `closed`: both `pm create --status closed` and
// `pm update <id> --status closed` are hard close_reason_required errors (the
// 2026.7.29 auto-route-to-close bypass, which invented the reason "Closed via
// pm update", is gone). The import paths below therefore never send a mapped
// `closed` status to create/update; they create/update the item in a
// non-terminal state and then close it via `pm close --reason`, carrying the
// source record's own closure evidence. `canceled` is not gated by the policy
// and keeps flowing through create/update --status unchanged.

/** The reason and the day that a record names, in the fields of Beads or in the foreign spellings. */
function namedClosing(bead: BeadsItem): Closing {
  return {
    close_reason: closingText(bead.close_reason) ?? closingText(bead.resolution) ?? closingText(bead.state_reason),
    completed_at: normalizeIsoTimestamp(bead.closed_at ?? bead.completed_at),
  };
}

/**
 * Derive the `pm close --reason` text for an imported bead whose mapped status
 * is `closed`. The reason must be real provenance, never invented closure
 * evidence: prefer the source record's own closure fields (`close_reason`,
 * then the foreign `resolution` / `state_reason` spellings); only when the
 * source genuinely recorded none, state the import provenance factually
 * ("Imported from Beads record <id> (source status: <raw>)"), naming the
 * source status exactly as the file carried it (e.g. `done`, `complete`).
 */
export function beadCloseReason(bead: BeadsItem, beadId: string | undefined): string {
  const own = namedClosing(bead).close_reason;
  if (own) return own;
  const source = beadId ?? scalarString(bead.title) ?? scalarString(bead.name);
  const which = source ? ` record ${source}` : "";
  const status = scalarString(bead.status) ?? "closed";
  return `Imported from Beads${which} (source status: ${status})`;
}

/**
 * Close an item the import just created or updated, via `pm close` — the only
 * sanctioned terminal transition under governance.require_close_reason. The
 * reason comes from {@link beadCloseReason}; when the source record carries a
 * completion timestamp (`closed_at`, or the foreign `completed_at` spelling),
 * it is passed as `--completed-at` so the imported item keeps its real
 * completion time instead of the import time. Throws on failure so the caller
 * counts the record as failed exactly like a failed create/update.
 */
async function closeImportedItem(
  pmRoot: string,
  pmId: string,
  bead: BeadsItem,
  beadId: string | undefined,
  author: string,
): Promise<void> {
  const closeArgs = [
    "--path", pmRoot,
    "--json",
    "close", pmId,
    "--no-extensions",
    "--author", author,
    "--reason", beadCloseReason(bead, beadId),
  ];
  const { completed_at: completedAt } = namedClosing(bead);
  if (completedAt) closeArgs.push("--completed-at", completedAt);
  const close = await mutateImportedItem(closeArgs, pmRoot, undefined, author);
  if (close.status !== 0) {
    throw new Error(failureText(close, "pm close failed"));
  }
}

/**
 * A parsed Beads JSONL record as produced by `parseBeadsFile`. Malformed lines
 * are not dropped at parse time: they are substituted with an `__invalid`
 * sentinel so the import loop can count them as skipped (and report the same
 * record total the validator does) instead of silently shrinking the file.
 * The marker lives on the record type itself so the import filter can narrow
 * on it directly instead of casting through `any`.
 */
type ParsedBeadsRecord = BeadsItem & { __invalid?: boolean };

/**
 * Parse a Beads JSONL file into records, preserving malformed lines.
 *
 * Each non-blank line is JSON-parsed; an unparseable line is substituted with an
 * `{ __invalid: true }` sentinel rather than dropped, so the import loop can
 * count it as skipped and report the same record total the validator does.
 *
 * @param filePath - Path to the JSONL file (resolved to absolute).
 * @returns The parsed records, including `__invalid` sentinels.
 *
 * The fail-fast gate (`assertBeadsImportable`) rejects any file with an
 * invalid line before this parser runs, so the sentinel path is unreachable
 * through the CLI import command; the export exists so tests can drive the
 * parser's defensive behavior directly instead of leaving it dead and
 * uncovered.
 */
export function parseBeadsFile(filePath: string): ParsedBeadsRecord[] {
  return parseBeadsText(readFileOrThrow(resolve(filePath)));
}
/**
 * Parse the exact source text already validated by the importer, retaining legacy defensive sentinels.
 * With `parents`, a row of the type `parent-child` gives its record the field `parent`.
 */
export function parseBeadsText(raw: string, parents = true): ParsedBeadsRecord[] {
  const lines = raw.split("\n").filter((l) => l.trim());
  const items: ParsedBeadsRecord[] = [];
  for (let i = 0; i < lines.length; i++) {
    try {
      const record = JSON.parse(lines[i]) as ParsedBeadsRecord;
      items.push(parents ? withParent(record) : record);
    } catch {
      console.error(`Line ${i + 1}: invalid JSON — skipping`);
      items.push({ __invalid: true });
    }
  }
  return items;
}

/**
 * An existing pm item the upsert path may target, keyed by its bead id.
 *
 * Carries the current status so an update can omit `--status` when it is
 * unchanged — re-sending a terminal status is rejected by the host.
 */
export interface ExistingBeadItem {
  /** The pm item id matched to the bead. */
  pmId: string;
  /** The item's current pm status, so the update can skip a no-op status write. */
  status?: string;
  /** Whether it is an item of the project that has no Beads id, found by its pm id. */
  own?: true;
}

// Build a bead-id → existing-item index from the current workspace so an
// `--upsert` import can update matched items instead of creating duplicates.
// Keys off registered metadata, with the exact legacy-envelope migration fallback.
/** Build a bead-id → existing-item index from the current workspace so an
 * `--upsert` import can update matched items instead of creating duplicates.
 * Keys off registered metadata, with the exact legacy-envelope migration fallback.
 * When two items share a bead id, the first one wins as the upsert target. */
export function buildBeadIndex(items: PmItem[]): Map<string, ExistingBeadItem> {
  const index = new Map<string, ExistingBeadItem>();
  for (const item of items) {
    if (!item.id) continue;
    const beadId = decodeBeadId(item);
    const key = normalizeBeadKey(beadId);
    // First write wins so the oldest matching item is the stable upsert target.
    if (key && !index.has(key)) index.set(key, { pmId: item.id, status: item.status });
  }
  return index;
}

/**
 * Find the item that a record updates.
 *
 * An item without a Beads id leaves the project under its pm id. Another project
 * can have the same id by chance, so the time of creation decides: a record with
 * the time of the own item is that item, also when an imported item has the id as
 * its Beads id. A record with another time is never the own item, and one without
 * a time is it only when no imported item has the id.
 *
 * @param byBeadId - What is known under each Beads id, from the project and from earlier records.
 * @param items - The items of the project by their pm id.
 * @param own - Makes the answer for an item of the project.
 */
function matchRecord<T>(record: BeadsItem, byBeadId: ReadonlyMap<string, T>, items: ReadonlyMap<string | undefined, PmItem>, own: (item: PmItem) => T): T | undefined {
  const id = normalizeBeadKey(record.id);
  if (id === undefined) return undefined;
  const item = items.get(id);
  const native = item !== undefined && decodeBeadId(item) === undefined ? item : undefined;
  if (!record.created_at) return byBeadId.get(id) ?? (native && own(native));
  return native && Date.parse(record.created_at) === Date.parse(String(native.created_at)) ? own(native) : byBeadId.get(id);
}

// Read a Beads JSONL file and run the structural validator over it,
// cross-checking dependency edges against the workspace when a pm root is
// supplied. Returns the full ValidationReport (does NOT throw on errors) so
// both the fail-fast import gate and `--validate-only` can share it.
/** Read a Beads JSONL file and run the structural validator over it,
 * cross-checking dependency edges against the workspace when a pm root is
 * supplied. Returns the full ValidationReport (does NOT throw on errors) so
 * both the fail-fast import gate and `--validate-only` can share it. */
export async function readAndValidateBeads(filePath: string, pmRoot?: string): Promise<ValidationReport> {
  const absolutePath = resolve(filePath);
  return validateBeadsImportText(readFileOrThrow(absolutePath), pmRoot, absolutePath);
}
/** Validate one immutable source string for imports and previews, including the same parent and workspace rules. */
export async function validateBeadsImportText(
  raw: string,
  pmRoot?: string,
  file?: string,
  imports: (item: BeadsItem) => boolean = () => true,
): Promise<ValidationReport> {
  return (await inspectBeadsImportText(raw, pmRoot, file, imports)).report;
}

/** Keep the complete tracker rows read for parent validation available to import planning. */
async function inspectBeadsImportText(
  raw: string,
  pmRoot: string | undefined,
  file: string | undefined,
  imports: (item: BeadsItem) => boolean,
): Promise<{ report: ValidationReport; workspaceItems?: PmItem[] }> {
  // Cross-check dependency edges against bead ids already in the workspace so
  // a reference that resolves at import time (a prior import) stays a warning,
  // not a hard error — same semantics as `pm beads validate`.
  // No catch here on purpose. readWorkspaceBeadIds already returns `undefined`
  // for the one case that legitimately degrades (no workspace at the path), so a
  // throw that reaches here is a real failure to read a workspace that exists.
  // Swallowing it would feed the import gate an empty cross-check set and reject
  // a valid file with a false `dangling_dependency`.
  const workspaceBeadIds = pmRoot ? await readWorkspaceBeadIds(pmRoot) : undefined;

  const report = validateBeadsText(raw, file, workspaceBeadIds, imports);
  let workspaceItems: PmItem[] | undefined;
  // A lost edge says nothing about the parents, so both are reported together.
  if (report.issues.every(issue => issue.severity !== "error" || issue.code === "unsupported_blocks")) {
    const rows = raw.split("\n").filter(line => line.trim()).map(line => withParent(JSON.parse(line) as BeadsItem));
    const live = withoutDeleted(rows);
    const parentIds = new Set(workspaceBeadIds);
    if (pmRoot && live.some(row => row.parent !== undefined) && existsSync(pmRoot)) {
      workspaceItems = await readInitializedWorkspaceItems(pmRoot);
      for (const item of workspaceItems ?? []) parentIds.add(item.id!);
    }
    try { assertBeadsParentGraph(live, parentIds); }
    catch (error) {
      report.valid = false; report.issues.push({ line: 0, severity: "error", ...beadsParentRefusalIssue(error) });
    }
  }
  return { report, workspaceItems };
}

// Fail-fast import gate: structurally validate the whole file (same rules as
// `pm beads validate`, including the workspace cross-check for dependency
// edges) and throw a CommandError BEFORE the import core writes anything.
// Lives in the import path itself — NOT on the single-winner preflight
// override surface — so it holds even when another package owns preflight.
/** Fail-fast import gate: structurally validate the whole file (same rules as
 * `pm beads validate`, including the workspace cross-check for dependency
 * edges) and throw a CommandError BEFORE the import core writes anything.
 * Lives in the import path itself — NOT on the single-winner preflight
 * override surface — so it holds even when another package owns preflight. */
export async function assertBeadsImportable(filePath: string, pmRoot?: string): Promise<void> {
  assertBeadsReportImportable(await readAndValidateBeads(filePath, pmRoot));
}
/** Apply one refusal formatter to both file-based SDK validation and the importer's pinned source. */
function assertBeadsReportImportable(report: ValidationReport): void {
  const errors = report.issues.filter((i) => i.severity === "error");
  if (errors.length === 0) return;

  const detail = errors
    .slice(0, 10)
    .map((iss) => `  - line ${iss.line} [${iss.code}]: ${iss.message}`)
    .join("\n");
  const more = errors.length > 10 ? `\n  …and ${errors.length - 10} more error(s)` : "";
  throw new CommandError(
    `Beads JSONL validation failed for ${report.file} — ${errors.length} structural error(s); ` +
      `nothing was imported. Fix the file (or run \`pm beads validate <file>\`) and retry:\n${detail}${more}`,
    EXIT_CODE.GENERIC_FAILURE,
  );
}

/** Fields whose flag carries the value as the item stores it. */
const PLAIN_FIELDS = new Set(["title", "description", "priority", "assignee", "sprint", "release", "deadline", "bead_id", "acceptance_criteria", "estimated_minutes", "body"]);

/**
 * Whether an update would leave an item as it is, so that importing an unchanged export does not go through every item.
 * A flag that is not known here, or a value in another form, counts as a change and goes to pm.
 *
 * @param args - The arguments of `pm update`, in which every flag but `--no-extensions` has a value.
 * @param before - The item as the tracker has it.
 */
export function changesNothing(args: readonly string[], before: PmItem): boolean {
  const item = before as unknown as Record<string, unknown>;
  for (let i = args.indexOf("update") + 2; i < args.length; i++) {
    if (args[i] === "--no-extensions") continue;
    const flag = args[i], value = args[++i];
    if (flag === "--author") continue;
    const field = (flag === "--unset" ? value : flag.slice(2)).replaceAll("-", "_");
    if (flag === "--unset") { if (item[field] !== undefined) return false; }
    // An export writes "issue" for the type "Issue", and pm finds types without regard to case.
    else if (field === "type") { if (before.type?.toLowerCase() !== value.toLowerCase()) return false; }
    else if (field === "tags") {
      if (JSON.stringify(tagList(value).sort()) !== JSON.stringify([...before.tags ?? []].sort())) return false;
    } else if (!PLAIN_FIELDS.has(field) || String(item[field] ?? "") !== value) return false;
  }
  return true;
}

/** Reuse local SDK mutations; retain the CLI transport when no initialized local tracker is available. */
async function mutateImportedItem(args: string[], pmRoot: string, description: string | undefined, author: string) {
  try { await assertInitializedTracker(pmRoot); }
  catch {
    // Older hosts and unreadable SDK roots retain the canonical CLI error path.
    return spawnPm(args, { encoding: "utf-8" });
  }
  const start = args.findIndex(token => token === "create" || token === "update" || token === "close");
  const command = args[start];
  const options: PmClientFullMutationOptions = description === undefined ? {} : { description };
  for (let i = start + (command === "create" ? 1 : 2); i < args.length; i++) {
    const flag = args[i];
    if (flag === "--no-extensions") continue;
    const key = flag.slice(2).replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
    const value = args[++i];
    if (flag === "--description") continue;
    if (["--unset", "--dep", "--dep-remove", "--note", "--comment"].includes(flag)) options[key] = [...(options[key] as string[] | undefined ?? []), value];
    else options[key] = value;
  }
  preserveMutationStdinTokenFields(options, ["description", "body", "acceptanceCriteria"]);
  const client = trackerClient(pmRoot, author);
  try {
    const { reason, completedAt } = options as { reason?: string; completedAt?: string };
    const result = command === "create" ? await client.create(options)
      : command === "close" ? await client.close(args[start + 1], reason!, { author, completedAt })
      : await client.update(args[start + 1], options);
    return { status: 0, stdout: JSON.stringify(result), stderr: "", error: undefined };
  } catch (error) {
    const message = errorMessage(error);
    const code = message.startsWith("Invalid type value ") ? "invalid_argument_value" : "mutation_failed";
    return { status: 1, stdout: "", stderr: JSON.stringify({ error: code, message }), error: undefined };
  }
}

// Run the import. Two passes so dependency edges can reference items created
// earlier in the same file: pass 1 creates (or, with --upsert, updates) every
// item and records bead-id → pm-id; pass 2 wires up the blocker edges via
// `pm update --dep` (with --replace-deps when upserting, so re-import does not
// accumulate duplicate edges).
/** Run the import. Two passes so dependency edges can reference items created
 * earlier in the same file: pass 1 creates (or, with --upsert, updates) every
 * item and records bead-id → pm-id; pass 2 wires up the blocker edges via
 * `pm update --dep` (with --replace-deps when upserting, so re-import does not
 * accumulate duplicate edges). */
async function runImport(filePath: string | undefined, pmRoot: string, opts: ImportOptions) {
  if (!filePath) {
    throw new CommandError(
      "Usage: pm beads import <file> [--dry-run] [--validate-only] [--upsert] [--merge-strategy update|skip|fail] " +
        '[--batch-size <n>] [--filter "type:Bug;status:open"] [--no-preserve-ids] [--type <type>] [--priority <n>]',
      EXIT_CODE.USAGE,
    );
  }

  const imports = (item: BeadsItem) => beadPassesFilter(item, opts.typeOverride, opts.filter);
  const dialectText = opts.dialect ? readFileOrThrow(filePath) : undefined;
  if (opts.dialect) assertBeadsDialectImportable(dialectText!, await readBeadsProducerContract(opts.dialect));

  // --validate-only: run the fail-fast gate, surface the report, then stop —
  // no parsing, no create/update, no dependency wiring. Behaves like
  // `pm beads validate` but is scoped to the import path so a CI job can gate
  // an import on a single command.
  if (opts.validateOnly) {
    const source = dialectText ?? readFileOrThrow(filePath);
    const { report, workspaceItems } = await inspectBeadsImportText(source, pmRoot, resolve(filePath), imports);
    const records = withoutDeleted(parseBeadsText(source, opts.preserveIds));
    if (report.valid && records.some(row => row.parent !== undefined)) {
      const items = workspaceItems ?? [];
      const existing = opts.upsert ? buildBeadIndex(items) : new Map<string, ExistingBeadItem>();
      const legacy = new Set(items.filter(item => item.bead_id === undefined && legacyBeadIdentity(item.description)).map(item => item.id));
      try { assertImportParentGraph(records, items, existing, legacy, opts); }
      catch (error) { report.valid = false; report.issues.push({ line: 0, severity: "error", ...beadsParentRefusalIssue(error) }); }
    }
    printValidationReport(report, true);
    return { validateOnly: true, records: report.records, valid: true, issues: report.issues };
  }

  if (opts.upsert && !opts.preserveIds) {
    throw new CommandError(
      "--upsert requires preserved Beads ids (it keys on them); do not combine with --no-preserve-ids.",
      EXIT_CODE.USAGE,
    );
  }
  if (opts.mergeStrategy !== "update" && !opts.upsert) {
    throw new CommandError(
      "--merge-strategy only applies with --upsert (duplicate handling needs a key to match on).",
      EXIT_CODE.USAGE,
    );
  }

  // Authoritative fail-fast gate: abort on structural errors before ANY write.
  const sourceText = dialectText ?? readFileOrThrow(filePath);
  const { report, workspaceItems } = await inspectBeadsImportText(sourceText, pmRoot, resolve(filePath), imports);
  assertBeadsReportImportable(report);

  const absolutePath = resolve(filePath);
  console.error(`Parsing Beads JSONL from: ${absolutePath}`);

  // Without ids, nothing can name another row of the file: neither its blockers nor its parent.
  const parsed = parseBeadsText(sourceText, opts.preserveIds);
  const valid = parsed.filter((r) => !r.__invalid);
  const records = withoutDeleted(valid);
  let skipped = parsed.length - valid.length;
  if (records.length < valid.length) console.error(`Left out ${valid.length - records.length} record(s) of deleted issues (status tombstone).`);
  for (const [field, count] of unreadFields(records, [...BEADS_NATIVE_FIELDS, ...TEXT_FIELDS])) {
    console.error(`  not imported: ${field} (${count} record(s)); \`pm beads sidecar\` can keep it`);
  }
  let failed = skipped;

  if (parsed.length === 0) {
    console.error("File is empty.");
    return { imported: 0, skipped: 0 };
  }

  // With --upsert, look up existing items so a matching bead id updates the
  // prior item instead of creating a duplicate. Built once, up front (also in
  // dry-run, so the preview reports create vs. update accurately).
  // Parents and dependencies can also name items of the workspace.
  const importing = records.filter(imports);
  const ownIds = new Set(importing.map(item => scalarString(item.id)));
  const namesWorkspaceItem = opts.dryRun !== true && importing.some(item =>
    [...extractBlockerIds(item), ...readLooseLinks(item).map(link => link.id)].some(id => !ownIds.has(id)));
  const relationshipItems = opts.upsert || namesWorkspaceItem || records.some(item => item.parent !== undefined)
    ? workspaceItems ?? await readWorkspaceItems(pmRoot) : [];
  const existingItems = opts.upsert ? relationshipItems : [];
  const existingIndex = opts.upsert
    ? buildBeadIndex(existingItems)
    : new Map<string, ExistingBeadItem>();

  const itemsBefore = new Map(relationshipItems.map(item => [item.id, item]));
  // The own items as they are now: a second record for one of them finds the status that the first one wrote.
  const ownItems = new Map<string, ExistingBeadItem>();
  const existingFor = (record: BeadsItem): ExistingBeadItem | undefined => opts.upsert && opts.preserveIds
    ? matchRecord(record, existingIndex, itemsBefore, item => ownItems.get(item.id!) ?? { pmId: item.id!, status: item.status, own: true }) : undefined;
  // Map of original bead id -> the pm id we created/updated for it (wires deps).
  const beadToPm = new Map<string, string>();
  for (const item of relationshipItems) {
    beadToPm.set(item.id!, item.id!);
  }
  for (const [external, item] of buildBeadIndex(relationshipItems)) beadToPm.set(external, item.pmId);

  const touched: Array<{ beadId?: string; pmId: string; links: BeadsLink[]; upserted: boolean; bead: BeadsItem }> = [];
  let imported = 0;
  let updated = 0;
  const timestamped = 0;

  const hasFilter = Boolean(opts.filter.statuses || opts.filter.types);
  let identityFieldReady = false;
  let registrationFailure: unknown;
  /** Register the field before the first write of any kind, and not at all when nothing is written. */
  const registerField = () => {
    if (identityFieldReady) return;
    try { registerBeadIdentityField(pmRoot, opts.author); }
    catch (error) { registrationFailure = error; throw error; }
    identityFieldReady = true;
  };
  const write = (args: string[], description?: string) => {
    registerField();
    return mutateImportedItem(args, pmRoot, description, opts.author);
  };
  let filtered = 0;

  // `fail` is an all-or-nothing policy. Detect collisions with both the
  // workspace and earlier input rows before the create/update loop can write.
  if (opts.upsert && opts.mergeStrategy === "fail") {
    const inputKeys = new Map<string, number>();
    for (let i = 0; i < records.length; i++) {
      const item = records[i];
      const title = beadTitle(item);
      if (!title || (hasFilter && !beadPassesFilter(item, opts.typeOverride, opts.filter))) continue;

      // An update of existing items always keeps the ids; other combinations are refused before.
      const key = normalizeBeadKey(item.id);
      if (!key) continue;

      const existing = existingFor(item);
      if (existing) {
        throw new CommandError(
          `merge-strategy "fail": bead "${key}" is already imported as ${existing.pmId}; aborting before any writes.`,
          EXIT_CODE.GENERIC_FAILURE,
        );
      }

      const firstRecord = inputKeys.get(key);
      if (firstRecord !== undefined) {
        throw new CommandError(
          `merge-strategy "fail": bead "${key}" appears more than once in the input ` +
            `(records ${firstRecord + 1} and ${i + 1}); aborting before any writes.`,
          EXIT_CODE.GENERIC_FAILURE,
        );
      }
      inputKeys.set(key, i);
    }
  }

  // --batch-size chunks the create/update pass into fixed-size groups so very
  // large imports report progress per batch (and so a caller can throttle).
  // Writes remain per-record (pm exposes no batch create), so batching is a
  // progress/throughput concern, not a transactional one. Unset = one batch.
  // parsed.length >= 1 here: an empty file returned above. records (parsed
  // rows minus __invalid sentinel rows) can still be empty when every row was
  // a sentinel, so the fallback below floors the batch size at 1 to keep the
  // batch arithmetic total — batchSize 0 would make batchCount NaN.
  const batchSize = opts.batchSize && opts.batchSize > 0 ? opts.batchSize : Math.max(1, records.length);
  const batchCount = Math.max(1, Math.ceil(records.length / batchSize));
  const multiBatch = batchCount > 1;

  // Reject an unencodable id BEFORE the first write, not when the loop reaches
  // it. Throwing mid-loop would leave a partial import: every record before the
  // bad one already created or updated, with no record of where it stopped.
  // This mirrors the structural fail-fast gate above, which exists for the same
  // reason - a rejection that can only happen after some writes is not a gate.
  if (opts.preserveIds) {
    // Only records this import would actually WRITE. The write loop skips a
    // record the filter excludes, so validating one would abort an import over
    // an id that was never going to be persisted - a gate stricter than the
    // operation it guards, which is its own kind of false refusal.
    const unencodable = records
      .map((item, index) => ({ line: index + 1, item, id: normalizeBeadKey(item.id) }))
      .filter((row) => !hasFilter || beadPassesFilter(row.item, opts.typeOverride, opts.filter))
      // A record the skip strategy matches to an existing item is not written
      // either, so it must not be validated. The gate has to mirror what the
      // loop writes exactly: every record it checks that the loop would leave
      // alone is a refusal of an import that would have succeeded.
      .filter((row) => !(opts.mergeStrategy === "skip" && existingFor(row.item)))
      .filter((row) => row.id !== undefined && !isEncodableBeadId(row.id));
    if (unencodable.length > 0) {
      const detail = unencodable
        .slice(0, 5)
        .map((row) => `  record ${row.line}: id is ${row.id!.length} characters`)
        .join("\n");
      const more = unencodable.length > 5 ? `\n  ... and ${unencodable.length - 5} more` : "";
      throw new CommandError(
        `refusing to import: ${unencodable.length} record(s) carry an id the bead-id marker cannot read back, so the identity would be lost on export:\n${detail}${more}`,
        EXIT_CODE.USAGE,
      );
    }
  }

  const legacyItems = new Set(existingItems.filter(item => item.bead_id === undefined && legacyBeadIdentity(item.description)).map(item => item.id));
  assertImportParentGraph(records, relationshipItems, existingIndex, legacyItems, opts);

  // Items that a row of this file has created, or has tried to change.
  const writtenHere = new Set<string>();
  const withoutParent = new Set<string>();
  // Items of matched rows that need no write, neither for a field nor for a link.
  const unchanged = new Set<string>();
  for (let batchIdx = 0; batchIdx < batchCount; batchIdx++) {
    const batchStart = batchIdx * batchSize;
    const batchEnd = Math.min(batchStart + batchSize, records.length);
    if (multiBatch) {
      console.error(`Batch ${batchIdx + 1}/${batchCount}: records ${batchStart + 1}..${batchEnd}`);
    }
    for (let i = batchStart; i < batchEnd; i++) {
      const item = records[i];
      // No per-record title check here: the fail-fast gate above rejects any
      // record whose title AND name are blank (via the same beadTitle helper
      // used below) before a single write, so every record reaching this loop
      // has a usable title. The empty-string fallback inside the helper is
      // still required as defense in depth: a record that somehow reached this
      // loop unvalidated must degrade to "", never to the literal "undefined".
      const title = beadTitle(item);

      if (hasFilter && !beadPassesFilter(item, opts.typeOverride, opts.filter)) {
        filtered++;
        continue;
      }

      const type = opts.typeOverride || beadType(item) || "Task";
      const status = mapStatus(item.status);
      const priority = opts.priorityOverride || mapPriority(item.priority);
      const labels = beadLabels(item);
      const tags = opts.tagsOverride
        ? opts.tagsOverride
        : Array.isArray(item.labels) || Array.isArray(item.tags)
          ? JSON.stringify(labels)
          : undefined;
      const beadId = opts.preserveIds ? normalizeBeadKey(item.id) : undefined;
      const baseDescription = typeof item.description === "string" ? item.description : title;
      const blockers = extractBlockerIds(item);
      const key = beadId;
      const existing = existingFor(item);
      const existingPmId = existing?.pmId;
      const matched = Boolean(existingPmId);

      if (opts.dryRun) {
        let action: string;
        if (matched) {
          action = opts.mergeStrategy === "skip" || legacyItems.has(existingPmId) ? "skip" : "update";
        } else {
          action = "create";
        }
        console.error(
          `  [dry-run] ${action} ${title} (${type}, ${status}${beadId ? `, bead_id=${beadId}` : ""}` +
            `${blockers.length ? `, blocked_by=${blockers.join(",")}` : ""})`,
        );
        if (action === "skip") {
          skipped++;
          if (beadId) beadToPm.set(beadId, existingPmId!);
        } else if (action === "update") updated++;
        else imported++;
        continue;
      }

      // --merge-strategy skip: leave the existing item untouched. We still
      // record its pm id so a later record in the same file (or the dependency
      // pass) referencing this bead id resolves to the right item.
      if (matched && opts.mergeStrategy === "skip") {
        if (beadId) beadToPm.set(beadId, existingPmId!);
        console.error(`  skip: bead "${beadId}" already imported as ${existingPmId} (merge-strategy skip)`);
        skipped++;
        continue;
      }

      if (existingPmId && legacyItems.has(existingPmId)) {
        console.error("  skip: legacy identity needs pm beads migrate-identities --apply before upsert");
        if (beadId) beadToPm.set(beadId, existingPmId);
        skipped++;
        continue;
      }

      const description = baseDescription;

      try {
        let pmId: string;
        let written = tags ?? "[]";
        const closing = closingOf(namedClosing(item), status);
        if (existingPmId) {
          // UPSERT: update the matched item in place.
          const updArgs = [
            "--path", pmRoot, "--json", "update", existingPmId,
            "--no-extensions",
            "--author", opts.author,
            "--title", title,
            "--type", type,
            "--description", description,
          ];
          // `closed` is gated by governance.require_close_reason (pm-cli
          // >= 2026.8.3): `pm update --status closed` hard-errors with
          // close_reason_required. Route it through `pm close` after the
          // update instead. `canceled` is not gated and still flows through
          // --status. For a non-closed status that differs, send --status;
          // when unchanged, omit it to keep re-import idempotent.
          const routeCloseUpdate = status === "closed";
          if (!routeCloseUpdate && status !== existing?.status) {
            updArgs.push("--status", status);
          }
          if (priority) updArgs.push("--priority", priority);
          // Without labels in the row, the item keeps its tags, except for the one that names a type: the row names it now.
          const before = itemsBefore.get(existingPmId), marked = typeFromTags(before?.tags ?? []);
          const tagsNow = tags ?? (marked.type ? JSON.stringify(marked.labels) : undefined);
          const tagsAt = tagsNow ? updArgs.push("--tags", tagsNow) - 1 : undefined; // --tags replaces; idempotent re-import
          written = tagsNow ?? JSON.stringify(before?.tags ?? []);
          appendPlanningArgs(updArgs, item, true);
          updArgs.push(...textArgs(item, before), ...closingArgs(closing, status, { ...before, status: existing?.status }));
          // A matched upsert necessarily has the normalized source id used by the index. An item of this project needs none.
          if (!existing?.own) updArgs.push("--bead-id", beadId!);
          // Once a row has written to the item, `before` does not have all of it, so later rows are not compared.
          const same = !writtenHere.has(existingPmId) && before !== undefined && changesNothing(updArgs, before);
          const closes = routeCloseUpdate && existing?.status !== "closed";
          if (same && !closes) unchanged.add(existingPmId);
          else { unchanged.delete(existingPmId); writtenHere.add(existingPmId); }
          let result = same ? { status: 0, stdout: "", stderr: "", error: undefined } : await write(updArgs, description);
          // `pm create` maps synonym types (bug -> Issue, story -> Feature, ...)
          // through its fallback table, but `pm update` validates types strictly.
          // A bead whose issue_type is such a synonym imports fine on create yet
          // fails on upsert re-import. Retry once without --type: the matched
          // item already carries the canonical type the original create resolved,
          // so dropping the flag preserves it instead of failing the whole record.
          if (result.status !== 0 && isInvalidTypeValueError(result.stderr)) {
            const typeFlag = updArgs.indexOf("--type");
            const retryArgs = [...updArgs.slice(0, typeFlag), ...updArgs.slice(typeFlag + 2)];
            console.error(
              `  note: pm update rejected type "${type}" for ${existingPmId}; retrying without --type (existing type preserved)`,
            );
            // The tag keeps a name that pm knows no item type for.
            if (!opts.typeOverride && !resolveTypeSynonym(type)) {
              written = tagsWithType(tagsNow ?? JSON.stringify(before?.tags ?? []), type);
              // The type and its flag stood before the tags.
              if (tagsAt === undefined) retryArgs.push("--tags", written);
              else retryArgs[tagsAt - 2] = written;
            }
            result = await write(retryArgs, description);
          }
          if (result.status !== 0) {
            throw new Error(failureText(result, "pm update failed"));
          }
          pmId = existingPmId;
          if (typeof item.parent === "string" && !item.parent.trim()) withoutParent.add(pmId);
          // Apply the terminal `closed` transition via `pm close` (the only
          // sanctioned path under require_close_reason). Skip it when the
          // item is already closed so a re-import stays idempotent and does
          // not append a second bogus close.
          if (closes) {
            registerField();
            await closeImportedItem(pmRoot, pmId, item, beadId, opts.author);
          }
          updated++;
          // An own item stays apart from the Beads ids, or a record of another project with its id would find it.
          if (existing?.own) ownItems.set(pmId, { ...existing, status });
          else existingIndex.set(key!, { pmId, status });
        } else {
          // `closed` cannot be sent to `pm create` (close_reason_required
          // under pm-cli >= 2026.8.3); create in the default non-terminal
          // `open` state and route the terminal transition through `pm close`.
          const routeCloseCreate = status === "closed";
          const spawnArgs = [
            "--path", pmRoot,
            "--json",
            "create",
            "--no-extensions",
            "--author", opts.author,
            "--create-mode", "progressive",
            // Source parents are linked in pass 2; never inherit the receiver's focus.
            "--unset", "parent",
            "--title", title,
            "--type", type,
            "--status", routeCloseCreate ? "open" : status,
            "--description", description,
          ];
          spawnArgs.push("--bead-id", beadId ?? "");
          const tagsAt = spawnArgs.push("--priority", priority ?? "2", "--tags", tags ?? "[]") - 1;
          appendPlanningArgs(spawnArgs, item);
          spawnArgs.push(...textArgs(item), ...closingArgs(closing, status));
          for (const field of ["assignee", "deadline", "sprint", "release"]) {
            if (!spawnArgs.includes(`--${field}`)) spawnArgs.push("--unset", field);
          }

          let result = await write(spawnArgs, description);
          if (result.status !== 0 && !opts.typeOverride && isInvalidTypeValueError(result.stderr)) {
            // Better a task that says what it was than no item: Beads has types for its own tools, such as "molecule".
            console.error(`  note: the workspace has no type "${type}"; imported "${title}" as a Task with the tag ${typeTag(type)}`);
            spawnArgs[spawnArgs.indexOf("--type") + 1] = "Task";
            written = spawnArgs[tagsAt] = tagsWithType(spawnArgs[tagsAt], type);
            result = await write(spawnArgs, description);
          }
          if (result.status !== 0) {
            throw new Error(failureText(result, "pm create failed"));
          }
          const created = extractCreatedId(result.stdout);
          if (!created) throw new Error("could not determine created pm id");
          pmId = created;
          if (routeCloseCreate) {
            await closeImportedItem(pmRoot, pmId, item, beadId, opts.author);
          }
          // Record so a later record in the same file can upsert onto it too.
          if (key) existingIndex.set(key, { pmId, status });
          imported++;
        }
        if (beadId) beadToPm.set(beadId, pmId);
        if (!existingPmId) writtenHere.add(pmId);
        itemsBefore.set(pmId, { ...afterImport(item, itemsBefore.get(pmId), pmId, written), ...closingAfter(closing, existing?.status === status) });
        touched.push({ beadId, pmId, upserted: Boolean(existingPmId), bead: item,
          links: [...blockers.map(id => ({ id, kind: "blocked_by" as const })), ...readLooseLinks(item)] });
      } catch (err: unknown) {
        // Without the field no row can be written, so this is not the failure of one record.
        if (registrationFailure !== undefined) throw registrationFailure;
        const msg = errorMessage(err);
        console.error(`Record ${i + 1}: ${existingPmId ? "update" : "create"} failed — ${msg}`);
        // A matched item still EXISTS even when its update failed. Record the
        // bead id -> pm id mapping anyway so other records' dependency edges to
        // it keep resolving — otherwise the --replace-deps pass would silently
        // strip every edge pointing at this bead from the updated items.
        if (existingPmId && beadId) beadToPm.set(beadId, existingPmId);
        skipped++;
        failed++;
      }
    }
  }

  // Pass 2: wire dependency/blocker edges now that every item exists. For
  // upserted items, gather all edges and --replace-deps in one call so a
  // re-import does not accumulate duplicate edges.
  let edges = 0;
  let parents = 0;
  if (!opts.dryRun) {
    // Scalar rows have already composed in order. Deferred replacements must
    // use the final edit per native target too; omitted parents retain the
    // last explicit edit, whereas an explicit empty parent cancels it.
    const linksBefore = new Map(relationshipItems.map(item => [item.id, item.dependencies ?? []]));
    const relationshipEdits = new Map<string, typeof touched[number]>();
    for (const entry of touched) {
      // The last row of an id decides about its blockers. Loose links are only ever added, so those of each row count.
      const loose = (relationshipEdits.get(entry.pmId)?.links ?? []).filter(link => link.kind !== "blocked_by" && !entry.links.some(other => other.id === link.id && other.kind === link.kind));
      relationshipEdits.set(entry.pmId, { ...entry, links: [...entry.links, ...loose] });
    }
    const parentEdits = new Map(touched.filter(entry => typeof entry.bead.parent === "string").map(entry => [entry.pmId, entry]));
    // Without --upsert, a dependency on an id of this file means the item created here.
    // It never falls back to an older item, even if that creation failed.
    const createdHere = new Map(touched.map(entry => [entry.beadId, entry.pmId]));
    const blockerItem = (id: string) => (opts.upsert || !ownIds.has(id) ? beadToPm : createdHere).get(id);
    for (const entry of relationshipEdits.values()) {
      const links = entry.links
        .map((link) => ({ ...link, pm: blockerItem(link.id) }))
        .filter((link) => {
          if (!link.pm) console.error(`  dep skipped: ${entry.pmId} ${link.kind} unknown bead ${link.id}`);
          return Boolean(link.pm);
        });

      if (entry.upserted) {
        // One update makes the blockers those of the file, so a re-import is idempotent. Other links are only added: the
        // tracker may have some that Beads knows nothing about.
        const before = linksBefore.get(entry.pmId) ?? [];
        const added = links.filter((link) => !before.some((edge) => edge.id === link.pm && edge.kind === link.kind));
        const removed = before.filter((edge) => edge.kind === "blocked_by" && !links.some((link) => link.pm === edge.id && link.kind === "blocked_by"));
        if (added.length + removed.length === 0) {
          edges += links.length;
          continue;
        }
        unchanged.delete(entry.pmId);
        const depArgs = ["--path", pmRoot, "update", entry.pmId, "--no-extensions", "--author", opts.author];
        for (const link of added) depArgs.push("--dep", sourceDependency(link.pm!, opts.author, link.kind));
        for (const edge of removed) depArgs.push("--dep-remove", `id=${JSON.stringify(edge.id)},kind=blocked_by`);
        const dep = await write(depArgs);
        if (dep.status === 0) edges += links.length;
        else console.error(`  dep replace failed: ${entry.pmId}: ${dep.stderr?.trim()}`);
      } else {
        for (const link of links) {
          const dep = await write(
            ["--path", pmRoot, "update", entry.pmId, "--no-extensions", "--author", opts.author, "--dep", sourceDependency(link.pm!, opts.author, link.kind)],
          );
          if (dep.status === 0) edges++;
          else console.error(`  dep failed: ${entry.pmId} -> ${link.pm}: ${dep.stderr?.trim()}`);
        }
      }
    }

    // Every target is known now, and the final tree has no cycle. Each item moves straight to its parent as soon as that
    // closes none in the tracker as it is at that moment, so no item is without a parent on the way.
    const parentNow = new Map(relationshipItems.map(item => [item.id, withoutParent.has(item.id!) ? undefined : item.parent]));
    const isBelow = (id: string | undefined, top: string) => {
      const seen = new Set<string>();
      for (let at = id; at !== undefined && !seen.has(at); at = parentNow.get(at)) { if (at === top) return true; seen.add(at); }
      return false;
    };
    let waiting: Array<{ pmId: string; to: string }> = [];
    for (const { pmId, bead } of parentEdits.values()) {
      const to = resolveParentId(bead.parent, beadToPm);
      if (to !== undefined && parentNow.get(pmId) === to) parents++;
      else if (to !== undefined) waiting.push({ pmId, to });
      else if ((bead.parent as string).trim()) {
        unchanged.delete(pmId);
        console.error(`  parent skipped: ${pmId}: no item was imported for ${bead.parent as string}`);
      }
    }
    for (let stuck = false; waiting.length > 0;) {
      const left: typeof waiting = [];
      for (const move of waiting) {
        // A move that waits for one that failed is tried in the end, and pm says why it is refused.
        if (!stuck && isBelow(move.to, move.pmId)) { left.push(move); continue; }
        unchanged.delete(move.pmId);
        const parent = await write(["--path", pmRoot, "update", move.pmId, "--no-extensions", "--author", opts.author, "--parent", move.to]);
        if (parent.status === 0) { parentNow.set(move.pmId, move.to); parents++; }
        else console.error(`  parent failed: ${move.pmId} -> ${move.to}: ${parent.stderr?.trim()}`);
      }
      stuck = left.length === waiting.length;
      waiting = left;
    }

    // Report the SDK limitation after item and relationship mutations finish.
    if (opts.preserveTimestamps) {
      for (const entry of touched) {
        reportUnsupportedTimestamps(entry.bead);
      }
    }
  }

  const filteredNote = hasFilter ? `, filtered ${filtered}` : "";
  const batchNote = opts.batchSize && opts.batchSize > 0 ? `, batches ${batchCount}` : "";

  if (opts.dryRun) {
    console.error(
      `[dry-run] Would create ${imported}, update ${updated}, skip ${skipped}${filteredNote}.`,
    );
    return {
      dryRun: true,
      wouldImport: imported,
      wouldUpdate: updated,
      wouldSkip: skipped,
      ...(hasFilter ? { filtered } : {}),
      ...(opts.batchSize && opts.batchSize > 0 ? { batches: batchCount } : {}),
    };
  }

  if (imported === 0 && updated === 0 && failed > 0) {
    throw new CommandError(`No items imported — all ${failed} attempted record(s) failed.`);
  }

  console.error(
    `Imported ${imported}, updated ${updated}${unchanged.size > 0 ? ` (${unchanged.size} already up to date)` : ""}, skipped ${skipped}${filteredNote}, ` +
      `linked ${edges} dependency edge(s), set ${parents} parent link(s)` +
      `${opts.preserveTimestamps ? `, timestamped ${timestamped}` : ""}${batchNote}.`,
  );
  return {
    imported,
    updated,
    ...(unchanged.size > 0 ? { unchanged: unchanged.size } : {}),
    skipped,
    dependencies: edges,
    parents,
    ...(opts.preserveTimestamps ? { timestamped } : {}),
    ...(hasFilter ? { filtered } : {}),
    ...(opts.batchSize && opts.batchSize > 0 ? { batches: batchCount } : {}),
  };
}

/** Say why a pm process failed: its own words, else the reason why it could not run, else the name of the step. */
export function failureText(result: { stderr?: string; error?: Error }, step: string): string {
  return result.stderr?.trim() || result.error?.message || step;
}

/** Pull the created item id out of `pm --json create` output (shape varies a bit
 * across versions: top-level `id` or nested `item.id`). Returns `undefined` for
 * output that is not JSON, so the caller can report the failure instead of
 * crashing on it. */
export function extractCreatedId(stdout: string): string | undefined {
  try {
    const j = JSON.parse(stdout);
    return j?.id || j?.item?.id || j?.result?.id;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Export core — serialize pm items back to Beads JSONL
// ---------------------------------------------------------------------------

// Node's spawnSync defaults to a 1 MiB stdout cap, which a mature tracker's JSON
// dump passes at a few hundred items. Past that the child is killed with ENOBUFS,
// status null and EMPTY stderr, so the failure surfaces with nothing to diagnose
// (and at larger sizes stdout is genuinely truncated mid-document).
// 64 MiB matches the cap the sibling pm packages settled on.
/** Read-buffer cap for `pm` output, in bytes. 64 MiB by default; override with the
 * `PM_JSON_MAX_BUFFER` env var. Resolved per call so the override takes effect
 * without an import-order dependency. Invalid or non-positive values fall back to
 * the default rather than silently disabling the guard. */
function pmJsonMaxBuffer(): number {
  // Number(), not parseInt(): parseInt("64MiB") silently yields 64, which would
  // impose a 64-BYTE cap and break every ordinary read while appearing to honor
  // the documented invalid-value fallback. Number() rejects the whole string.
  const raw = Number(process.env.PM_JSON_MAX_BUFFER);
  return Number.isSafeInteger(raw) && raw > 0 ? raw : 64 * 1024 * 1024;
}

/** Name the real cause of a failed `pm` read. A stdout overrun kills the child
 * with `status: null` and EMPTY stderr, so without this the failure surfaces as
 * an unexplained error (or, worse, as an empty result set). */
function describePmReadFailure(error: Error, limitBytes: number): string {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ENOBUFS") {
    return `pm output exceeded the ${limitBytes} byte read buffer. `
      + "The workspace is larger than this integration's read limit; narrow the "
      + "operation or raise PM_JSON_MAX_BUFFER.";
  }
  return `pm read failed: ${error.message}`;
}

/** Subset of the `pm list --all --json` envelope the completeness gate reads.
 *
 * `items` is typed as unknown rows because the subprocess boundary is untrusted;
 * the fields below it are canonical completeness receipts whose signals this
 * package refuses to consume silently. */
export interface ListAllEnvelope {
  /** Rows the CLI actually returned. Length can be less than {@link ListAllEnvelope.total}. */
  items?: unknown[];
  /** Number of rows in `items` as reported by the CLI. */
  count?: number;
  /** Number of rows that exist in the workspace. */
  total?: number;
  /** True when the row list was cut short (output budget, `--limit`, cursor). */
  truncated?: boolean;
  /** True when more rows exist past a cursor boundary. */
  has_more?: boolean;
  /** Continuation cursor; a complete unpaged response has none. */
  next_cursor?: unknown;
  /** Readability receipt for the directories/items backing the list. */
  completeness?: {
    status?: string;
    unreadable_item_count?: number;
    unreadable_directory_count?: number;
  };
  /** Receipt for field groups omitted from the projection. */
  omission_receipt?: {
    has_omissions?: boolean;
    omitted_field_group_count?: number;
    omitted_field_groups?: unknown[];
  };
  /** Projection receipt proving the requested complete row shape. */
  projection?: { mode?: unknown; fields?: unknown };
  /** Whole-corpus scope and strict-read receipts required by the SDK. */
  filters?: Record<string, unknown>;
  /** Universal output receipt proving the host did not compact the response. */
  read_output?: {
    contract_version?: unknown;
    command?: unknown;
    requested_dimensions?: unknown;
    within_budget?: unknown;
    strings_compacted?: unknown;
    rows_compacted?: unknown;
    result_omitted?: unknown;
  };
  /** Budget truncation disclosure, which must be absent for this consumer. */
  output_budget_truncation?: unknown;
  /** Budget omission disclosure, which must be absent for this consumer. */
  output_budget_exceeded?: unknown;
}

/**
 * Delegate whole-workspace certification to the SDK, retaining the package's
 * clean nonzero error type, command context and count/total diagnostics.
 * SDK finding codes and messages explain every violated receipt; callers must
 * never consume rows after this throws. The synchronous subprocess boundary
 * remains for buildBeadsFromWorkspace and legacy uninitialized hosts; initialized
 * asynchronous workflows already use PmClient.listAllComplete.
 */
export function assertListAllComplete(envelope: unknown): void {
  const inspection = inspectCompleteListResult(envelope);
  // Preserve the package's stricter compatibility policy: even an informational
  // budget disclosure was historically refused. The SDK has no option requiring
  // absence of disclosure keys, so this presence rule remains at the boundary.
  const budgetDisclosure = typeof envelope === "object" && envelope !== null
    && ("output_budget_truncation" in envelope || "output_budget_exceeded" in envelope);
  if (!inspection.ok || budgetDisclosure) {
    const env = envelope as ListAllEnvelope | null;
    throw new IncompleteWorkspaceReadError(
      `Refusing unverifiable \`pm list --all\` answer (count ${env?.count} of total ${env?.total}): `
      + inspection.findings.map(finding => `${finding.code}: ${finding.message}`).join(" ")
      + (budgetDisclosure ? " A budget truncation or omission disclosure was present." : "")
      + " Retry with --all --full --strict-read --no-truncate --output-budget unbounded --output-limit unbounded.",
    );
  }
}

/** Minimal spawn result the list-all seam needs (subset of spawnSync's). */
export interface PmListAllSpawnResult {
  /** Child exit status; `null` when the child was killed (e.g. ENOBUFS). */
  status: number | null;
  /** Decoded stdout of the `pm` child; empty when the child wrote nothing or never started. */
  stdout: string;
  /** Decoded stderr of the `pm` child; empty when the child wrote nothing or never started. */
  stderr: string;
  /** Spawn error (ENOENT, ENOBUFS and friends), when one occurred. */
  error?: Error;
}

/**
 * Injectable seam over the `pm list --all` shell-out inside {@link readPmItems}.
 *
 * A parameter defaulting to the real {@link spawnPmListAll}, so production
 * callers are unchanged while tests can substitute a canned envelope —
 * captured from the real CLI and mutated — instead of mocking child_process.
 */
export type PmListAllSpawn = (args: string[], maxBuffer: number) => PmListAllSpawnResult;

/** Real {@link PmListAllSpawn} over `child_process.spawnSync`, forwarding the
 * read-buffer cap so a large workspace cannot die as an unattributable
 * null-status/empty-stderr spawn. Default seam for {@link readPmItems}.
 * Exported for tests: the ENOENT normalisation arms are unreachable through
 * the injected-seam tests, which never touch the real spawn. */
export function spawnPmListAll(args: string[], maxBuffer: number): PmListAllSpawnResult {
  const result = spawnPm(args, { encoding: "utf-8", maxBuffer });
  // With `encoding: "utf-8"`, spawnSync reports stdout/stderr as decoded
  // strings — but a failed start (ENOENT and friends) leaves them `undefined`
  // at runtime even though TypeScript's overload types say `string`. The seam
  // normalises both to the empty string so its declared contract holds for
  // every spawn outcome; consumers already treat empty as no output.
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error,
  };
}

/** Persist the runtime field registration for child mutations that disable extension loading. */
function registerBeadIdentityField(pmRoot: string, author: string): void {
  const result = spawnPm(["--path", pmRoot, "--author", author, "--no-extensions", "schema", "add-field", "bead_id", "--type", "string", "--commands", "create,update", "--cli-flag", "bead-id"], { encoding: "utf-8" });
  if (result.status !== 0) throw new CommandError(result.stderr || "Could not register Beads identity field.");
}

/**
 * Read every pm item in a workspace via `pm list --all --json`.
 *
 * Returns the envelope's `items` ONLY after {@link assertListAllComplete}
 * verifies the completeness receipt, so a truncated, paged, partially-read or
 * field-omitted answer throws instead of yielding a silent partial list — the
 * exact 2026.8.14 failure mode this package refuses to reintroduce.
 *
 * @param pmRoot - Tracker storage path passed to `pm --path`.
 * @param spawn - Injectable shell-out seam (tests substitute a canned real
 *               envelope); defaults to the real {@link spawnPmListAll}.
 */
function readPmItems(pmRoot: string, spawn: PmListAllSpawn = spawnPmListAll): PmItem[] {
  const maxBuffer = pmJsonMaxBuffer();
  // A full projection preserves descriptions, tags and dependency edges.
  //
  // Both host bounds are explicitly unbounded. A ceiling would be self-defeating:
  // the completeness gate below refuses a
  // truncated envelope, so a hardcoded ceiling turns every workspace past that
  // size into a hard refusal of export, workspace diff and `--upsert` rather
  // than into a larger read. `opts.filter` is applied after this call, so the
  // ceiling would bound the rows read, not the rows kept.
  const result = spawn(
    ["--path", pmRoot, "list", "--all", "--json", "--strict-read", "--no-truncate", "--output-budget", "unbounded", "--output-limit", "unbounded", "--output-include", "full"],
    maxBuffer,
  );
  if (result.error) {
    throw new CommandError(describePmReadFailure(result.error, maxBuffer));
  }
  if (result.status !== 0) {
    throw new CommandError(result.stderr || "pm list failed");
  }
  try {
    const parsed: unknown = JSON.parse(result.stdout);
    assertListAllComplete(parsed);
    // A complete receipt with a missing/non-array `items` would otherwise flow
    // through as a successful zero-item export (or crash downstream with an
    // unclassified TypeError) — the same silent-partial failure this gate
    // exists to prevent, so classify and refuse it here.
    const items = (parsed as ListAllEnvelope).items as PmItem[];
    return items;
  } catch (err) {
    if (err instanceof CommandError) throw err;
    throw new CommandError("Could not parse `pm list --all --json` output.");
  }
}

/**
 * Convert one pm item into a Beads record.
 *
 * Preserves the original bead id (when known and requested) and re-emits the
 * parent and the links as a Beads `dependencies` array keyed on native bead ids.
 */
export function pmItemToBead(item: PmItem, pmToBead: Map<string, string>, preserveIds: boolean): BeadsItem {
  const beadId = preserveIds ? decodeBeadId(item) : undefined;
  const id = beadId || item.id;

  const links: Array<{ issue_id: string; depends_on_id: string; type: string }> = [];
  // Translate the upstream pm id back to its bead id when we know it.
  const link = (target: string, type: string) => { if (id) links.push({ issue_id: id, depends_on_id: pmToBead.get(target) ?? target, type }); };
  // Beads itself keeps the hierarchy in this list; the field `parent` is for older readers.
  if (item.parent) link(item.parent, "parent-child");
  for (const dep of item.dependencies ?? []) {
    const type = BEADS_TYPES.get((dep?.kind || "blocked_by").toLowerCase());
    if (dep?.id && type) link(dep.id, type);
  }

  const bead: BeadsItem = {
    id,
    title: item.title ?? "(untitled)",
    description: item.bead_id === undefined ? stripBeadIdMarker(item.description) : item.description ?? "",
    status: pmStatusToBeads(item.status),
    issue_type: String(item.type ?? "Task").trim().toLowerCase(),
  };
  if (item.priority !== undefined && item.priority !== null) bead.priority = Number(item.priority);
  if (Array.isArray(item.tags)) {
    const { type, labels } = typeFromTags(item.tags);
    bead.labels = labels;
    if (type) bead.issue_type = type;
  }
  Object.assign(bead, textFields(item, id), closingFields(item));
  if (item.assignee) {
    bead.assignee = item.assignee;
    bead.owner = item.assignee;
  }
  if (item.parent) bead.parent = pmToBead.get(item.parent) ?? item.parent;
  if (item.deadline ?? item.due_date) bead.deadline = item.deadline ?? item.due_date;
  if (item.sprint) bead.sprint = item.sprint;
  if (item.release) bead.release = item.release;
  if (item.created_at) bead.created_at = item.created_at;
  if (item.updated_at) bead.updated_at = item.updated_at;
  if (links.length) bead.dependencies = links;
  return bead;
}

/**
 * Serialize the current pm workspace into Beads records IN MEMORY.
 *
 * Applies the same id-preservation, dependency translation and row filtering
 * the on-disk exporter uses. Extracted from `runExport` so the diff command
 * can compare a file against the live workspace without writing to stdout/a
 * file or duplicating any mapping logic. This older, synchronous way knows only
 * the statuses of pm; the commands read the status registry of the project, too.
 *
 * @param spawn - Injectable shell-out seam over the `pm list --all` read (tests
 *                substitute a canned real envelope); defaults to the real
 *                {@link spawnPmListAll}.
 */
export function buildBeadsFromWorkspace(
  pmRoot: string,
  opts: { preserveIds: boolean; filter: RowFilter },
  spawn: PmListAllSpawn = spawnPmListAll,
): BeadsItem[] {
  return buildBeadsFromItems(readPmItems(pmRoot, spawn), opts);
}

/** Read certified SDK rows when the root contains an initialized tracker. */
async function readInitializedWorkspaceItems(pmRoot: string): Promise<PmItem[] | undefined> {
  try { await assertInitializedTracker(pmRoot); }
  catch (error) {
    if (!(error instanceof PmCliError) || error.exitCode !== EXIT_CODE.NOT_FOUND) throw error;
    return undefined;
  }
  const { items } = await trackerClient(pmRoot).listAllComplete({ includeBody: true }), statusOf = await beadsStatuses(pmRoot);
  return (items as PmItem[]).map((item) => ({ ...item, status: statusOf(item.status) }));
}

/** Preserve the legacy CLI fallback for commands that require tracker rows. */
async function readWorkspaceItems(pmRoot: string): Promise<PmItem[]> {
  return await readInitializedWorkspaceItems(pmRoot) ?? readPmItems(pmRoot);
}

/** Translate certified rows without making assumptions about their addressing or storage. */
function buildBeadsFromItems(allItems: PmItem[], opts: { preserveIds: boolean; filter: RowFilter }): BeadsItem[] {
  reportLegacyBeadIdentities(allItems);
  const hasFilter = Boolean(opts.filter.statuses || opts.filter.types);
  const items = hasFilter ? allItems.filter((it) => pmItemPassesFilter(it, opts.filter)) : allItems;

  // First build the pm-id -> bead-id translation table so dependency edges that
  // reference another exported item resolve to its native bead id. Built from
  // the FILTERED set so an edge to an item excluded by the filter falls back to
  // the upstream id rather than dangling onto a not-emitted record.
  const pmToBead = new Map<string, string>();
  if (opts.preserveIds) {
    for (const item of items) {
      const beadId = decodeBeadId(item);
      if (item.id && beadId) pmToBead.set(item.id, beadId);
    }
  }

  return items.map((item) => pmItemToBead(item, pmToBead, opts.preserveIds));
}

/**
 * Run the `beads export` pipeline: read the whole workspace, serialize it to
 * Beads JSONL, and emit to stdout or `--output` (or just report counts under
 * `--dry-run`). Delegates the workspace read to {@link buildBeadsFromWorkspace},
 * so an incomplete `list --all` answer refuses here before any bytes are written.
 */
async function runExport(pmRoot: string, opts: { dryRun: boolean; preserveIds: boolean; output?: string; filter: RowFilter }) {
  const beads = buildBeadsFromItems(await readWorkspaceItems(pmRoot), { preserveIds: opts.preserveIds, filter: opts.filter });
  const jsonl = beads.map((b) => JSON.stringify(b)).join("\n") + (beads.length ? "\n" : "");

  // --dry-run: serialize the workspace to Beads in memory (so the filter and
  // id-preservation logic still run) but write NEITHER to a file NOR to stdout,
  // reporting the count that would be exported. Symmetric with import --dry-run.
  if (opts.dryRun) {
    console.error(`[dry-run] Would export ${beads.length} item(s) as Beads JSONL${opts.output ? ` to ${resolve(opts.output)}` : " to stdout"}.`);
    return { dryRun: true, wouldExport: beads.length, ...(opts.output ? { output: resolve(opts.output) } : {}) };
  }

  if (opts.output) {
    const absolute = resolve(opts.output);
    try {
      writeFileSync(absolute, jsonl, "utf-8");
    } catch (err: unknown) {
      const msg = errorMessage(err);
      throw new CommandError(`Failed to write ${absolute}: ${msg}`);
    }
    console.error(`Exported ${beads.length} item(s) to ${absolute}.`);
    return { exported: beads.length, output: absolute };
  }

  if (jsonl) process.stdout.write(jsonl);
  console.error(`Exported ${beads.length} item(s) as Beads JSONL.`);
  // Direct stdout is already the command's machine-readable result. Tell the
  // host not to render a second payload after the JSONL stream.
  return suppressHostOutput();
}

// ---------------------------------------------------------------------------
// Diff core — audit round-trip fidelity between two Beads sources
// ---------------------------------------------------------------------------

/**
 * One bead id whose compared fields differ between two files.
 */
export interface ChangedBead {
  /** The differing bead id. */
  id: string;
  /** Which compared fields differ between A and B. */
  fields: DiffField[];
}

/** The result of comparing two bead sets by id: ids only in B are added, ids only in A are
 * removed, and ids in both are changed or unchanged. `drift` is true when any of the first
 * three is non-empty. */
export interface BeadsDiff {
  added: string[];     // bead ids present only in B
  removed: string[];   // bead ids present only in A
  changed: ChangedBead[]; // ids in both whose compared fields differ
  unchanged: number;   // count of ids in both that are byte-for-byte equal (per compared fields)
  // Totals for the human summary / CI consumers.
  countA: number;
  countB: number;
  // True when ANY drift (added/removed/changed) was detected.
  drift: boolean;
}

// Normalize a single comparable field of a bead into a stable, order-insensitive
// scalar/string so two semantically equal values compare equal regardless of
// incidental formatting (e.g. tag/dependency ordering, numeric vs. string
// priority, the deadline/due_date alias).
/** Normalize a single comparable field of a bead into a stable, order-insensitive
 * scalar/string so two semantically equal values compare equal regardless of
 * incidental formatting (e.g. tag/dependency ordering, numeric vs. string
 * priority, the deadline/due_date alias). */
export function normalizeDiffField(bead: BeadsItem, field: DiffField): string {
  switch (field) {
    case "title":
      return String(bead.title ?? bead.name ?? "").trim();
    case "status":
      // Compare on the canonical mapped Beads status so `done` vs `closed`
      // (same meaning) is NOT reported as drift — symmetric with import/export.
      return pmStatusToBeads(mapStatus(bead.status));
    case "type":
      return String(beadType(bead) ?? "Task").trim().toLowerCase();
    case "priority": {
      const p = mapPriority(bead.priority);
      return p === undefined ? "2" : p;
    }
    case "tags": {
      const tags = beadLabels(bead);
      // Order-insensitive: tag order is not semantically meaningful.
      return [...new Set(tags)].sort().join(",");
    }
    case "assignee":
      return beadAssignee(bead) ?? "";
    case "parent":
      return textOf(beadParent(bead) ?? "").trim();
    case "deadline":
      return beadDeadline(bead) ?? "";
    case "dependencies": {
      // Compare on the set of upstream blocker ids and loose links (order-insensitive).
      // Reuses the same edge-normalizer the importer/validator use, so the many
      // Beads edge spellings collapse to one canonical form.
      return [...[...new Set(extractBlockerIds(bead))].sort(compareBeadsIdentities),
        // An id has no spaces at its ends, so no blocker can look like a loose link.
        ...readLooseLinks(bead).map(({ kind, id }) => ` ${kind} ${id}`).sort(compareBeadsIdentities)].join(",");
    }
    default: {
      const exhaustive: never = field;
      return exhaustive;
    }
  }
}

// Which of the compared fields differ between two beads?
/** Which of the compared fields differ between two beads? */
export function changedFields(a: BeadsItem, b: BeadsItem): DiffField[] {
  const out: DiffField[] = [];
  for (const field of DIFF_FIELDS) {
    if (normalizeDiffField(a, field) !== normalizeDiffField(b, field)) out.push(field);
  }
  return out;
}

// Index a list of bead records by their stable bead id (first occurrence wins,
// mirroring the dedup convention buildBeadIndex uses). Records without an id are
// skipped — they cannot be matched across sources.
/** Index a list of bead records by their stable bead id (first occurrence wins,
 * mirroring the dedup convention buildBeadIndex uses). Records without an id are
 * skipped — they cannot be matched across sources. */
export function indexBeadsById(beads: BeadsItem[]): Map<string, BeadsItem> {
  const index = new Map<string, BeadsItem>();
  for (const bead of beads) {
    const id = normalizeBeadKey(bead.id);
    if (id && !index.has(id)) index.set(id, bead);
  }
  return index;
}

// Pure diff over two Beads record lists, keyed on bead id. Optionally pre-filter
// each side by the same RowFilter the import/export paths use, so a diff can be
// scoped to a status/type subset.
/** Pure diff over two Beads record lists, keyed on bead id. Optionally pre-filter
 * each side by the same RowFilter the import/export paths use, so a diff can be
 * scoped to a status/type subset. The result lists are sorted by bead id. */
export function diffBeads(a: BeadsItem[], b: BeadsItem[], filter?: RowFilter): BeadsDiff {
  const apply = (list: BeadsItem[]): BeadsItem[] => {
    if (!filter || (!filter.statuses && !filter.types)) return list;
    return list.filter((bead) => beadPassesFilter(bead, undefined, filter));
  };
  const aFiltered = apply(a);
  const bFiltered = apply(b);

  const aIndex = indexBeadsById(aFiltered);
  const bIndex = indexBeadsById(bFiltered);

  const added: string[] = [];
  const removed: string[] = [];
  const changed: ChangedBead[] = [];
  let unchanged = 0;

  for (const [id, beadA] of aIndex) {
    const beadB = bIndex.get(id);
    if (!beadB) {
      removed.push(id);
      continue;
    }
    const fields = changedFields(beadA, beadB);
    if (fields.length) changed.push({ id, fields });
    else unchanged++;
  }
  for (const id of bIndex.keys()) {
    if (!aIndex.has(id)) added.push(id);
  }

  added.sort(compareBeadsIdentities);
  removed.sort(compareBeadsIdentities);
  changed.sort((x, y) => compareBeadsIdentities(x.id, y.id));

  const drift = added.length > 0 || removed.length > 0 || changed.length > 0;
  return {
    added,
    removed,
    changed,
    unchanged,
    countA: aIndex.size,
    countB: bIndex.size,
    drift,
  };
}

// Parse a Beads JSONL file into bead records for diffing. Unlike the importer's
// parseBeadsFile (which substitutes a sentinel for bad lines so import can keep
// going), a diff over a malformed file is meaningless, so we hard-fail with a
// line-naming error.
/** Parse a Beads JSONL file into bead records for diffing. Unlike the importer's
 * parseBeadsFile (which substitutes a sentinel for bad lines so import can keep
 * going), a diff over a malformed file is meaningless, so we hard-fail with a
 * line-naming error. */
function parseBeadsFileForDiff(filePath: string): BeadsItem[] {
  const absolutePath = resolve(filePath);
  const raw = readFileOrThrow(absolutePath);
  const lines = raw.split("\n");
  const beads: BeadsItem[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    let obj: unknown;
    try {
      obj = JSON.parse(lines[i]);
    } catch {
      throw new CommandError(`Line ${i + 1}: invalid JSON in ${absolutePath}`, EXIT_CODE.GENERIC_FAILURE);
    }
    if (obj === null || typeof obj !== "object" || Array.isArray(obj)) {
      throw new CommandError(`Line ${i + 1}: not a JSON object in ${absolutePath}`, EXIT_CODE.GENERIC_FAILURE);
    }
    beads.push(obj as BeadsItem);
  }
  return withoutDeleted(beads);
}

interface DiffOptions {
  json: boolean;
  strict: boolean;
  againstWorkspace: boolean;
  preserveIds: boolean;
  filter: RowFilter;
  pmRoot?: string;
}

// Format the diff as a human-readable summary written to stderr (so stdout stays
// clean for piping). Lists each changed bead with the specific fields that drift.
/** Format the diff as a human-readable summary written to stderr (so stdout stays
 * clean for piping). Lists each changed bead with the specific fields that drift. */
function printDiffSummary(diff: BeadsDiff, labelA: string, labelB: string): void {
  console.error(`Beads diff: ${labelA} (A) → ${labelB} (B)`);
  console.error(`  A: ${diff.countA} bead(s), B: ${diff.countB} bead(s)`);
  if (!diff.drift) {
    console.error(`  No drift: all ${diff.unchanged} matched bead(s) are identical.`);
    return;
  }
  if (diff.added.length) {
    console.error(`  Added (only in B): ${diff.added.length}`);
    for (const id of diff.added) console.error(`    + ${id}`);
  }
  if (diff.removed.length) {
    console.error(`  Removed (only in A): ${diff.removed.length}`);
    for (const id of diff.removed) console.error(`    - ${id}`);
  }
  if (diff.changed.length) {
    console.error(`  Changed: ${diff.changed.length}`);
    for (const c of diff.changed) console.error(`    ~ ${c.id} (${c.fields.join(", ")})`);
  }
  console.error(`  Unchanged: ${diff.unchanged}`);
}

// Run the `beads diff` command. Two modes:
//   - two files:        compare <fileA> against <fileB>
//   - --against-workspace: compare <fileA> against the live pm workspace
//     (serialized to beads in memory via the shared export core).
// Pure read-only — never mutates the workspace or any file. Exits nonzero only
// under --strict when drift is found; otherwise always exits 0.
/** Run the `beads diff` command. Two modes:
 *   - two files:        compare <fileA> against <fileB>
 *   - --against-workspace: compare <fileA> against the live pm workspace
 *     (serialized to beads in memory via the shared export core).
 * Pure read-only — never mutates the workspace or any file. Exits nonzero only
 * under --strict when drift is found; otherwise always exits 0. */
async function runDiff(args: string[], opts: DiffOptions) {
  // ctx.args can carry flag tokens (e.g. boolean flags like --against-workspace)
  // alongside the positional file paths, so extract the positionals explicitly
  // rather than indexing raw args — mirrors resolveImportInputFile.
  const files = args.filter((a) => a.length > 0 && !a.startsWith("-"));
  const fileA = files[0];
  if (!fileA) {
    throw new CommandError(
      'Usage: pm beads diff <fileA> <fileB> | pm beads diff <file> --against-workspace [--json] [--strict] [--filter "type:Bug;status:open"] [--filter-status <list>] [--filter-type <list>]',
      EXIT_CODE.USAGE,
    );
  }

  let beadsA: BeadsItem[];
  let beadsB: BeadsItem[];
  let labelA: string;
  let labelB: string;

  if (opts.againstWorkspace) {
    if (files[1]) {
      throw new CommandError(
        "Provide exactly one file with --against-workspace (the second source is the current workspace).",
        EXIT_CODE.USAGE,
      );
    }
    if (!opts.pmRoot) {
      throw new CommandError("Cannot resolve the pm workspace root for --against-workspace.", EXIT_CODE.GENERIC_FAILURE);
    }
    beadsA = parseBeadsFileForDiff(fileA);
    beadsB = buildBeadsFromItems(await readWorkspaceItems(opts.pmRoot), { preserveIds: opts.preserveIds, filter: opts.filter });
    labelA = resolve(fileA);
    labelB = "workspace";
  } else {
    const fileB = files[1];
    if (!fileB) {
      throw new CommandError(
        "Provide two files, or one file with --against-workspace. Usage: pm beads diff <fileA> <fileB>",
        EXIT_CODE.USAGE,
      );
    }
    beadsA = parseBeadsFileForDiff(fileA);
    beadsB = parseBeadsFileForDiff(fileB);
    labelA = resolve(fileA);
    labelB = resolve(fileB);
  }

  // The workspace side is already filtered by buildBeadsFromWorkspace; passing
  // the filter into diffBeads additionally scopes the FILE side(s) by the same
  // criteria so both sides are compared on equal footing.
  const diff = diffBeads(beadsA, beadsB, opts.filter);

  if (opts.json) {
    if (opts.strict && diff.drift) process.exitCode = EXIT_CODE.GENERIC_FAILURE;
    return { a: labelA, b: labelB, ...diff };
  }

  printDiffSummary(diff, labelA, labelB);

  if (opts.strict && diff.drift) {
    throw new CommandError(
      `Drift detected: ${diff.added.length} added, ${diff.removed.length} removed, ${diff.changed.length} changed.`,
      EXIT_CODE.GENERIC_FAILURE,
    );
  }
  return { a: labelA, b: labelB, ...diff };
}

// ---------------------------------------------------------------------------
// Extension
// ---------------------------------------------------------------------------

// Flag contracts. `value_type` is the canonical FlagDefinition coercion kind
// (SDK 2026.6.10 unified `type`/`value_type`; older hosts read either).
// `--priority` deliberately stays a string flag: the override is forwarded
// verbatim to `pm create/update --priority`, which does its own validation.
const IMPORT_FLAGS: FlagDefinition[] = [
  { long: "--dialect", value_name: "file", value_type: "string", description: "Refuse incompatible producer contracts and snapshot shapes before any import write; sidecar-dependent contracts use the SDK guard." },
  { long: "--dry-run", value_type: "boolean", description: "Preview create/update/skip counts without writing" },
  { long: "--validate-only", value_type: "boolean", description: "Validate the input file then exit without importing (like `pm beads validate`, scoped to import)" },
  { long: "--upsert", value_type: "boolean", description: "Update existing items matched by their Beads id instead of creating duplicates" },
  { long: "--merge-strategy", value_name: "strategy", value_type: "string", description: "How --upsert handles a duplicate bead id: update (default) | skip | fail" },
  { long: "--batch-size", value_name: "n", value_type: "string", description: "Process the create/update pass in batches of n records (progress reporting)" },
  { long: "--filter", value_name: "expr", value_type: "string", description: "Combined row filter, e.g. `type:Bug,Feature;status:open,in_progress` (merged with --filter-status/--filter-type)" },
  { long: "--no-preserve-ids", value_type: "boolean", description: "Do not persist the original Beads id (default: preserve)" },
  { long: "--no-preserve-timestamps", value_type: "boolean", description: "Suppress unsupported source timestamp preservation warnings" },
  { long: "--type", value_name: "type", value_type: "string", description: "Override item type for all imported items" },
  { long: "--priority", value_name: "n", value_type: "string", description: "Override priority (0-4) for all items" },
  { long: "--tags", value_name: "tags", value_type: "string", description: "Comma-separated tags to add to all items" },
  { long: "--filter-status", value_name: "list", value_type: "string", description: "Only import beads whose mapped status is in this comma-separated list" },
  { long: "--filter-type", value_name: "list", value_type: "string", description: "Only import beads whose type is in this comma-separated list" },
];

const EXPORT_FLAGS: FlagDefinition[] = [
  { long: "--output", short: "-o", value_name: "file", value_type: "string", description: "Write JSONL to a file instead of stdout" },
  { long: "--dry-run", value_type: "boolean", description: "Preview the export count without writing to a file or stdout" },
  { long: "--no-preserve-ids", value_type: "boolean", description: "Emit pm ids instead of the original Beads ids (default: preserve)" },
  { long: "--filter", value_name: "expr", value_type: "string", description: "Combined row filter, e.g. `type:Bug,Feature;status:open,in_progress` (merged with --filter-status/--filter-type)" },
  { long: "--filter-status", value_name: "list", value_type: "string", description: "Only export items whose Beads status is in this comma-separated list" },
  { long: "--filter-type", value_name: "list", value_type: "string", description: "Only export items whose type is in this comma-separated list" },
];

const VALIDATE_FLAGS: FlagDefinition[] = [
  // `--json` is a host-owned global flag: extensions must not redeclare it
  // (the host rejects the registration) and must read it from ctx.global.
  { long: "--no-workspace", value_type: "boolean", description: "Skip cross-checking dependency references against the current pm workspace" },
];

const DIFF_FLAGS: FlagDefinition[] = [
  { long: "--against-workspace", value_type: "boolean", description: "Diff <file> against the current pm workspace (exported to Beads in-memory) instead of a second file" },
  // `--json` is a host-owned global flag: extensions must not redeclare it
  // (the host rejects the registration) and must read it from ctx.global.
  { long: "--strict", value_type: "boolean", description: "Exit nonzero when any drift (added/removed/changed) is found — for CI fidelity gates" },
  { long: "--no-preserve-ids", value_type: "boolean", description: "When diffing against the workspace, key on pm ids instead of the original Beads ids (default: preserve)" },
  { long: "--filter", value_name: "expr", value_type: "string", description: "Combined row filter, e.g. `type:Bug,Feature;status:open,in_progress` (merged with --filter-status/--filter-type)" },
  { long: "--filter-status", value_name: "list", value_type: "string", description: "Only compare beads whose mapped status is in this comma-separated list" },
  { long: "--filter-type", value_name: "list", value_type: "string", description: "Only compare beads whose type is in this comma-separated list" },
];

// Read the --filter-status / --filter-type pair into a RowFilter, honoring both
// the kebab-case flag and the camelCase key the runtime normalizes it to.
// Parse the combined `--filter` expression into a RowFilter. The grammar is a
// semicolon-separated list of `dimension:values` clauses, where each values
// list is comma-separated, e.g. `type:Bug,Feature;status:open,in_progress`.
// Unknown dimensions are ignored (forward-compatible). Returns an empty filter
// (no dimensions set) for an unset or blank expression.
/**
 * Parse a combined `--filter` expression into a {@link RowFilter}.
 *
 * Accepts semicolon-separated `dimension:csv` clauses (e.g.
 * `type:Bug,Feature;status:open,in_progress`); unknown dimensions are ignored
 * for forward compatibility. Returns an empty filter for an unset/blank input.
 *
 * @param raw - The raw filter expression string.
 * @returns The resolved row filter.
 */
export function parseFilterExpression(raw: string | undefined): RowFilter {
  const filter: RowFilter = { statuses: undefined, types: undefined };
  if (!raw) return filter;
  for (const clause of raw.split(";")) {
    const dim = clause.split(":");
    if (dim.length < 2) continue;
    const key = dim[0].trim().toLowerCase();
    const values = dim.slice(1).join(":"); // tolerate ids containing ':'
    const set = parseFilterCsv(values);
    if (!set) continue;
    if (key === "status" || key === "statuses") filter.statuses = set;
    else if (key === "type" || key === "types") filter.types = set;
    // Unknown dimensions are ignored so future clauses do not break older hosts.
  }
  return filter;
}

/**
 * Merge two row filters, with `override` winning per dimension.
 *
 * Used to combine the combined `--filter` expression with the granular
 * `--filter-status`/`--filter-type` flags: a granular dimension overrides the
 * combined form for that dimension only.
 *
 * @param base - The base filter (the combined `--filter` value).
 * @param override - The override filter (the granular flags).
 * @returns The merged filter.
 */
export function mergeRowFilters(base: RowFilter, override: RowFilter): RowFilter {
  return {
    statuses: override.statuses ?? base.statuses,
    types: override.types ?? base.types,
  };
}

/**
 * Resolve a {@link RowFilter} from the export/import options bag.
 *
 * Combines the granular `--filter-status`/`--filter-type` flags with the
 * combined `--filter` expression (granular wins per dimension).
 *
 * @param options - The raw option object from the command handler.
 * @returns The resolved row filter.
 */
export function parseRowFilter(options: Record<string, unknown>): RowFilter {
  const granular = {
    statuses: parseFilterCsv(optionString(options, "filter-status", "filterStatus")),
    types: parseFilterCsv(optionString(options, "filter-type", "filterType")),
  };
  const combined = parseFilterExpression(optionString(options, "filter"));
  return mergeRowFilters(combined, granular);
}

/**
 * Parse `--merge-strategy`, defaulting to `update`.
 *
 * Throws {@link CommandError} (USAGE) on an unrecognized value so a typo fails
 * loudly rather than silently falling back to the default.
 *
 * @param options - The raw option object from the command handler.
 * @returns The resolved merge strategy.
 */
export function parseMergeStrategy(options: Record<string, unknown>): MergeStrategy {
  const raw = optionString(options, "merge-strategy", "mergeStrategy");
  if (raw === undefined) return "update";
  const v = raw.toLowerCase();
  if ((MERGE_STRATEGIES as readonly string[]).includes(v)) return v as MergeStrategy;
  throw new CommandError(
    `Unknown --merge-strategy "${raw}". Valid values: ${MERGE_STRATEGIES.join(", ")}.`,
    EXIT_CODE.USAGE,
  );
}

/**
 * Resolve `--preserve-timestamps` / `--no-preserve-timestamps` (default ON).
 *
 * @param options - The raw option object from the command handler.
 * @returns Whether source bead timestamps should be preserved on import.
 */
export function resolvePreserveTimestamps(options: Record<string, unknown>): boolean {
  if (options["no-preserve-timestamps"] === true || options["noPreserveTimestamps"] === true) return false;
  for (const k of ["preserveTimestamps", "preserve-timestamps"]) {
    const v = options[k];
    if (v !== undefined) return v !== false && v !== "false" && v !== "0";
  }
  return true;
}

/**
 * Parse a positive-integer option honoring both kebab and camel spellings.
 *
 * Throws {@link CommandError} (USAGE) when the option is set but not a positive
 * integer; returns `undefined` when unset.
 *
 * @param options - The raw option object from the command handler.
 * @param keys - The keys to try (kebab or camel).
 * @returns The parsed positive integer, or `undefined` when unset.
 */
export function parsePositiveIntOption(options: Record<string, unknown>, ...keys: string[]): number | undefined {
  const raw = keys.map((key) => options[key]).find((value) => value !== undefined);
  if (raw === undefined) return undefined;
  const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw) : Number.NaN;
  if (!Number.isInteger(n) || n <= 0) {
    throw new CommandError(
      `Invalid value for --${keys[0]}: "${String(raw)}". Must be a positive integer.`,
      EXIT_CODE.USAGE,
    );
  }
  return n;
}

/**
 * Options governing one Beads export, normalized from the CLI flag bag.
 */
export interface ExportOptions {
  /** When true, preview the export without writing a file. */
  dryRun: boolean;
  /** When true, re-emit the original bead id rather than the pm item id. */
  preserveIds: boolean;
  /** Output file path (stdout when unset). */
  output?: string;
  /** Status/type filter narrowing which items are exported. */
  filter: RowFilter;
}

/** Normalize the export flags into {@link ExportOptions}. `output` accepts `--output` or
 * `-o`; when neither is given the export goes to stdout. */
export function parseExportOptions(options: Record<string, unknown>): ExportOptions {
  return {
    dryRun: readBoolOption(options, "dry-run", "dryRun"),
    preserveIds: resolvePreserveIds(options),
    output: optionString(options, "output", "o"),
    filter: parseRowFilter(options),
  };
}

/** Refuse a supplied but unusable dialect guard instead of silently disabling it. */
function parseDialectOption(options: Record<string, unknown>): string | undefined {
  if (!Object.hasOwn(options, "dialect")) return undefined;
  const value = options.dialect;
  if (typeof value !== "string" || !value.trim()) throw new BeadsDialectRefusal("invalid_contract", "Pass a nonempty producer contract file to --dialect.");
  return value;
}

/** Normalize the import flags into ImportOptions. Throws for a bad merge strategy, batch size
 * or dialect, so the handler never sees a half-parsed option. */
function parseImportOptions(options: Record<string, unknown>, author: string): ImportOptions {
  return {
    author,
    dryRun: readBoolOption(options, "dry-run", "dryRun"),
    validateOnly: readBoolOption(options, "validate-only", "validateOnly"),
    upsert: readBoolOption(options, "upsert"),
    mergeStrategy: parseMergeStrategy(options),
    batchSize: parsePositiveIntOption(options, "batch-size", "batchSize"),
    dialect: parseDialectOption(options),
    preserveIds: resolvePreserveIds(options),
    preserveTimestamps: resolvePreserveTimestamps(options),
    typeOverride: optionString(options, "type"),
    priorityOverride: optionString(options, "priority"),
    tagsOverride: optionString(options, "tags"),
    filter: parseRowFilter(options),
  };
}

/** Normalize the diff flags into DiffOptions. `--json` is read from the host's global
 * options, not the extension's own, because only the host may declare that flag. */
export function parseDiffOptions(
  options: Record<string, unknown>,
  global: Record<string, unknown> = {},
  pmRoot?: string,
): DiffOptions {
  return {
    // `--json` is a host-owned global flag: extensions must not redeclare it
    // (the host rejects the registration) and must read it from ctx.global.
    json: readBoolOption(global, "json"),
    strict: readBoolOption(options, "strict"),
    againstWorkspace: readBoolOption(options, "against-workspace", "againstWorkspace"),
    preserveIds: resolvePreserveIds(options),
    filter: parseRowFilter(options),
    pmRoot,
  };
}

// ---------------------------------------------------------------------------
// Argument helpers
// ---------------------------------------------------------------------------

// Resolve the import input file from the raw command args: the first positional
// (non-flag) argument. Flags (e.g. `--dry-run`, `--type Task`) may trail the
// path in the raw args array, so we skip flags and their values.
// Other Beads commands can supply additional flags that consume a value.
/** Resolve the import input file from the raw command args: the first positional
 * (non-flag) argument. Flags (e.g. `--dry-run`, `--type Task`) may trail the
 * path in the raw args array, so we skip flags and their values.
 * Other Beads commands can supply additional flags that consume a value. */
export function resolveImportInputFile(args: unknown, extraValueFlags: readonly string[] = []): string | undefined {
  if (!Array.isArray(args)) return undefined;
  const valueFlags = new Set([
    "--type", "--priority", "--tags",
    "--filter", "--filter-status", "--filter-type",
    "--merge-strategy", "--batch-size", "--file", "--dialect",
    ...extraValueFlags,
  ]);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (typeof a !== "string") continue;
    if (a.startsWith("-")) {
      if (valueFlags.has(a)) i++;
      continue;
    }
    return a;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// SDK authoring builders — local identity stand-ins.
//
// `@unbrained/pm-cli/sdk/authoring` ships zero-cost identity builders
// (`defineImporter`, `defineExporter`, `defineCommand`, `defineItemField`, …)
// whose value is entirely at the type level: they contract-check each
// registration literal against the host surface and preserve its narrow
// literal type, so a malformed definition is caught at edit time instead of at
// activation. They are plain identity functions (`x => x`).
//
// They are declared here as local stand-ins constrained by the real SDK
// contract types (imported type-only above) rather than imported as values, so
// this package keeps its type-only dependency on `@unbrained/pm-cli` and the
// published `dist/index.js` carries no static runtime module edge to the CLI —
// it remains standalone-runnable. This mirrors the established `defineExtension`
// stand-in pattern (commit a80a113): identical type-level contract checking and
// literal preservation, no runtime edge. Importing the builder values as static
// runtime imports would break that design and is a behaviour change we do not
// ship silently.
// ---------------------------------------------------------------------------
const defineExtension = <TModule extends ExtensionModule>(module: TModule): TModule => module;
const defineCommand = <TDefinition extends CommandDefinition>(definition: TDefinition): TDefinition => definition;
const defineImporter = (importer: Importer): Importer => importer;
const defineExporter = (exporter: Exporter): Exporter => exporter;
const defineItemField = <TField extends SchemaFieldDefinition>(field: TField): TField => field;

export default defineExtension({
  name: "pm-beads",
  version: "2027.1.1",

  activate(host: ExtensionApi) {
    const api = commandsWithPackageTypes(host);
    registerIdentityMigrationCommand(api);
    registerReconcileCommands(api);
    registerOutgoingCommands(api);
    registerSidecarCommands(api);
    registerTransferCommands(api);
    registerRepairCommands(api);
    registerForecastCommands(api);
    // -----------------------------------------------------------------------
    // schema — declare the bead_id provenance field
    // -----------------------------------------------------------------------
    api.registerItemFields([
      defineItemField({ name: "bead_id", type: "string", optional: true }),
    ]);

    // -----------------------------------------------------------------------
    // importer — `pm beads import <file>` (native import pipeline)
    //
    // The fail-fast malformed-input gate runs INSIDE runImport (see
    // assertBeadsImportable), not on the single-winner preflight surface, so
    // it holds even when a co-installed package owns the preflight slot.
    //
    // The third ImportExportRegistrationOptions argument (SDK 2026.6.10+) makes
    // the auto-created `beads import` command a first-class one: description,
    // flags, examples and failure hints surface in `--help` and in runtime
    // contracts. Older hosts simply ignore the extra argument.
    // -----------------------------------------------------------------------
    api.registerImporter(
      "beads",
      defineImporter(async (ctx: ImportExportContext) => {
        const file = resolveImportInputFile(ctx.args) ?? optionString(ctx.options, "file");
        return runImport(file, ctx.pm_root, parseImportOptions(ctx.options, beadsMutationAuthor(ctx.global.author)));
      }),
      {
        description:
          "Import work items from a Beads JSONL file into pm. Each JSON line becomes a pm item; " +
          "the original Beads id, blocker edges, parent links and timestamps are preserved. " +
          "The file is structurally validated up front — a malformed file aborts before any item is written.",
        intent: "import Beads JSONL work items as pm items",
        examples: [
          "pm beads import items.jsonl",
          "pm beads import data.jsonl --dry-run",
          "pm beads import data.jsonl --validate-only",
          "pm beads import data.jsonl --upsert",
          "pm beads import data.jsonl --upsert --merge-strategy skip",
          'pm beads import data.jsonl --filter "type:Bug;status:open"',
          "pm beads import big.jsonl --batch-size 100",
          "pm beads import data.jsonl --filter-status open,in_progress",
        ],
        failure_hints: [
          "Run `pm beads validate <file>` to see the structural errors that blocked the import.",
          "Use --validate-only to run that gate without importing.",
        ],
        arguments: [
          { name: "file", required: true, description: "Path to the Beads JSONL source file." },
        ],
        flags: IMPORT_FLAGS,
      },
    );

    // -----------------------------------------------------------------------
    // exporter — `pm beads export` (serialize pm items back to Beads JSONL)
    // -----------------------------------------------------------------------
    api.registerExporter(
      "beads",
      defineExporter(async (ctx: ImportExportContext) => {
        return runExport(ctx.pm_root, parseExportOptions(ctx.options));
      }),
      {
        description:
          "Serialize pm items back to Beads JSONL, preserving the original Beads id (when present) " +
          "and emitting dependency/blocker edges.",
        intent: "export pm items as Beads JSONL",
        examples: [
          "pm beads export",
          "pm beads export --output items.jsonl",
          'pm beads export --filter "type:Bug;status:open"',
          "pm beads export --filter-type Bug",
          "pm beads export --dry-run",
        ],
        flags: EXPORT_FLAGS,
      },
    );

    // -----------------------------------------------------------------------
    // command — legacy `pm beads-import <file>` alias (rich flag help).
    // Named distinctly from the `beads` importer so the two do not collide on
    // the auto-created `beads import` command handler. Delegates to the same
    // import core, so behavior is identical.
    // -----------------------------------------------------------------------
    api.registerCommand(defineCommand({
      name: "beads-import",
      description:
        "Import work items from a Beads JSONL file into pm (alias of `pm beads import`). " +
        "Each JSON line becomes a pm item; the original Beads id and blocker edges are preserved.",
      intent: "import Beads JSONL work items as pm items",
      examples: [
        "pm beads import items.jsonl",
        "pm beads import data.jsonl --dry-run",
        "pm beads import data.jsonl --validate-only",
        "pm beads import data.jsonl --upsert",
        "pm beads import data.jsonl --upsert --merge-strategy skip",
        "pm beads import data.jsonl --type Task --priority 2",
        'pm beads import data.jsonl --filter "type:Bug;status:open"',
        "pm beads import data.jsonl --filter-status open,in_progress",
        "pm beads import data.jsonl --filter-type Bug",
        "pm beads import big.jsonl --batch-size 100",
        "pm beads import data.jsonl --no-preserve-ids",
        "pm beads import data.jsonl --no-preserve-timestamps",
      ],
      arguments: [
        { name: "file", required: true, description: "Path to the Beads JSONL source file." },
      ],
      flags: IMPORT_FLAGS,
      async run(ctx: CommandHandlerContext) {
        const file = resolveImportInputFile(ctx.args) ?? optionString(ctx.options, "file");
        return runImport(file, ctx.pm_root, parseImportOptions(ctx.options, beadsMutationAuthor(ctx.global.author)));
      },
    }));

    // -----------------------------------------------------------------------
    // command — legacy `pm beads-export` alias (rich flag help).
    // -----------------------------------------------------------------------
    api.registerCommand({
      name: "beads-export",
      description:
        "Serialize pm items back to Beads JSONL (alias of `pm beads export`). " +
        "Preserves the original Beads id (when present) and emits dependency/blocker edges.",
      intent: "export pm items as Beads JSONL",
      examples: [
        "pm beads export",
        "pm beads export --output items.jsonl",
        "pm beads export --dry-run",
        'pm beads export --filter "type:Bug;status:open"',
        "pm beads export --filter-status open,in_progress",
        "pm beads export --filter-type Bug",
        "pm beads export --no-preserve-ids",
      ],
      flags: EXPORT_FLAGS,
      async run(ctx: CommandHandlerContext) {
        return runExport(ctx.pm_root, parseExportOptions(ctx.options));
      },
    });

    // -----------------------------------------------------------------------
    // command — validate a Beads JSONL file before import: structural lint of
    // malformed lines, missing required fields, unknown statuses, and dangling
    // dependency references. Exits nonzero on any structural error (warnings
    // alone keep a zero exit). Registered under BOTH the canonical
    // `pm beads validate` (the `beads` group only gets import/export from the
    // importer/exporter, so validate needs an explicit command) and the
    // hyphenated `pm beads-validate` alias. A single shared definition keeps
    // the two forms from drifting.
    // -----------------------------------------------------------------------
    const makeValidateCommand = (name: string) => ({
      name,
      description:
        "Validate a Beads JSONL file before import. Reports invalid JSON, missing titles, " +
        "unknown statuses, and dangling dependency references; exits nonzero on errors.",
      intent: "validate a Beads JSONL file before import",
      examples: [
        "pm beads validate items.jsonl",
        "pm beads validate items.jsonl --json",
        "pm beads validate items.jsonl --no-workspace",
      ],
      arguments: [
        { name: "file", required: true, description: "Path to the Beads JSONL file to validate." },
      ],
      flags: VALIDATE_FLAGS,
      async run(ctx: CommandHandlerContext) {
        const options = ctx.options;
        // `--json` is a host-owned global flag: extensions must not redeclare
        // it (the host rejects the registration) and must read it from
        // ctx.global so the structured report is returned (and rendered by
        // the runtime) instead of the human listing. The spread yields a fresh
        // object literal, which — unlike the GlobalOptions interface — is
        // assignable to the Record<string, unknown> readBoolOption reads
        // through; spreading undefined still yields {} if a host omits it.
        const json = readBoolOption({ ...ctx.global }, "json");
        // Cross-workspace dependency check is ON by default; --no-workspace opts out.
        const workspace = resolveWorkspaceCheck(options);
        return runValidate(ctx.args?.[0], { json, workspace, pmRoot: ctx.pm_root });
      },
    });
    api.registerCommand(makeValidateCommand("beads validate"));
    api.registerCommand(makeValidateCommand("beads-validate"));

    // -----------------------------------------------------------------------
    // command — `pm beads diff` (and the `pm beads-diff` rich-help alias):
    // audit round-trip fidelity by comparing two Beads JSONL files, or a file
    // against the current pm workspace (`--against-workspace`, serialized to
    // beads in-memory via the shared export core). Pure read-only. Per-bead
    // classification (added/removed/changed-fields/unchanged) keyed on bead id;
    // human summary by default, structured object under `--json`. Exits nonzero
    // only under `--strict` when drift is found (a CI fidelity gate). A single
    // shared definition keeps the canonical and hyphenated forms from drifting
    // (`beads` group commands need an explicit registerCommand to exist).
    // -----------------------------------------------------------------------
    const makeDiffCommand = (name: string) => ({
      name,
      description:
        "Compare two Beads JSONL files (or a file against the current pm workspace) and report per-bead " +
        "drift — added, removed, changed (which fields), unchanged — to audit round-trip fidelity.",
      intent: "diff two Beads sources to audit round-trip fidelity",
      examples: [
        "pm beads diff before.jsonl after.jsonl",
        "pm beads diff exported.jsonl --against-workspace",
        "pm beads diff a.jsonl b.jsonl --json",
        "pm beads diff a.jsonl b.jsonl --strict",
        'pm beads diff a.jsonl b.jsonl --filter "type:Bug;status:open"',
        "pm beads diff a.jsonl b.jsonl --filter-status open,in_progress",
        "pm beads diff a.jsonl b.jsonl --filter-type Bug",
      ],
      arguments: [
        { name: "source", required: true, description: "First Beads JSONL file." },
        {
          name: "target",
          required: false,
          description: "Second Beads JSONL file; omit with --against-workspace.",
        },
      ],
      flags: DIFF_FLAGS,
      async run(ctx: CommandHandlerContext) {
        // See the validate handler for why ctx.global is spread: `--json` is a
        // host-owned global read through ctx.global, and the spread keeps the
        // read runtime-tolerant and assignable to Record<string, unknown>.
        return runDiff(ctx.args, parseDiffOptions(ctx.options, { ...ctx.global }, ctx.pm_root));
      },
    });
    api.registerCommand(makeDiffCommand("beads diff"));
    api.registerCommand(makeDiffCommand("beads-diff"));
  },
});
