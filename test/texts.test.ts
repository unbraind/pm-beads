import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { PmClient } from "@unbrained/pm-cli/sdk";
import { parseBeadsText, validateBeadsText, type BeadsItem, type PmItem } from "../index.ts";
import { parseBeadsSnapshot } from "../reconcile.ts";
import { harness, runExport, runImport } from "./helpers.ts";

const at = "2026-01-02T03:04:05.000Z";
/** An issue with every text that Beads has. */
const ISSUE: BeadsItem = {
  id: "bd-1", title: "Sign in", description: "What", status: "open", priority: 1, issue_type: "feature", labels: ["app"],
  acceptance_criteria: "Works offline,\nand \"quickly\"", design: "How,\nin two steps", notes: "Ask Ada, then decide", estimated_minutes: 90,
  comments: [{ id: 1, issue_id: "bd-1", author: "ada", text: "First, with a=b", created_at: at }, { id: 2, issue_id: "bd-1", author: "bo", text: "Second", created_at: at }],
};
const TEXTS = ["acceptance_criteria", "design", "notes", "estimated_minutes", "comments"] as const;

/** A tracker, the commands of the package and what they print. */
async function tracker(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "beads-texts-")), pmRoot = join(root, ".agents", "pm"), file = join(root, "issues.jsonl");
  const client = new PmClient({ cwd: root, pmRoot, author: "fixture", noExtensions: true });
  await client.init("demo", { defaults: true, agentGuidance: "skip", mergeFence: false });
  const ext = await harness(), said: string[] = [];
  t.after(async () => { await ext.deactivate(); rmSync(root, { recursive: true, force: true }); });
  t.mock.method(console, "error", (line: string) => { said.push(line); });
  const load = (rows: object[], options: Record<string, unknown> = {}) => {
    writeFileSync(file, rows.map((entry) => JSON.stringify(entry)).join("\n"));
    return runImport(ext, { args: [file], options: { "no-preserve-timestamps": true, ...options }, pmRoot });
  };
  const items = async () => (await client.listAllComplete({ includeBody: true })).items as PmItem[];
  const exported = async () => {
    await runExport(ext, { options: { output: file }, pmRoot });
    return parseBeadsText(readFileSync(file, "utf8"));
  };
  return { client, load, items, exported, said };
}

test("every text of an issue survives the import, the way back and another import", async (t) => {
  const { client, load, items, exported } = await tracker(t);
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
  const { load, items, said } = await tracker(t);
  const gone = { id: "bd-9", title: "Gone", status: "tombstone", issue_type: "task", deleted_at: at };
  const links = { dependencies: [{ issue_id: "bd-1", depends_on_id: "bd-9", type: "blocks" }, { issue_id: "bd-1", depends_on_id: "bd-9", type: "parent-child" }], blocked_by: "bd-9", blocks: ["bd-9"] };
  const rows = [gone, { ...ISSUE, ...links }, { id: "bd-2", title: "Part", parent: "bd-9" }];
  const result = await load(rows);
  assert.deepEqual([result.imported, result.skipped, result.dependencies, result.parents], [2, 0, 0, 0]);
  assert.deepEqual((await items()).map(({ title, status }) => [title, status]).sort(), [["Part", "open"], ["Sign in", "open"]]);
  assert.ok(said.includes("Left out 1 record(s) of deleted issues (status tombstone)."));
  assert.equal(said.some((line) => line.includes("deleted_at")), false, "fields of a deleted issue are not missed");
  assert.deepEqual(parseBeadsSnapshot([gone, ISSUE].map((entry) => JSON.stringify(entry)).join("\n")).map(({ id }) => id), ["bd-1"]);
});

test("the statuses of Beads are known", async (t) => {
  const { load, items } = await tracker(t);
  const rows = ["deferred", "hooked", "pinned"].map((status) => ({ id: status, title: status, status }));
  assert.deepEqual(validateBeadsText(rows.map((entry) => JSON.stringify(entry)).join("\n")).issues, []);
  await load(rows);
  assert.deepEqual(Object.fromEntries((await items()).map(({ title, status }) => [title, status])), { deferred: "blocked", hooked: "in_progress", pinned: "open" });
});

test("an issue of a type that the workspace does not have becomes a task and goes back as it was", async (t) => {
  const { load, items, exported } = await tracker(t);
  const rows = [{ id: "bd-1", title: "Steps", issue_type: "molecule", labels: ["app"] }, { id: "bd-2", title: "Mail", issue_type: "message" }];
  assert.equal((await load(rows)).imported, 2);
  assert.deepEqual((await items()).map(({ type, tags }) => [type, tags]).sort(), [["Task", ["app", "beads-type:molecule"]], ["Task", ["beads-type:message"]]]);
  const back = await exported();
  assert.deepEqual(back.map(({ issue_type, labels }) => [issue_type, labels]).sort(), [["message", []], ["molecule", ["app"]]]);
  assert.equal((await load(back, { upsert: true })).updated, 2);
  assert.deepEqual((await items()).map(({ tags }) => tags).sort(), [["app", "beads-type:molecule"], ["beads-type:message"]]);
});

test("fields without a place in pm are named", async (t) => {
  const { load, said } = await tracker(t);
  await load([{ ...ISSUE, external_ref: "gh-9", ephemeral: false, spec_id: "" }, { id: "bd-2", title: "B", external_ref: "gh-10" }]);
  assert.deepEqual(said.filter((line) => line.includes("not imported")), ["  not imported: external_ref (2 record(s)); `pm beads sidecar` can keep it"]);
});
