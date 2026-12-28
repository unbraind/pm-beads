import assert from "node:assert/strict";
import { test } from "node:test";
import { closingFields } from "../closing.ts";
import type { BeadsItem, PmItem } from "../index.ts";
import { roundTrip } from "./support/round-trip.ts";

const REASON = "Fixed, and \"checked\"\non both phones", DAY = "2026-12-01T09:00:00.000Z";
const issue = (id: string, more: Partial<BeadsItem> = {}): BeadsItem => ({ id, title: `Title ${id}`, status: "open", issue_type: "task", ...more });
/** What a tracker says about the end of each item, by its title. */
const ends = (items: readonly PmItem[]) => Object.fromEntries(items.map(({ title, status, close_reason, completed_at }) => [title!.slice(6), [status, close_reason, completed_at]]));

test("why and when an issue ended survives the import, the way back and another tracker", async (t) => {
  const first = await roundTrip(t), second = await roundTrip(t);
  await first.load([issue("bd-1", { status: "closed", close_reason: REASON, closed_at: DAY }), issue("bd-2", { status: "closed" }), issue("bd-3")]);
  const rows = await first.exported();
  assert.deepEqual([rows.find(({ id }) => id === "bd-1")?.close_reason, rows.find(({ id }) => id === "bd-1")?.closed_at], [REASON, DAY]);
  // Beads refuses a closed issue without a day, so an item always names the one that pm knows.
  assert.ok(rows.find(({ id }) => id === "bd-2")?.closed_at);
  assert.deepEqual(Object.keys(rows.find(({ id }) => id === "bd-3")!).filter((key) => key.startsWith("close")), []);
  await second.load(rows);
  assert.deepEqual(ends(await second.items()), ends(await first.items()));
  assert.deepEqual((await second.exported()).map(({ close_reason, closed_at }) => [close_reason, closed_at]).sort(), rows.map(({ close_reason, closed_at }) => [close_reason, closed_at]).sort());
});

test("another import changes reason and day of an item that ended, and keeps them when the record names none", async (t) => {
  const { load, items } = await roundTrip(t);
  await load([issue("bd-1", { status: "closed", close_reason: "First", closed_at: DAY }), issue("bd-2"), issue("bd-3")]);
  await load([issue("bd-2", { status: "canceled", close_reason: "Too late", closed_at: DAY })], { upsert: true });
  assert.deepEqual(ends(await items())["bd-2"], ["canceled", "Too late", undefined], "a canceled item was not completed");
  await load([issue("bd-1", { status: "closed" }), issue("bd-2", { status: "canceled", close_reason: " " }), issue("bd-3", { close_reason: "Not yet", closed_at: DAY })], { upsert: true });
  assert.deepEqual(ends(await items()), { "bd-1": ["closed", "First", DAY], "bd-2": ["canceled", "Too late", undefined], "bd-3": ["open", undefined, undefined] });
  const later = "2026-12-02T09:00:00.000Z";
  // The last record of an issue decides, also when it repeats what the item had before the file.
  await load([issue("bd-1", { status: "closed", close_reason: "Second", closed_at: later }), issue("bd-1", { status: "closed", close_reason: "First" }), issue("bd-2", { status: "closed", close_reason: "Done after all", closed_at: later })], { upsert: true });
  assert.deepEqual([ends(await items())["bd-1"], ends(await items())["bd-2"]], [["closed", "First", later], ["closed", "Done after all", later]]);
  // Opened and closed again in one file, the item has the day of the import, until the last record names the old one.
  await load([issue("bd-1"), issue("bd-1", { status: "closed" }), issue("bd-1", { status: "closed", close_reason: "First", closed_at: later })], { upsert: true });
  assert.deepEqual(ends(await items())["bd-1"], ["closed", "First", later]);
  // The fields of other trackers count the same for an item that is closed already.
  await load([issue("bd-1", { status: "closed", resolution: "Fixed upstream", completed_at: DAY })], { upsert: true });
  assert.deepEqual(ends(await items())["bd-1"], ["closed", "Fixed upstream", DAY]);
  // What is no text is no reason, and does not hide one in another field.
  await load([issue("bd-1", { status: "closed", close_reason: { name: "Fixed" } as never, resolution: 0 as never })], { upsert: true });
  assert.deepEqual(ends(await items())["bd-1"], ["closed", "Fixed upstream", DAY]);
  await load([issue("bd-1", { status: "closed", close_reason: false as never, state_reason: "completed" })], { upsert: true });
  assert.deepEqual(ends(await items())["bd-1"], ["closed", "completed", DAY]);
});

test("a reason that no command can take leaves no item behind", async (t) => {
  const { load, items } = await roundTrip(t);
  const result = await load([issue("bd-1", { status: "closed", close_reason: "a\0b" }), issue("bd-2", { status: "closed", resolution: "a\0b" }), issue("bd-3"), issue("bd-4", { status: "closed", close_reason: "Used", resolution: "a\0b" })]);
  assert.deepEqual([result.imported, (await items()).map(({ title }) => title).sort()], [2, ["Title bd-3", "Title bd-4"]]);
});

test("an item of an older pm gives the day on which it was closed", () => {
  assert.deepEqual([{ status: "closed", closed_at: DAY }, { status: "canceled", close_reason: "No", closed_at: DAY }, { status: "open", close_reason: "No", closed_at: DAY }, { status: "closed", close_reason: 7 as never }].map(closingFields), [{ closed_at: DAY }, { close_reason: "No" }, {}, {}]);
});
