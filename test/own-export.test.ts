/** Items of a project that leave it as a Beads file and come back into the same project. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { roundTrip } from "./support/round-trip.ts";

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

test("a record with the same id and another time of creation is another item", async t => {
  const { load, items, soil } = await project(t);
  await load([{ id: soil, title: "From another project", issue_type: "task", status: "open", created_at: "2025-01-01T00:00:00Z" }], { upsert: true });
  const all = await items();
  assert.equal(all.find(({ id }) => id === soil)?.title, "Buy soil");
  assert.deepEqual(all.filter(({ bead_id }) => bead_id === soil).map(({ title }) => title), ["From another project"]);
  // From now on the id belongs to the imported item, also without a time.
  await load([{ id: soil, title: "Renamed there", issue_type: "task", status: "open" }], { upsert: true });
  assert.deepEqual((await items()).map(({ title }) => title).sort(), ["Buy soil", "Garden", "Plant roses", "Renamed there"]);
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
