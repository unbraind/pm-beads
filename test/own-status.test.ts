/** Statuses of the project's own keep their meaning in Beads, and an export that is read back changes nothing. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { test } from "node:test";
import { PmClient, resolveRuntimeStatusRegistry, readSettings } from "@unbrained/pm-cli/sdk";
import { createExtensionTestHarness } from "@unbrained/pm-cli/sdk/testing";
import extension from "../index.ts";
import { readLiveBeadsSnapshot } from "../reconcile.ts";
import { beadsStatuses } from "../status.ts";

// The import registers its field with a pm process: the one of this package.
process.env.PATH = `${resolve(import.meta.dirname, "..", "node_modules", ".bin")}${delimiter}${process.env.PATH}`;

const ROLES = { shipped: "terminal", dropped: "terminal_canceled", review: "active", waiting: "blocked", idea: "draft" } as const;
const IN_BEADS = { shipped: "closed", dropped: "canceled", review: "in_progress", waiting: "blocked", idea: "draft" } as const;

/** A new project that is removed after the test. */
async function project(t: { after(fn: () => void): void }): Promise<{ cwd: string; pmRoot: string; client: PmClient }> {
  const cwd = mkdtempSync(join(tmpdir(), "beads-status-")), pmRoot = join(cwd, ".agents", "pm");
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const client = new PmClient({ cwd, pmRoot, author: "fixture", noExtensions: true });
  await client.init("own", { defaults: true, mergeFence: false, agentGuidance: "skip" });
  return { cwd, pmRoot, client };
}

test("each status of the project's own stands for the one with its role, there and back", async (t) => {
  const { cwd, pmRoot, client } = await project(t), file = join(cwd, "issues.jsonl");
  for (const [status, role] of Object.entries(ROLES)) {
    await client.schemaAddStatus(status, { role: role === "terminal_canceled" ? ["terminal", role] : [role] });
    const { id } = (await client.create({ title: status, type: "Task" })).item;
    await client.update(id, { status, ...(role.startsWith("terminal") ? { closeReason: `Reason of ${status}` } : {}) });
  }
  const harness = await createExtensionTestHarness(extension, { name: "pm-beads", capabilities: ["commands", "importers", "schema"] });
  t.after(() => harness.deactivate());
  /** Run a command of the package in the project. */
  const run = (command: string, args: string[], options: Record<string, unknown>) => harness.runCommand({ command, args, options, pmRoot, global: { json: true, author: "fixture" } });
  await run("beads export", [], { output: file });
  const beads = readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { title: string; status: string; close_reason?: string });
  assert.deepEqual(Object.fromEntries(beads.map(({ title, status }) => [title, status])), IN_BEADS);
  assert.equal(beads.find(({ title }) => title === "shipped")!.close_reason, "Reason of shipped");

  const live = await readLiveBeadsSnapshot(pmRoot);
  assert.deepEqual(Object.fromEntries(live.map(({ fields }) => [fields.title, fields.status])), IN_BEADS, "an acknowledgement compares the same statuses");

  await run("beads import", [file], { upsert: true });
  const { items } = await client.listAllComplete();
  assert.deepEqual(Object.fromEntries(items.map(({ title, status }) => [title, status])), Object.fromEntries(Object.keys(ROLES).map((status) => [status, status])), "the items keep their own statuses");
});

test("statuses that both know and unknown ones stay as they are, and the one for new items is open", async (t) => {
  const { pmRoot, client } = await project(t);
  const statusOf = await beadsStatuses(pmRoot);
  for (const status of [undefined, "removed", ...resolveRuntimeStatusRegistry((await readSettings(pmRoot)).schema).by_id.keys()]) assert.equal(statusOf(status), status);

  await client.schemaAddStatus("queued", { role: ["active"] });
  assert.equal((await beadsStatuses(pmRoot))("queued"), "in_progress");
  const file = join(pmRoot, "schema", "workflows.json"), document = JSON.parse(readFileSync(file, "utf8")) as { workflow: Record<string, string> };
  document.workflow.open_status = "queued";
  writeFileSync(file, JSON.stringify(document));
  assert.equal((await beadsStatuses(pmRoot))("queued"), "open", "new items are queued in this project");
});
