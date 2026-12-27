import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { PmClient } from "@unbrained/pm-cli/sdk";
import { diffBeads, extractBlockerIds, parseBeadsText, validateBeadsText } from "../index.ts";
import { readLink } from "../links.ts";
import { explainBeadsDependencies } from "../repair.ts";
import { harness, runExport, runImport } from "./helpers.ts";

/** A row of `bd export`: the issue depends on another one in the way that `type` says. */
const row = (issue_id: string, depends_on_id: string, type: string) => ({ issue_id, depends_on_id, type, created_at: "2026-01-01T00:00:00Z", created_by: "ada" });
/** An epic that waits for its part, as Beads writes it. The part and a bug that was found on the way belong to the epic. */
const EXPORT = [
  { id: "bd-1", title: "First release", status: "open", priority: 1, issue_type: "epic", dependencies: [row("bd-1", "bd-2", "blocks")] },
  { id: "bd-2", title: "Sign in", status: "open", priority: 1, issue_type: "task", dependencies: [row("bd-2", "bd-1", "parent-child"), row("bd-2", "bd-3", "blocks"), row("bd-2", "bd-4", "related")] },
  { id: "bd-3", title: "Choose a library", status: "open", priority: 2, issue_type: "task" },
  { id: "bd-4", title: "Broken link", status: "open", priority: 2, issue_type: "bug", dependencies: [row("bd-4", "bd-1", "parent-child"), row("bd-4", "bd-2", "discovered-from"), row("bd-4", "bd-3", "tracks")] },
];
const LINKS = { "First release": ["", "blocked_by Sign in"], "Sign in": ["First release", "blocked_by Choose a library, related Broken link"], "Choose a library": ["", ""], "Broken link": ["First release", "discovered_from Sign in"] };
const lines = (rows: object[]) => rows.map((entry) => JSON.stringify(entry)).join("\n");

/** A tracker, the commands of the package, and the parents and links by title. */
async function tracker(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "beads-links-")), pmRoot = join(root, ".agents", "pm"), file = join(root, "issues.jsonl");
  const client = new PmClient({ cwd: root, pmRoot, author: "fixture", noExtensions: true });
  await client.init("demo", { defaults: true, agentGuidance: "skip", mergeFence: false });
  const ext = await harness();
  t.after(async () => { await ext.deactivate(); rmSync(root, { recursive: true, force: true }); });
  t.mock.method(console, "error", () => {});
  const load = (rows: object[], options: Record<string, unknown> = {}) => {
    writeFileSync(file, lines(rows));
    return runImport(ext, { args: [file], options, pmRoot });
  };
  const items = async () => (await client.listAllComplete({})).items;
  const links = async () => {
    const all = await items(), title = new Map(all.map((item) => [item.id, item.title]));
    return Object.fromEntries(all.map((item) => [item.title, [title.get(item.parent ?? "") ?? "", (item.dependencies ?? []).map((edge) => `${edge.kind} ${title.get(edge.id)}`).sort().join(", ")]]));
  };
  const exported = async () => {
    await runExport(ext, { options: { output: file }, pmRoot });
    return parseBeadsText(readFileSync(file, "utf8"));
  };
  return { client, load, items, links, exported };
}

test("an export of Beads keeps its hierarchy, and only blockers block", async (t) => {
  const { client, load, links } = await tracker(t);
  const result = await load(EXPORT);
  assert.deepEqual([result.imported, result.dependencies, result.parents], [4, 4, 2]);
  assert.deepEqual(await links(), LINKS);
  const { recommended, ready } = await client.next({}) as { recommended: { title: string }; ready: { title: string }[] };
  assert.deepEqual([recommended, ...ready].map(({ title }) => title).sort(), ["Broken link", "Choose a library"], "this work can start");
});

test("the way back gives the same links, for a second tracker and for another import", async (t) => {
  const source = await tracker(t), target = await tracker(t);
  await source.load(EXPORT);
  const back = await source.exported();
  assert.deepEqual(diffBeads(EXPORT, back).changed, [{ id: "bd-4", fields: ["type"] }], "pm calls a bug an issue");
  assert.deepEqual(back.find(({ id }) => id === "bd-2")?.dependencies?.map((entry) => (entry as { type: string }).type).sort(), ["blocks", "parent-child", "related"]);
  await target.load(back);
  assert.deepEqual(await target.links(), LINKS);
  const before = await target.items();
  await target.load(back, { upsert: true });
  assert.deepEqual(await target.links(), LINKS);
  assert.deepEqual((await target.items()).map((item) => item.dependencies), before.map((item) => item.dependencies), "links that are there already stay untouched");
});

test("another import repairs what older versions made of the types, and keeps links of pm", async (t) => {
  const { client, load, items, links } = await tracker(t);
  // Older versions read every row as a blocker, and refused a file in which these made a circle.
  await load(EXPORT.map((entry) => ({ ...entry, dependencies: entry.id === "bd-2" ? entry.dependencies?.map((edge) => ({ ...edge, type: "blocks" })) : [] })));
  assert.deepEqual((await links())["Sign in"], ["", "blocked_by Broken link, blocked_by Choose a library, blocked_by First release"]);
  const id = new Map((await items()).map((item) => [item.title, item.id]));
  await client.update(id.get("Choose a library")!, { dep: [`id=${id.get("First release")},kind=implements`] });
  await load(EXPORT, { upsert: true });
  assert.deepEqual(await links(), { ...LINKS, "Choose a library": ["", "implements First release"] });
});

test("the check accepts an epic that waits for its part and names types that get lost", () => {
  const { valid, issues } = validateBeadsText(lines(EXPORT));
  assert.equal(valid, true);
  assert.deepEqual(issues, [{ line: 4, severity: "warning", code: "unsupported_link", message: 'a dependency of the type "tracks" has no counterpart in pm and is not imported' }]);
});

test("each row of an id adds its loose links, and the last one decides about blockers", async (t) => {
  const { load, links } = await tracker(t);
  await load([...EXPORT, EXPORT[1], { ...EXPORT[1], dependencies: [row("bd-2", "bd-1", "blocks")] }].filter(({ id }) => id !== "bd-1").concat([{ ...EXPORT[0], dependencies: [] }]), { upsert: true });
  assert.deepEqual((await links())["Sign in"], ["First release", "blocked_by First release, related Broken link"]);
});

test("without ids, the rows of a file are imported without links", async (t) => {
  const { load, links } = await tracker(t);
  const result = await load(EXPORT, { "no-preserve-ids": true });
  assert.deepEqual([result.imported, result.dependencies, result.parents], [4, 0, 0]);
  assert.equal((await load(EXPORT, { "no-preserve-ids": true, "validate-only": true })).valid, true, "the check agrees");
  assert.deepEqual(Object.values(await links()), EXPORT.map(() => ["", ""]));
});

test("the comparison sees loose links and their type", () => {
  const change = (type?: string) => diffBeads(EXPORT, EXPORT.map((entry) => entry.id === "bd-4" ? { ...entry, dependencies: [row("bd-4", "bd-1", "parent-child"), ...(type ? [row("bd-4", "bd-2", type)] : [])] } : entry)).changed;
  assert.deepEqual([change("discovered-from"), change("related"), change()], [[], [{ id: "bd-4", fields: ["dependencies"] }], [{ id: "bd-4", fields: ["dependencies"] }]]);
});

test("the comparison tells a blocker from a loose link, whatever its id looks like", () => {
  const change = (type: string, id: string) => ({ ...EXPORT[2], dependencies: [row("bd-3", id, type)] });
  assert.equal(diffBeads([change("blocks", "related bd-2")], [change("related", "bd-2")]).changed.length, 1);
});

test("missing targets are named: a warning for a link, a gap in the repair for a parent", () => {
  const text = lines([{ ...EXPORT[2], dependencies: [row("bd-3", "bd-8", "related"), { type: "blocks" }] }]);
  assert.deepEqual(validateBeadsText(text).issues, [{ line: 1, severity: "warning", code: "dangling_link", message: 'the link to unknown bead id "bd-8" is not imported' }]);
  assert.deepEqual(validateBeadsText(text, undefined, new Set(["bd-8"])).issues, []);
  const { gaps } = explainBeadsDependencies(lines([{ ...EXPORT[2], dependencies: [row("bd-3", "bd-9", "parent-child")] }]));
  assert.deepEqual(gaps, [{ line: 1, code: "unresolved_dependency", id: "bd-3", target: "bd-9" }]);
  assert.deepEqual(explainBeadsDependencies(lines([{ ...EXPORT[2], parent: "", dependencies: [row("bd-3", "bd-9", "parent-child")] }])).gaps, [], "the field wins over the row");
});

test("a field for the parent wins over a row, and an empty one still clears it", () => {
  const parents = parseBeadsText(lines([{ ...EXPORT[1], parent: "bd-9" }, { ...EXPORT[1], parent: "" }, EXPORT[1], EXPORT[2]])).map(({ parent }) => parent);
  assert.deepEqual(parents, ["bd-9", "", "bd-1", undefined]);
  assert.deepEqual(parseBeadsText("null\n3"), [null, 3], "lines that are no records are left to the check");
});

test("older forms of a row keep their meaning", () => {
  assert.deepEqual(extractBlockerIds({ dependencies: ["a", { id: "b" }, { id: "c", kind: "depends_on" }, { depends_on_id: "d" }, { depends_on_id: "e", type: "waits-for" }], blocked_by: "f" }), ["a", "b", "c", "d", "e", "f"]);
  assert.equal(readLink({ id: "a", kind: "blocks" }), undefined, "this row says that the record blocks another one");
  assert.deepEqual(readLink({ id: "a", kind: "related_to" }), { id: "a", kind: "related" });
  assert.deepEqual(readLink({ id: "a", kind: "related", type: "tracks" }), { id: "a", kind: "related" }, "here, the kind counts");
  assert.deepEqual(validateBeadsText(lines([{ id: "a", title: "A" }, { id: "b", title: "B", dependencies: [{ id: "a", kind: "related", type: "tracks" }] }])).issues, []);
  for (const empty of [" ", {}, { type: "blocks" }, null]) assert.equal(readLink(empty as string), undefined);
});
