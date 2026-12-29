/** Statuses of the project's own keep their meaning in Beads, and an export that is read back changes nothing. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { PmClient, resolveRuntimeStatusRegistry, readSettings } from "@unbrained/pm-cli/sdk";
import { createExtensionTestHarness } from "@unbrained/pm-cli/sdk/testing";
import extension from "../index.ts";
import { beadsStatuses } from "../status.ts";

const ROLES = { shipped: "terminal", dropped: "terminal_canceled", review: "active", waiting: "blocked", idea: "draft" } as const;
const IN_BEADS = { shipped: "closed", dropped: "canceled", review: "in_progress", waiting: "blocked", idea: "draft" } as const;

test("each status of the project's own stands for the one with its role, there and back", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "beads-status-")), pmRoot = join(cwd, ".agents", "pm"), file = join(cwd, "issues.jsonl");
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const client = new PmClient({ cwd, pmRoot, author: "fixture", noExtensions: true });
  await client.init("own", { defaults: true, mergeFence: false, agentGuidance: "skip" });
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

  await run("beads import", [file], { upsert: true });
  const { items } = await client.listAllComplete();
  assert.deepEqual(Object.fromEntries(items.map(({ title, status }) => [title, status])), Object.fromEntries(Object.keys(ROLES).map((status) => [status, status])), "the items keep their own statuses");
});

test("statuses that both know and unknown ones stay as they are", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "beads-status-")), pmRoot = join(cwd, ".agents", "pm");
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  await new PmClient({ cwd, pmRoot, author: "fixture", noExtensions: true }).init("own", { defaults: true, mergeFence: false, agentGuidance: "skip" });
  const statusOf = await beadsStatuses(pmRoot);
  for (const status of [undefined, "removed", ...resolveRuntimeStatusRegistry((await readSettings(pmRoot)).schema).by_id.keys()]) assert.equal(statusOf(status), status);
});
