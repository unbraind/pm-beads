import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { PmCliError, type PmClient } from "@unbrained/pm-cli/sdk";
import { updateTrackerItem } from "../identity.ts";
import { installFixtureExtension, scratchTracker } from "./support/tracker.ts";

const packageDir = resolve(import.meta.dirname, "..");
const modules = join(packageDir, "node_modules");

test("export and reconcile keep items whose type comes from another package", async t => {
  const { dir, pmRoot } = await scratchTracker(t, "beads-types-", { subdir: ".agents/pm" });
  await installFixtureExtension(pmRoot, packageDir, modules);
  const garden = join(pmRoot, "extensions", "garden");
  await mkdir(garden, { recursive: true });
  await writeFile(join(garden, "manifest.json"), JSON.stringify({ name: "garden", version: "1.0.0", entry: "./index.mjs", manifest_version: 1, capabilities: ["schema"] }));
  await writeFile(join(garden, "index.mjs"), `export default { activate(api) {
    api.registerItemTypes([{ name: "Plant", folder: "plants" }]);
    api.registerItemFields([{ name: "garden_marker", type: "string", default: "from-garden" }]);
  } };`);
  const pm = (...args: string[]): string => {
    const result = spawnSync(process.execPath, [join(modules, "@unbrained/pm-cli/dist/cli.js"), "--pm-path", pmRoot, ...args], { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  pm("create", "Plant", "Tomato", "--description", "Needs water");
  pm("create", "Task", "Buy soil", "--description", "Two bags");
  const rows = () => pm("beads", "export").trim().split("\n").map(line => JSON.parse(line) as { id: string; title: string; issue_type: string });
  const titles = () => rows().map(row => `${row.issue_type}: ${row.title}`).sort();
  assert.deepEqual(titles(), ["plant: Tomato", "task: Buy soil"]);

  const base = join(dir, "base.jsonl"); const incoming = join(dir, "incoming.jsonl"); const plan = join(dir, "plan.json");
  const exported = pm("beads", "export");
  await writeFile(base, exported);
  await writeFile(incoming, exported.replace("Tomato", "Tomato by the window").replace("Buy soil", "Buy more soil"));
  assert.equal((JSON.parse(pm("beads", "reconcile", base, "--source", "team", "--acknowledge", "--json")) as { acknowledged: number }).acknowledged, 2);
  pm("beads", "reconcile", incoming, "--source", "team", "--plan-out", plan, "--json");
  pm("beads", "reconcile", "--source", "team", "--apply-plan", plan, "--json");
  assert.deepEqual(titles(), ["plant: Tomato by the window", "task: Buy more soil"]);
});

test("an update passes on every error except an unknown item", async () => {
  const failing = (code: string) => ({ update: () => Promise.reject(new PmCliError("No", 1, { code })) }) as unknown as PmClient;
  const host = { update: () => Promise.resolve("written by the host") } as unknown as PmClient;
  assert.equal(await updateTrackerItem(failing("item_not_found"), host, "bd-1", {}), "written by the host");
  await assert.rejects(updateTrackerItem(failing("lock_conflict"), host, "bd-1", {}), { code: "lock_conflict" });
});
