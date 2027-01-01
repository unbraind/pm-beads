/** Items of a project that leave it as a Beads file and come back into the same project. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { PmClient } from "@unbrained/pm-cli/sdk";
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
