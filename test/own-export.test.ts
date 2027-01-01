/** Items of a project that leave it as a Beads file and come back into the same project. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { PmClient } from "@unbrained/pm-cli/sdk";
import { changesNothing, type PmItem } from "../index.ts";
import { harness, runImport } from "./helpers.ts";
import { lines, roundTrip } from "./support/round-trip.ts";

/** A project with an epic and a task below it that waits for a second task. */
async function project(t: TestContext) {
  const trip = await roundTrip(t);
  const epic = (await trip.client.create({ title: "Garden", type: "Epic", description: "All of it" })).item.id;
  const soil = (await trip.client.create({ title: "Buy soil", type: "Task", description: "Two bags" })).item.id;
  const plant = (await trip.client.create({ title: "Plant roses", type: "Task", description: "By the fence", parent: epic, dep: [`id=${soil},kind=blocked_by`] })).item.id;
  return { ...trip, epic, soil, plant };
}

test("--upsert brings an edited export back into the items it came from", async t => {
  const { load, items, exported, epic, soil, plant } = await project(t);
  const rows = await exported();
  await load(rows.map(row => row.id === plant ? { ...row, title: "Plant red roses" } : row), { upsert: true });
  const after = new Map((await items()).map(item => [item.id, item]));
  assert.deepEqual([...after.keys()].sort(), [epic, soil, plant].sort());
  const { title, parent, dependencies, bead_id } = after.get(plant)!;
  assert.deepEqual([title, parent, dependencies?.map(({ id, kind }) => [id, kind]), bead_id], ["Plant red roses", epic, [[soil, "blocked_by"]], undefined]);
  assert.deepEqual((await exported()).map(({ id }) => id).sort(), rows.map(({ id }) => id).sort());
});

test("upsert with a parent reads the complete tracker once for validation and planning", async t => {
  const { client, load, items, epic, plant } = await project(t);
  for (let index = 0; index < 100; index++) {
    await client.create({ title: `Unrelated item ${index}`, type: "Task" });
  }
  const reads = t.mock.method(PmClient.prototype, "listAllComplete");
  const rows = [{ id: plant, title: "Plant red roses", issue_type: "Task", status: "open", parent: epic }];
  for (const option of [{ "validate-only": true }, { "dry-run": true }, {}]) {
    reads.mock.resetCalls();
    await load(rows, { ...option, upsert: true });
    assert.equal(reads.mock.callCount(), 1);
  }
  assert.equal((await items()).find(item => item.id === plant)?.title, "Plant red roses");

  const dir = mkdtempSync(join(tmpdir(), "beads-parent-preview-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ext = await harness();
  t.after(() => ext.deactivate());
  const source = join(dir, "standalone.jsonl");
  writeFileSync(source, lines([{ id: epic, title: "Garden" }, ...rows]));
  reads.mock.resetCalls();
  const validation = await runImport(ext, { args: [source], options: { "validate-only": true }, pmRoot: join(dir, "absent") });
  assert.deepEqual(validation, { validateOnly: true, records: 2, valid: true, issues: [] });
  assert.equal(reads.mock.callCount(), 0);
});

test("a record with the same id and another time of creation is another item", async t => {
  const { load, items, soil } = await project(t);
  await load([{ id: soil, title: "From another project", issue_type: "task", status: "open", created_at: "2025-01-01T00:00:00Z" }], { upsert: true });
  const all = await items();
  assert.equal(all.find(({ id }) => id === soil)?.title, "Buy soil");
  assert.deepEqual(all.filter(({ bead_id }) => bead_id === soil).map(({ title }) => title), ["From another project"]);
  // Without a time, the id now belongs to the imported item. The own time still finds the own item.
  await load([{ id: soil, title: "Renamed there", issue_type: "task", status: "open" }], { upsert: true });
  await load([{ id: soil, title: "Buy more soil", issue_type: "task", status: "open", created_at: all.find(({ id }) => id === soil)!.created_at }], { upsert: true });
  assert.deepEqual((await items()).map(({ title }) => title).sort(), ["Buy more soil", "Garden", "Plant roses", "Renamed there"]);
});

test("two records with one id in a file are told apart by their time", async t => {
  const { load, items, said, soil, epic } = await project(t);
  const own = { id: soil, title: "Buy more soil", issue_type: "task", status: "in_progress", created_at: (await items()).find(({ id }) => id === soil)!.created_at };
  const foreign = { id: soil, title: "From another project", issue_type: "task", status: "open", created_at: "2025-01-01T00:00:00Z", parent: epic };
  await load([own, foreign], { upsert: true, "dry-run": true });
  assert.deepEqual(said.filter(line => line.startsWith("  [dry-run]")).map(line => line.trim().split(" ")[1]), ["update", "create"]);
  await load([own, foreign, { ...own, title: "Buy the best soil" }], { upsert: true });
  const all = await items();
  assert.equal(all.length, 4);
  const { title, status, parent } = all.find(({ id }) => id === soil)!;
  assert.deepEqual([title, status, parent], ["Buy the best soil", "in_progress", undefined]);
  const imported = all.find(({ bead_id }) => bead_id === soil)!;
  assert.deepEqual([imported.title, imported.parent], ["From another project", epic]);
  await load([foreign, { title: "Without an id", issue_type: "task", status: "open" }], { upsert: true, "merge-strategy": "skip" });
  await load([{ ...foreign, title: "Changed there", created_at: undefined }], { upsert: true });
  assert.deepEqual((await items()).map(item => item.title).sort(), ["Buy the best soil", "Changed there", "Garden", "Plant roses", "Without an id"]);
});

test("a record without a time of creation, and every merge strategy, finds the own item", async t => {
  const { load, items, said, soil } = await project(t);
  const row = { id: soil, title: "Buy more soil", issue_type: "task", status: "open", priority: 1 };
  await load([row], { upsert: true, "dry-run": true });
  assert.ok(said.some(line => line.includes("[dry-run] update Buy more soil")));
  await load([row], { upsert: true, "merge-strategy": "skip" });
  await assert.rejects(load([row], { upsert: true, "merge-strategy": "fail" }), /already imported as/);
  assert.equal((await items()).find(({ id }) => id === soil)?.title, "Buy soil");
  await load([{ ...row, created_at: null }], { upsert: true });
  assert.deepEqual((await items()).map(({ title }) => title).sort(), ["Buy more soil", "Garden", "Plant roses"]);
});

test("--upsert of an unchanged export writes nothing, and parents stay in place", async t => {
  const { client, load, items, exported, epic, plant } = await project(t);
  // Every kind of field that an export carries, and a type that Beads does not have.
  const stone = (await client.create({ title: "Loose stone", type: "Issue", priority: 1, tags: "path,garden", assignee: "kim", deadline: "2027-05-01", sprint: "spring", release: "v1", acceptanceCriteria: "It is fixed", body: "Use mortar", estimatedMinutes: "30", comment: ["Seen today"], note: ["Bring tools"] })).item.id;
  await client.close(stone, "Fixed with mortar");
  const rows = await exported();
  const before = await items();
  const updates = t.mock.method(PmClient.prototype, "update");
  const result = await load(rows, { upsert: true });
  assert.equal(updates.mock.callCount(), 0);
  assert.deepEqual([result.updated, result.unchanged], [rows.length, rows.length]);
  assert.equal(result.parents, rows.filter(row => row.parent).length);
  // Every write changes `updated_at`.
  assert.deepEqual(await items(), before);

  // One edited row is one update, and its parent is not taken away in between.
  await load(rows.map(row => row.id === plant ? { ...row, title: "Plant white roses" } : row), { upsert: true });
  assert.deepEqual(updates.mock.calls.map(call => call.arguments[0]), [plant]);
  const edited = (await items()).find(item => item.id === plant);
  assert.equal(edited?.title, "Plant white roses"); assert.equal(edited?.parent, epic);
});

test("--upsert compares no row of an item that an earlier row has changed", async t => {
  const { load, items, exported, plant } = await project(t);
  const rows = await exported();
  const row = rows.find(({ id }) => id === plant)!;
  const updates = t.mock.method(PmClient.prototype, "update");
  const result = await load([...rows, { ...row, title: "First" }, row], { upsert: true });
  assert.deepEqual(updates.mock.calls.map(({ arguments: [id, options] }) => [id, (options as { title?: string }).title]), [[plant, "First"], [plant, row.title]]);
  assert.equal(result.unchanged, rows.length - 1);
  assert.equal((await items()).find(item => item.id === plant)?.title, row.title);
});

test("--upsert moves each item straight to its parent, in an order without a cycle", async t => {
  const { client, load, items, exported, epic, soil, plant } = await project(t);
  await client.update(epic, { parent: soil });
  const rows = await exported();
  const updates = t.mock.method(PmClient.prototype, "update");
  // soil > epic > plant becomes plant > epic > soil. Only the last item of the file can move first.
  const parents: Record<string, string> = { [soil]: epic, [epic]: plant, [plant]: "" };
  const order = [soil, epic, plant].map(id => ({ ...rows.find(row => row.id === id)!, parent: parents[id] }));
  const result = await load(order, { upsert: true });
  assert.deepEqual(updates.mock.calls.map(({ arguments: [id] }) => id), [plant, epic, soil]);
  const now = new Map((await items()).map(item => [item.id, item.parent]));
  assert.deepEqual([now.get(soil), now.get(epic), now.get(plant)], [epic, plant, undefined]);
  assert.deepEqual([result.parents, result.unchanged], [2, undefined]);
});

test("--upsert reports a move that failed, and the move that waited for it", async t => {
  const { load, items, exported, said, epic, soil, plant } = await project(t);
  const rows = (await exported()).map(row => ({ ...row, ...(row.id === plant ? { parent: soil } : row.id === epic ? { parent: plant } : {}) }));
  const update = PmClient.prototype.update;
  t.mock.method(PmClient.prototype, "update", function (this: PmClient, ...args: Parameters<typeof update>) {
    return args[0] === plant ? Promise.reject(new Error("the disk is full")) : update.apply(this, args);
  });
  const result = await load(rows, { upsert: true });
  assert.equal(result.parents, 0);
  assert.ok(said.some(line => line.includes(`parent failed: ${plant} -> ${soil}`) && line.includes("the disk is full")), said.join("\n"));
  assert.ok(said.some(line => line.includes(`parent failed: ${epic} -> ${plant}`)), said.join("\n"));
  const now = new Map((await items()).map(item => [item.id, item.parent]));
  assert.deepEqual([now.get(plant), now.get(epic)], [epic, undefined]);
});

test("--upsert takes a parent away together with the other changes of the record, or changes nothing", async t => {
  const { client, load, items, exported, said, epic, soil } = await project(t);
  await client.update(soil, { parent: epic });
  const row = { ...(await exported()).find(({ id }) => id === soil)!, title: "Buy compost", parent: "" };
  const update = PmClient.prototype.update;
  const refusal = t.mock.method(PmClient.prototype, "update", () => Promise.reject(new Error("the disk is full")));
  await assert.rejects(load([row], { upsert: true }), /all 1 attempted record\(s\) failed/);
  assert.equal(refusal.mock.callCount(), 1);
  assert.ok(said.some(line => line.includes("Record 1: update failed") && line.includes("the disk is full")), said.join("\n"));
  const find = async () => (await items()).find(item => item.id === soil)!;
  assert.deepEqual([(await find()).title, (await find()).parent], ["Buy soil", epic]);

  refusal.mock.mockImplementation(update);
  await load([row], { upsert: true });
  assert.deepEqual([(await find()).title, (await find()).parent], ["Buy compost", undefined]);
  assert.equal(refusal.mock.callCount(), 2);
});

test("--upsert keeps the parent of an item whose new parent could not be imported", async t => {
  const { load, items, exported, said, epic, plant } = await project(t);
  const rows = (await exported()).map(row => row.id === plant ? { ...row, parent: "bd-new" } : row);
  t.mock.method(PmClient.prototype, "create", () => Promise.reject(new Error("the disk is full")));
  const result = await load([...rows, { id: "bd-new", title: "New epic", issue_type: "epic", status: "open" }], { upsert: true });
  assert.deepEqual([result.skipped, result.unchanged], [1, rows.length - 1]);
  assert.ok(said.some(line => line.includes(`parent skipped: ${plant}`) && line.includes("bd-new")), said.join("\n"));
  assert.equal((await items()).find(item => item.id === plant)?.parent, epic);
});

test("--upsert does not count an item that it closes or links as unchanged", async t => {
  const { load, items, exported, epic, soil } = await project(t);
  const rows = await exported();
  const closed = await load(rows.map(row => row.id === soil ? { ...row, status: "closed", close_reason: "Bought" } : row), { upsert: true });
  assert.equal(closed.unchanged, rows.length - 1);
  assert.equal((await items()).find(item => item.id === soil)?.status, "closed");
  const linked = await load((await exported()).map(row => row.id === epic ? { ...row, dependencies: [{ issue_id: epic, depends_on_id: soil, type: "blocks" }] } : row), { upsert: true });
  assert.equal(linked.unchanged, rows.length - 1);
  assert.ok((await items()).find(item => item.id === epic)?.dependencies?.some(({ id, kind }) => id === soil && kind === "blocked_by"));
});

test("an update changes nothing only when every flag is known and its value is there already", () => {
  const item = { id: "demo-1", title: "Wall", type: "Issue", status: "open", priority: 1, tags: ["path", "garden"], parent: "demo-2" } as PmItem;
  const same = (flags: string[], before = item) => changesNothing(["--path", "/tracker", "--json", "update", "demo-1", "--no-extensions", "--author", "kim", ...flags], before);
  for (const flags of [
    [], ["--title", "Wall", "--type", "issue", "--priority", "1"], ["--tags", '["garden","path"]'], ["--tags", "garden,path"],
    ["--unset", "deadline"], ["--unset", "acceptance-criteria"], ["--description", ""],
  ]) assert.ok(same(flags), flags.join(" "));
  for (const flags of [
    ["--title", "wall"], ["--type", "Task"], ["--priority", "2"], ["--tags", '["garden"]'], ["--unset", "parent"], ["--bead-id", "bd-1"],
    ["--tags", "[draft],garden"], ["--status", "open"], ["--note", "text=Seen"], ["--title", "Wall", "--body", "New"],
  ]) assert.ok(!same(flags), flags.join(" "));
  assert.ok(!same(["--tags", "garden"], { ...item, tags: undefined }));
});

test("one exported row comes back although the item that blocks it is not in the file", async t => {
  const { load, items, exported, soil, plant } = await project(t);
  const row = (await exported()).find(({ id }) => id === plant)!;
  const checked = await load([row], { "validate-only": true }) as { valid?: boolean; issues?: { severity: string; code: string }[] };
  assert.equal(checked.valid, true);
  assert.deepEqual(checked.issues?.map(({ severity, code }) => [severity, code]), [["warning", "cross_workspace_dependency"]]);
  await load([{ ...row, title: "Plant red roses" }], { upsert: true });
  const edited = (await items()).find(item => item.id === plant);
  assert.equal(edited?.title, "Plant red roses");
  assert.deepEqual(edited?.dependencies?.map(({ id, kind }) => [id, kind]), [[soil, "blocked_by"]]);
  await assert.rejects(load([{ ...row, dependencies: [{ issue_id: plant, depends_on_id: "demo-nowhere", type: "blocks" }] }], { upsert: true }), /dangling_dependency/);
});

test("a new row is linked to an item of the project that only a related link names", async t => {
  const { load, items, soil } = await project(t);
  await load([{ id: "bd-7", title: "Spread soil", issue_type: "task", status: "open", dependencies: [{ issue_id: "bd-7", depends_on_id: soil, type: "related" }] }]);
  const added = (await items()).find(item => item.title === "Spread soil");
  assert.deepEqual(added?.dependencies?.map(({ id, kind }) => [id, kind]), [[soil, "related"]]);
});
