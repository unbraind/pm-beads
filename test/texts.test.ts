import assert from "node:assert/strict";
import { test } from "node:test";
import { pmItemPassesFilter, validateBeadsText, type BeadsItem } from "../index.ts";
import { parseBeadsSnapshot } from "../reconcile.ts";
import { explainBeadsDependencies } from "../repair.ts";
import { captureBeadsExtensions, restoreBeadsExtensions } from "../sidecar.ts";
import { lines, roundTrip } from "./support/round-trip.ts";
import { unreadFields } from "../texts.ts";

const at = "2026-01-02T03:04:05.000Z";
/** An issue with every text that Beads has. */
const ISSUE: BeadsItem = {
  id: "bd-1", title: "Sign in", description: "What", status: "open", priority: 1, issue_type: "feature", labels: ["app"],
  acceptance_criteria: "Works offline,\nand \"quickly\"", design: "How,\nin two steps", notes: "Ask Ada, then decide", estimated_minutes: 90,
  comments: [{ id: 1, issue_id: "bd-1", author: "ada", text: "First, with a=b", created_at: at }, { id: 2, issue_id: "bd-1", author: "bo", text: "Second", created_at: at }],
};
const TEXTS = ["acceptance_criteria", "design", "notes", "estimated_minutes", "comments"] as const;

test("every text of an issue survives the import, the way back and another import", async (t) => {
  const { client, load, items, exported } = await roundTrip(t);
  await load([ISSUE]);
  const [item] = await items();
  assert.deepEqual([item.acceptance_criteria, item.body, item.estimated_minutes, item.notes?.map(({ text }) => text)], [ISSUE.acceptance_criteria, ISSUE.design, 90, [ISSUE.notes]]);
  assert.deepEqual(item.comments, [{ author: "ada", text: "First, with a=b", created_at: at }, { author: "bo", text: "Second", created_at: at }]);
  const [back] = await exported();
  for (const field of TEXTS) assert.deepEqual(back[field], ISSUE[field], field);

  await load([back], { upsert: true });
  assert.deepEqual((await items())[0].comments, item.comments, "nothing is added twice");
  assert.equal((await items())[0].notes?.length, 1);
  await client.update(item.id!, { note: ["text=\"From pm\""] });
  await load(await exported(), { upsert: true });
  assert.equal((await items())[0].notes?.length, 2, "the joined notes of an export are known");
  await load([{ ...ISSUE, notes: "Decided", comments: [...ISSUE.comments as object[], { author: "cy", text: "Third", created_at: "soon" }, null, { text: " " }] }], { upsert: true });
  const [last] = await items();
  assert.deepEqual([last.notes?.map(({ text }) => text), last.comments?.map(({ text }) => text)], [["Ask Ada, then decide", "From pm", "Decided"], ["First, with a=b", "Second", "Third"]]);
});

test("a deleted issue stays deleted, and nothing waits for it", async (t) => {
  const { load, items, said } = await roundTrip(t);
  const gone = { id: "bd-9", title: "Gone", status: "tombstone", issue_type: "task", deleted_at: at };
  const links = { dependencies: [{ issue_id: "bd-1", depends_on_id: "bd-9", type: "blocks" }, { issue_id: "bd-1", depends_on_id: "bd-9", type: "parent-child" }, { issue_id: "bd-1", depends_on_id: "bd-9", type: "tracks" }], blocked_by: "bd-9", blocks: ["bd-9"] };
  const rows = [gone, { ...ISSUE, ...links }, { id: "bd-2", title: "Part", parent: "bd-9" }];
  assert.deepEqual([validateBeadsText(lines(rows)).issues, explainBeadsDependencies(lines(rows)).gaps], [[], []]);
  const result = await load(rows);
  assert.deepEqual([result.imported, result.skipped, result.dependencies, result.parents], [2, 0, 0, 0]);
  assert.deepEqual((await items()).map(({ title, status }) => [title, status]).sort(), [["Part", "open"], ["Sign in", "open"]]);
  assert.ok(said.includes("Left out 1 record(s) of deleted issues (status tombstone)."));
  assert.equal(said.some((line) => line.includes("deleted_at")), false, "fields of a deleted issue are not missed");
  assert.deepEqual(parseBeadsSnapshot(lines([gone, ISSUE])).map(({ id }) => id), ["bd-1"]);
});

test("a deleted issue is no reason to refuse a file, and an item does not stay its part", async (t) => {
  const { load, items } = await roundTrip(t);
  const link = (issue_id: string, depends_on_id: string, type = "blocks") => ({ issue_id, depends_on_id, type });
  await load([{ id: "bd-9", title: "Epic" }, { ...ISSUE, dependencies: [link("bd-1", "bd-9", "parent-child")] }]);
  assert.ok((await items()).find(({ title }) => title === "Sign in")?.parent);
  // The deleted issue is in a circle and waits for one that the file does not have.
  const rows = [{ id: "bd-9", status: "tombstone", dependencies: [link("bd-9", "bd-1"), link("bd-9", "bd-0")] }, { ...ISSUE, dependencies: [link("bd-1", "bd-9"), link("bd-1", "bd-9", "parent-child")] }];
  assert.deepEqual(validateBeadsText(lines(rows)).issues, []);
  const { cycles, gaps } = explainBeadsDependencies(lines(rows));
  assert.deepEqual([cycles, gaps], [[], []], "there is nothing to repair");
  assert.equal(validateBeadsText(lines([{ status: "tombstone" }, { id: "bd-8", status: "tombstone" }, { ...ISSUE, dependencies: [{}], blocked_by: [{ toString: null }, "undefined", "bd-8"] }])).valid, false, "a broken link is reported and does not throw");
  assert.deepEqual(parseBeadsSnapshot(lines(rows)).map(({ fields }) => [fields.dependencies, fields.parent]), [["[]", ""]]);
  assert.equal((await load(rows, { upsert: true })).updated, 1);
  assert.equal((await items()).find(({ title }) => title === "Sign in")?.parent, undefined);
});

test("a sidecar of a file with deleted issues fits to its export, and texts of pm win", async (t) => {
  const { load, exported, client, items } = await roundTrip(t);
  const source = [{ id: "bd-9", title: "Gone", status: "tombstone", external_ref: "gh-8" }, { ...ISSUE, external_ref: "gh-9" }];
  const sidecar = captureBeadsExtensions(lines(source), ["external_ref", "notes"]);
  assert.deepEqual(sidecar.records, [{ id: "bd-1", fields: { external_ref: "gh-9", notes: ISSUE.notes } }]);
  await load(source);
  await client.update((await items())[0].id!, { note: ["text=\"From pm\""] });
  const back = JSON.parse(restoreBeadsExtensions(lines(await exported()), sidecar).text) as BeadsItem;
  assert.deepEqual([back.external_ref, back.notes], ["gh-9", `${ISSUE.notes}\n\nFrom pm`]);
  assert.equal(JSON.parse(restoreBeadsExtensions(lines([source[0], { id: "bd-1", title: "Sign in" }]), sidecar).text.split("\n")[1]).external_ref, "gh-9");
  // Older versions captured deleted issues too.
  const older = captureBeadsExtensions(lines([{ ...source[0], status: "open" }, source[1]]), ["external_ref"]);
  assert.equal(restoreBeadsExtensions(lines(source), older).text, `${lines(source)}\n`);
  assert.throws(() => restoreBeadsExtensions(lines([source[1]]), older), { code: "identity_mismatch" });
});

test("remarks: the same words of two people are two comments, and two rows of an issue add nothing twice", async (t) => {
  const { load, items } = await roundTrip(t);
  const comments = [{ author: "ada", text: "Approved" }, { author: "bo", text: "Approved" }];
  await load([{ ...ISSUE, comments }, { ...ISSUE, comments: [...comments, { text: "Approved" }] }], { upsert: true });
  const [item] = await items();
  assert.deepEqual([item.comments?.map(({ author }) => author), item.notes?.length], [["ada", "bo"], 1]);
  await load([{ ...ISSUE, id: "bd-2", title: "Twice", comments: [at, "2026-02-02T00:00:00.000Z"].map((created_at) => ({ ...comments[0], created_at })) }]);
  assert.equal((await items()).find(({ title }) => title === "Twice")?.comments?.length, 2, "said again later");
});

test("an empty text clears the one of the item, a missing one does not", async (t) => {
  const { load, items } = await roundTrip(t);
  const texts = async () => { const [item] = await items(); return [item.acceptance_criteria ?? "", item.body ?? ""]; };
  await load([ISSUE]);
  await load([{ id: "bd-1", title: "Sign in" }], { upsert: true });
  assert.deepEqual(await texts(), [ISSUE.acceptance_criteria, ISSUE.design]);
  const empty = { id: "bd-1", title: "Sign in", acceptance_criteria: "", design: "" };
  await load([empty], { upsert: true });
  assert.deepEqual(await texts(), ["", ""]);
  await load([ISSUE, empty], { upsert: true });
  assert.deepEqual(await texts(), ["", ""], "also when a row before set it");
});

test("the statuses of Beads are known", async (t) => {
  const { load, items } = await roundTrip(t);
  const rows = ["deferred", "hooked", "pinned"].map((status) => ({ id: status, title: status, status }));
  assert.deepEqual(validateBeadsText(lines(rows)).issues, []);
  await load(rows);
  assert.deepEqual(Object.fromEntries((await items()).map(({ title, status }) => [title, status])), { deferred: "blocked", hooked: "in_progress", pinned: "open" });
});

test("an issue of a type that the workspace does not have becomes a task and goes back as it was", async (t) => {
  const { load, items, exported } = await roundTrip(t);
  const rows = [{ id: "bd-1", title: "Steps", issue_type: "molecule", labels: ["app"] }, { id: "bd-2", title: "Mail", issue_type: "message" }];
  assert.equal((await load(rows)).imported, 2);
  assert.deepEqual((await items()).map(({ type, tags }) => [type, tags]).sort(), [["Task", ["app", "beads-type:molecule"]], ["Task", ["beads-type:message"]]]);
  const back = await exported();
  assert.deepEqual(back.map(({ issue_type, labels }) => [issue_type, labels]).sort(), [["message", []], ["molecule", ["app"]]]);
  assert.equal((await load(back, { upsert: true })).updated, 2);
  assert.deepEqual((await items()).map(({ tags }) => tags).sort(), [["app", "beads-type:molecule"], ["beads-type:message"]]);
});

test("the tag for a type follows the row", async (t) => {
  const { load, items } = await roundTrip(t);
  const row = (issue_type: string, labels?: string[]) => ({ id: "bd-1", title: "Steps", issue_type, ...(labels ? { labels } : {}) });
  const steps: [object[], string, string[]][] = [
    [[row("task", ["app"])], "Task", ["app"]],
    [[row("molecule")], "Task", ["app", "beads-type:molecule"]],
    [[row("message")], "Task", ["app", "beads-type:message"]],
    [[row("feature")], "Feature", ["app"]],
    [[row("bug")], "Feature", ["app"]],
    [[row("molecule", ["one"]), row("molecule")], "Feature", ["beads-type:molecule", "one"]],
    [[{ ...row("message"), title: "--tags", description: "--tags" }], "Feature", ["beads-type:message", "one"]],
  ];
  for (const [rows, type, tags] of steps) {
    await load(rows, { upsert: true });
    const [item] = await items();
    assert.deepEqual([item.type, item.tags], [type, tags], JSON.stringify(rows));
  }
  const [item] = await items();
  assert.deepEqual(["message", "feature"].map((type) => pmItemPassesFilter(item, { types: new Set([type]) })), [true, false]);
});

test("tags that the call names are kept beside the type", async (t) => {
  const { load, items } = await roundTrip(t);
  await load([{ id: "bd-1", title: "Steps", issue_type: "molecule" }], { tags: "one,two" });
  assert.deepEqual((await items())[0].tags, ["beads-type:molecule", "one", "two"]);
});

test("fields without a place in pm are named", async (t) => {
  const { load, said } = await roundTrip(t);
  await load([{ ...ISSUE, external_ref: "gh-9", ephemeral: false, spec_id: "" }, { id: "bd-2", title: "B", external_ref: "gh-10" }]);
  assert.deepEqual(said.filter((line) => line.includes("not imported")), ["  not imported: external_ref (2 record(s)); `pm beads sidecar` can keep it"]);
});

test("only fields with a value count as unread", () => {
  const rows = [{ id: "a", empty: [], filled: ["x"], none: null, off: false, blank: "" }, { id: "b", filled: "y" }] as never;
  assert.deepEqual([...unreadFields(rows, ["id"])], [["filled", 2]]);
});
