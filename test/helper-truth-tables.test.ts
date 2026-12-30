/**
 * Truth-table tests for the pure mapping helpers' individual branch arms, plus
 * the option-fallback arms of the registered handlers (an omitted options bag,
 * an explicit configuration file key when args carry no positional, and CSV/filter
 * grammar corner cases). These arms are individually unreachable through the
 * end-to-end scenarios and are driven directly here.
 */

import assert from "node:assert/strict";
import { scratchTracker } from "./support/tracker.ts";
import test from "node:test";

import {
  beadCloseReason,
  beadTitle,
  describeRepairFailure,
  beadPassesFilter,
  buildBeadIndex,
  decodeBeadId,
  errorMessage,
  mapPriority,
  mapStatus,
  normalizeDiffField,
  parseFilterExpression,
  resolveImportInputFile,
  stripBeadIdMarker,
  pmStatusToBeads,
  pmItemToBead,
  metadataToPmItems,
  pmItemPassesFilter,
  validateBeadsImportText,
  validateBeadsText,
} from "../index.ts";
import {envelope, harness, jsonl, runCommand, runConfiguredImport, runExport, runImport, stubScenario} from "./helpers.ts";
import { isHostOutputSuppressed } from "@unbrained/pm-cli/sdk";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

// Exact alias → canonical-status pairs, driven from the mapStatus table so a
// wrong mapping cannot pass by landing in the valid set.
const MAP_STATUS_TABLE: ReadonlyArray<readonly [string, string]> = [
  ["open", "open"],
  ["todo", "open"],
  ["new", "open"],
  ["in_progress", "in_progress"],
  ["wip", "in_progress"],
  ["doing", "in_progress"],
  ["blocked", "blocked"],
  ["on_hold", "blocked"],
  ["closed", "closed"],
  ["done", "closed"],
  ["complete", "closed"],
  ["canceled", "canceled"],
  ["cancelled", "canceled"],
  ["draft", "draft"],
];

test("mapStatus normalizes every alias to its exact canonical status and degrades unknown/blank/absent values to open", () => {
  assert.equal(mapStatus(undefined), "open");
  assert.equal(mapStatus(null), "open");
  assert.equal(mapStatus(""), "open");
  assert.equal(mapStatus("   "), "open");
  for (const [alias, expected] of MAP_STATUS_TABLE) {
    assert.equal(mapStatus(alias), expected, `mapStatus(${JSON.stringify(alias)})`);
    assert.equal(mapStatus(` ${alias.toUpperCase()} `), expected, `mapStatus(${JSON.stringify(alias)}) with padding/case`);
  }
  assert.equal(mapStatus("wat"), "open", "unknown statuses never invent a state");
});

test("beadTitle resolves either title spelling and degrades missing fields to an empty string, never 'undefined'", () => {
  assert.equal(beadTitle({}), "");
  assert.equal(beadTitle({ title: undefined, name: undefined }), "");
  assert.equal(beadTitle({ title: "", name: "" }), "");
  const nullish = { title: null, name: null } as unknown as Parameters<typeof beadTitle>[0];
  assert.equal(beadTitle(nullish), "");
  assert.equal(beadTitle({ title: "  T  ", name: "N" }), "T");
  assert.equal(beadTitle({ name: "  N  " }), "N");
  assert.equal(beadTitle({ title: "T", name: "N" }), "T", "title wins over name");
});

test("pmStatusToBeads inverts every canonical pm status and defaults to open", () => {
  assert.equal(pmStatusToBeads(undefined), "open");
  assert.equal(pmStatusToBeads(""), "open");
  assert.equal(pmStatusToBeads("OPEN"), "open");
  assert.equal(pmStatusToBeads("In_Progress"), "in_progress");
  assert.equal(pmStatusToBeads("blocked"), "blocked");
  assert.equal(pmStatusToBeads("closed"), "closed");
  assert.equal(pmStatusToBeads("canceled"), "canceled");
  assert.equal(pmStatusToBeads("draft"), "draft");
  assert.equal(pmStatusToBeads("mystery"), "open");
});

test("mapPriority clamps, reads numeric prefixes, and rejects non-numeric input", () => {
  assert.equal(mapPriority(undefined), undefined);
  // The null guard is for untyped JS callers; driven via the same escape hatch.
  assert.equal(mapPriority(null as unknown as number), undefined);
  assert.equal(mapPriority(3), "3");
  assert.equal(mapPriority(-1), "0", "below-scale values clamp to 0");
  assert.equal(mapPriority(9), "4", "above-scale values clamp to 4");
  assert.equal(mapPriority("2abc"), "2", "the leading numeric prefix is honored");
  assert.equal(mapPriority("nope"), undefined);
});

test("decodeBeadId honors present metadata and accepts only historical description envelopes", () => {
  assert.equal(decodeBeadId({ bead_id: "bd-schema" }), "bd-schema");
  assert.equal(decodeBeadId({ bead_id: "   ", description: "[bead_id: bd-marker]" }), undefined,
    "a present whitespace-only field disables the legacy fallback");
  assert.equal(decodeBeadId({ body: "text\n[bead_id: bd-in-body]" }), undefined);
  assert.equal(decodeBeadId({ description: "plain" }), undefined);
});

test("stripBeadIdMarker maps absent text to an empty string", () => {
  assert.equal(stripBeadIdMarker(undefined), "");
  assert.equal(stripBeadIdMarker(""), "");
});

test("pmItemToBead titles an untitled item instead of emitting an empty title", () => {
  const bead = pmItemToBead({ id: "pm-1" }, new Map(), true);
  assert.equal(bead.title, "(untitled)");
});

test("parseFilterExpression ignores clauses without a separator and clauses with empty value lists", () => {
  const f = parseFilterExpression("type:Bug;no-separator;status:");
  assert.deepEqual([...f.types!], ["bug"]);
  assert.equal(f.statuses, undefined, "an empty CSV yields no constraint");
  // Values tolerate ':' inside ids (e.g. external keys).
  const keyed = parseFilterExpression("status:in_progress");
  assert.deepEqual([...keyed.statuses!], ["in_progress"]);
});

test("resolveImportInputFile skips non-string tokens and the values of known flags", () => {
  assert.equal(resolveImportInputFile([42, "--type", "Task", "real.jsonl"]), "real.jsonl",
    "non-strings are skipped and flag values are not mistaken for positionals");
  assert.equal(resolveImportInputFile(["--batch-size"]), undefined, "a trailing value-flag has no positional after it");
  assert.equal(resolveImportInputFile([]), undefined);
  assert.equal(resolveImportInputFile(undefined), undefined);
});

// --- Handler fallback arms --------------------------------------------------

test("the configured importer falls back to the file key when args carry no positional", async t => {
  const ext = await harness();
  t.after(() => ext.deactivate());
  const { pmRoot, client } = await scratchTracker(t, "beads-configured-import-", { author: "fixture" });
  const file = join(pmRoot, "in.jsonl");
  writeFileSync(file, jsonl([{ id: "bd-opt", title: "Via option" }]), "utf-8");
  await assert.rejects(runImport(ext, { options: { file }, pmRoot }), { code: "unknown_option" });
  assert.equal((await runConfiguredImport(ext, "beads import", pmRoot, file)).imported, 1);
  assert.deepEqual((await client.listAllComplete()).items.map(item => item.bead_id), ["bd-opt"]);
});

test("a default import links dependencies on items that are already in the workspace", async t => {
  const ext = await harness();
  t.after(() => ext.deactivate());
  const { dir, pmRoot, client } = await scratchTracker(t, "beads-workspace-deps-", { author: "fixture", subdir: "tracker" });
  await client.schema("add-type", { name: "Experiment" });
  const file = join(dir, "in.jsonl");
  writeFileSync(file, jsonl([{ id: "bd-task", title: "Task" }, { id: "bd-custom", title: "Custom" }]), "utf-8");
  await runImport(ext, { pmRoot, args: [file], options: {} });
  const ids = new Map((await client.listAllComplete()).items.map(item => [item.bead_id, item.id]));
  await client.update(ids.get("bd-custom")!, { type: "Experiment" });
  writeFileSync(file, jsonl([{ id: "bd-new", title: "New", dependencies: ["bd-task", "bd-custom"] }]), "utf-8");
  assert.equal((await runImport(ext, { pmRoot, args: [file], options: {} })).dependencies, 2);
  const added = (await client.listAllComplete()).items.find(item => item.bead_id === "bd-new");
  assert.deepEqual(added?.dependencies?.map(edge => edge.id).sort(), [ids.get("bd-task"), ids.get("bd-custom")].sort());

  // A row that the filter leaves out is not created, so its id means the workspace item.
  writeFileSync(file, jsonl([{ id: "bd-task", title: "Task", issue_type: "task" },
    { id: "bd-bug", title: "Bug", issue_type: "bug", dependencies: ["bd-task"] }]), "utf-8");
  assert.equal((await runImport(ext, { pmRoot, args: [file], options: { "filter-type": "bug" } })).dependencies, 1);
  // Both rows are created without ids here. The dependency must not fall back to the older bd-task.
  assert.equal((await runImport(ext, { pmRoot, args: [file], options: { "no-preserve-ids": true } })).dependencies, 0);
  // Parents are checked against the workspace, so they keep meaning the older item.
  writeFileSync(file, jsonl([{ id: "bd-task", title: "Task" }, { id: "bd-child", title: "Child", parent: "bd-task" }]), "utf-8");
  assert.equal((await runImport(ext, { pmRoot, args: [file], options: { "no-preserve-ids": true } })).parents, 1);
  assert.equal((await client.listAllComplete()).items.find(item => item.title === "Child")?.parent, ids.get("bd-task"));
});

test("a dry run with dependencies needs no tracker", async t => {
  const ext = await harness();
  t.after(() => ext.deactivate());
  const { dir } = await scratchTracker(t, "beads-dry-deps-", { author: "fixture", subdir: "tracker" });
  const file = join(dir, "in.jsonl");
  writeFileSync(file, jsonl([{ id: "bd-a", title: "A" }, { id: "bd-b", title: "B", dependencies: ["bd-a"] }]), "utf-8");
  assert.equal((await runImport(ext, { pmRoot: join(dir, "missing"), args: [file], options: { "dry-run": true } })).wouldImport, 2);
});

test("handlers tolerate an entirely omitted options bag", async () => {
  const ext = await harness();
  const s = stubScenario({ listEnvelope: envelope([{ id: "pm-1", title: "One", status: "open" }]) });
  try {
    const exported = (await runExport(ext, { pmRoot: join(s.dir, "ws") })) as { suppressed?: boolean };
    assert.ok(isHostOutputSuppressed(exported), "stdout export suppresses the host payload");
    void runCommand;
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

test("exporting an empty workspace writes nothing to stdout and still reports success", async () => {
  const ext = await harness();
  const s = stubScenario({ listEnvelope: envelope([]) });
  try {
    const exported = (await runExport(ext, { options: {}, pmRoot: join(s.dir, "ws") })) as { suppressed?: boolean };
    assert.ok(isHostOutputSuppressed(exported));
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

test("errorMessage renders Error messages and stringifies non-Error throwables", () => {
  assert.equal(errorMessage(new Error("boom")), "boom");
  assert.equal(errorMessage("plain string"), "plain string");
  assert.equal(errorMessage(42), "42");
});

test("beadCloseReason falls past blank closure fields to real provenance", () => {
  assert.equal(
    beadCloseReason({ close_reason: "  ", resolution: "", state_reason: undefined }, "bd-9"),
    "Imported from Beads record bd-9 (source status: closed)",
    "whitespace-only closure fields are treated as absent",
  );
});

test("normalizeDiffField reads the deadline from every supported alias", () => {
  assert.equal(normalizeDiffField({ deadline: "2030-01-01" }, "deadline"), "2030-01-01");
  assert.equal(normalizeDiffField({ due_date: "2030-01-01" }, "deadline"), "2030-01-01");
  assert.equal(normalizeDiffField({ due_at: "2030-01-01" }, "deadline"), "2030-01-01");
  assert.equal(normalizeDiffField({}, "deadline"), "");
});

test("parseFilterCsv treats an all-blank value list as no constraint", () => {
  const f = parseFilterExpression("status: , , ");
  assert.equal(f.statuses, undefined);
});

test("beadPassesFilter defaults an absent type to Task before matching", () => {
  assert.equal(beadPassesFilter({ title: "No type" }, undefined, { types: new Set(["task"]) }), true);
  assert.equal(beadPassesFilter({ title: "No type" }, undefined, { types: new Set(["bug"]) }), false);
});

test("buildBeadIndex skips id-less workspace items and keeps the first occurrence", () => {
  const index = buildBeadIndex([
    { description: "no id here" },
    { id: "pm-1", description: "[bead_id: bd-1]", status: "open" },
    { id: "pm-2", description: "[bead_id: bd-1]", status: "closed" },
  ]);
  assert.equal(index.size, 1);
  assert.equal(index.get("bd-1")?.pmId, "pm-1", "first write wins so the oldest item is the stable target");
});

test("metadataToPmItems narrows unknown metadata fields and drops non-strings", () => {
  const items = metadataToPmItems([
    { bead_id: "bd-str", description: "[bead_id: x]", body: "body text" },
    { bead_id: 7, description: 9, body: null },
  ]);
  assert.deepEqual(items, [
    { bead_id: "bd-str", description: "[bead_id: x]", body: "body text" },
    { bead_id: "", description: undefined, body: undefined },
  ]);
});

test("pmItemPassesFilter defaults an absent item type to Task before matching", () => {
  assert.equal(pmItemPassesFilter({ status: "open" } as never, { types: new Set(["task"]) }), true);
  assert.equal(pmItemPassesFilter({ status: "open" } as never, { types: new Set(["bug"]) }), false);
});

test("describeRepairFailure prefers spawn errors, then stderr, then the bare exit status", () => {
  assert.equal(describeRepairFailure({ error: new Error("spawn gone"), stderr: "ignored", status: 2 }), "spawn gone");
  assert.equal(describeRepairFailure({ stderr: "  exploded \n", status: 2 }), "exploded");
  assert.equal(describeRepairFailure({ status: null }), "exit unknown");
  assert.equal(describeRepairFailure({ status: 9 }), "exit 9");
});

test("stubScenario restores pre-existing stub env vars on teardown, so nested scenarios compose", () => {
  const outer = stubScenario({ listEnvelope: envelope([]) });
  const outerScenario = process.env.PM_STUB_SCENARIO;
  const outerLog = process.env.STUB_PM_LOG;
  try {
    assert.ok(outerScenario && outerLog, "the outer scenario wires its env");
    const inner = stubScenario({ listEnvelope: envelope([]) });
    try {
      assert.notEqual(process.env.PM_STUB_SCENARIO, outerScenario);
    } finally {
      inner.restorePath();
    }
    // The inner teardown restored the OUTER wiring instead of clearing it.
    assert.equal(process.env.PM_STUB_SCENARIO, outerScenario);
    assert.equal(process.env.STUB_PM_LOG, outerLog);
  } finally {
    outer.restorePath();
  }
  // The outermost teardown, having captured undefined, clears the variables.
  assert.equal(process.env.PM_STUB_SCENARIO, undefined);
  assert.equal(process.env.STUB_PM_LOG, undefined);
});

/** List what the import check reports for these rows. */
async function report(...rows: Record<string, unknown>[]) {
  return (await validateBeadsImportText(jsonl(rows))).issues.filter(issue => issue.code !== "duplicate_id")
    .map(issue => [issue.line, issue.code, issue.message]);
}

test("malformed rows are reported by line and never stop an import halfway", async t => {
  // JSON can hold an object whose own toString is no function, which String() cannot convert.
  const odd = { toString: 1 };
  for (const title of [odd, { text: "A" }, ["A"], true, false]) {
    assert.deepEqual(await report({ id: "bd-a", title: "A" }, { id: "bd-b", title, name: "B" }), [[2, "missing_title", "title must be text or a number"]]);
  }
  assert.deepEqual(await report({ id: "bd-a", title: 5 }, { id: "bd-b", title: null, name: "B" }, { id: "bd-c", title: 0 }), []);
  assert.equal(beadTitle({ title: 0, name: "B" } as never), "0");
  assert.deepEqual((await report({ id: "bd-a", title: "A", blocked_by: odd })).map(issue => issue[1]), ["dangling_dependency"]);

  const ext = await harness();
  t.after(() => ext.deactivate());
  const { dir, pmRoot } = await scratchTracker(t, "beads-odd-rows-", { author: "fixture", subdir: "tracker" });
  const file = join(dir, "in.jsonl");
  writeFileSync(file, jsonl([{ id: "bd-a", title: "A" }, { id: "bd-b", title: "B", status: odd, priority: odd, assignee: odd, labels: [odd] }])
    + `{"id":"bd-c","title":"C","status":${"[".repeat(20_000)}${"]".repeat(20_000)}}\n`, "utf-8");
  assert.equal((await runImport(ext, { pmRoot, args: [file] })).imported, 3);
});

test("an import refuses a blocks edge that the blocked row does not list", async t => {
  const lost = (id: string, blocked: string) => [1, "unsupported_blocks", `"blocks" is not imported from this row; list ${id} in "blocked_by" of "${blocked}"`];
  const b = { id: "bd-b", title: "B" };
  assert.deepEqual(await report({ id: "bd-a", title: "A", blocks: ["bd-b", "bd-c"] }, { ...b, blocked_by: "bd-a" }), [lost('"bd-a"', "bd-c")]);
  assert.deepEqual(await report({ id: "bd-a", title: "A", blocks: "bd-b" }, b), [lost('"bd-a"', "bd-b")]);
  assert.deepEqual(await report({ title: "A", blocks: "bd-b" }, b), [lost("its id", "bd-b")]);
  assert.deepEqual(await report({ id: "bd-a", title: "A", blocks: [] }, { ...b, blocks: "" }), []);
  // The last row of an item wins, so each of them must list the edge. Other errors do not hide the report.
  assert.deepEqual(await report({ id: "bd-a", title: "A", blocks: "bd-b" }, { ...b, blocked_by: "bd-a" }, b, { title: "" }),
    [[4, "missing_title", "missing required field: title"], lost('"bd-a"', "bd-b")]);
  assert.deepEqual((await report({ id: "bd-a", title: "A", blocks: "bd-b" }, { ...b, parent: "bd-none" })).map(issue => issue[0]), [1, 0]);

  // Only the blocked row counts for a filter, because an upsert replaces its dependencies.
  const ext = await harness();
  t.after(() => ext.deactivate());
  const { dir, pmRoot } = await scratchTracker(t, "beads-blocks-", { author: "fixture", subdir: "tracker" });
  const file = join(dir, "in.jsonl");
  writeFileSync(file, jsonl([{ id: "bd-a", title: "A", status: "closed", blocks: "bd-b" }, { ...b, status: "closed" }, { id: "bd-c", title: "C", blocks: "bd-a" },
    { title: "No id", status: "closed", blocks: "bd-c" }]), "utf-8");
  assert.equal((await runImport(ext, { pmRoot, args: [file], options: { "filter-status": "open" } })).imported, 1);
  await assert.rejects(runImport(ext, { pmRoot, args: [file] }), /unsupported_blocks/);
  writeFileSync(file, jsonl([{ id: "bd-a", title: "A", status: "closed", blocks: "bd-b" }, { ...b, status: "constructor" }]), "utf-8");
  await assert.rejects(runImport(ext, { pmRoot, args: [file], options: { upsert: true, "filter-status": "open" } }), /unsupported_blocks/);
  // The structural check stays usable for snapshots, which keep the field as it is.
  assert.equal(validateBeadsText(jsonl([{ id: "bd-a", title: "A", blocks: "bd-b" }, b])).valid, true);
});

test("an exported bead takes the deadline from either name", () => {
  const item = { id: "pm-1", title: "T", type: "Task", status: "open", priority: 2 };
  assert.equal(pmItemToBead({ ...item, deadline: "2030-01-01" } as never, new Map(), true).deadline, "2030-01-01");
  assert.equal(pmItemToBead({ ...item, due_date: "2030-02-02" } as never, new Map(), true).deadline, "2030-02-02");
  assert.equal("deadline" in pmItemToBead(item as never, new Map(), true), false);
});
