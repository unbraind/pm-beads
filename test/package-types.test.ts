/** Items whose type another package registered, in a real pm process with both packages installed. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { getActiveExtensionRegistrations, runWithActiveExtensions } from "@unbrained/pm-cli/sdk";
import { withPackageTypes } from "../workspace.ts";
import { installFixtureExtension, pinnedCliBin, scratchTracker } from "./support/tracker.ts";

const packageDir = resolve(import.meta.dirname, "..");
const modules = join(packageDir, "node_modules");
interface Row { id: string; title: string; issue_type: string; parent?: string; dependencies?: { depends_on_id: string }[] }

/** A project with the type Plant, some plants and one task, and a default field that the package added later. */
async function garden(t: TestContext, ...morePlants: string[]) {
  const { dir, pmRoot } = await scratchTracker(t, "beads-types-", { subdir: ".agents/pm" });
  await installFixtureExtension(pmRoot, packageDir, modules);
  const extension = join(pmRoot, "extensions", "garden");
  await mkdir(extension, { recursive: true });
  const install = async (fields: string) => {
    await writeFile(join(extension, "manifest.json"), JSON.stringify({ name: "garden", version: "1.0.0", entry: "./index.mjs", manifest_version: 1, capabilities: ["schema"] }));
    await writeFile(join(extension, "index.mjs"), `export default { activate(api) { api.registerItemTypes([{ name: "Plant", folder: "plants" }]); ${fields} } };`);
  };
  const env = { ...process.env, PATH: await pinnedCliBin(dir, packageDir) };
  /** Run pm in the project, whatever the outcome. */
  const run = (...args: string[]) => spawnSync(process.execPath, [join(modules, "@unbrained/pm-cli/dist/cli.js"), "--pm-path", pmRoot, ...args], { cwd: dir, encoding: "utf8", env });
  /** Run pm and return its output; a refusal fails the test. */
  const pm = (...args: string[]): string => {
    const result = run(...args);
    assert.equal(result.status, 0, `${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
    return result.stdout;
  };
  const created = (type: string, title: string, description: string) => (JSON.parse(pm("create", type, title, "--description", description, "--json", "--full-changed-fields")) as { id?: string; item?: { id: string } });
  await install("");
  const plant = created("Plant", "Tomato", "Needs water"); const task = created("Task", "Buy soil", "Two bags");
  for (const title of morePlants) created("Plant", title, "Needs sun");
  await install('api.registerItemFields([{ name: "garden_marker", type: "string", default: "from-garden" }]);');
  const rows = () => pm("beads", "export").trim().split("\n").map(line => JSON.parse(line) as Row);
  const file = async (name: string, content: unknown[]) => {
    await writeFile(join(dir, name), content.map(row => JSON.stringify(row)).join("\n") + "\n");
    return join(dir, name);
  };
  /** Every item with its type; no item may hold the default field of the other package. */
  const summary = () => {
    const { items } = JSON.parse(pm("list", "--all", "--json", "--full", "--no-truncate", "--output-budget", "unbounded")) as { items: Record<string, unknown>[] };
    assert.deepEqual(items.filter(item => item.garden_marker !== undefined).map(item => item.title), []);
    return items.map(item => `${String(item.type)}: ${String(item.title)}`).sort();
  };
  return { dir, pmRoot, run, pm, rows, file, summary, plant: (plant.item?.id ?? plant.id)!, task: (task.item?.id ?? task.id)! };
}

test("export and reconcile edit, convert and create items of a package type", async t => {
  const { dir, pm, rows, file, summary, plant, task } = await garden(t);
  const base = rows();
  assert.deepEqual(base.map(row => `${row.issue_type}: ${row.title}`).sort(), ["plant: Tomato", "task: Buy soil"]);
  const plan = join(dir, "plan.json");
  pm("beads", "reconcile", await file("base.jsonl", base), "--source", "team", "--acknowledge", "--json");
  const incoming = [
    ...base.map(row => row.id === plant ? { ...row, title: "Tomato by the window" } : { ...row, issue_type: "plant", title: "Basil" }),
    { id: "bd-new", title: "Mint", issue_type: "plant", status: "open", priority: 2 },
  ];
  pm("beads", "reconcile", await file("incoming.jsonl", incoming), "--source", "team", "--plan-out", plan, "--json");
  pm("beads", "reconcile", "--source", "team", "--apply-plan", plan, "--json");
  assert.deepEqual(summary(), ["Plant: Basil", "Plant: Mint", "Plant: Tomato by the window"]);
  assert.equal(rows().find(row => row.id === task)?.issue_type, "plant");
});

test("a failed reconcile takes back its change to an item of a package type", async t => {
  const { dir, run, pm, rows, file, summary } = await garden(t, "Basil");
  const base = rows();
  const plan = join(dir, "plan.json");
  pm("beads", "reconcile", await file("base.jsonl", base), "--source", "team", "--acknowledge", "--json");
  // Changes run in the order of their ids: the first plant is renamed before the second one fails.
  const [first, second] = base.filter(row => row.issue_type === "plant").map(row => row.id).sort();
  const incoming = base.map(row => row.id === first ? { ...row, title: "Renamed" } : row.id === second ? { ...row, issue_type: "no-such-type" } : row);
  pm("beads", "reconcile", await file("incoming.jsonl", incoming), "--source", "team", "--plan-out", plan, "--json");
  const failed = run("beads", "reconcile", "--source", "team", "--apply-plan", plan, "--json");
  assert.notEqual(failed.status, 0);
  assert.doesNotMatch(failed.stderr, /recovery_required/);
  assert.deepEqual(summary(), ["Plant: Basil", "Plant: Tomato", "Task: Buy soil"]);
  assert.match(pm("history", first!, "--json", "--full"), /Renamed/, "the change was made and taken back");
});

test("import finds items of a package type as match, parent and dependency", async t => {
  const { pm, rows, file, summary, plant } = await garden(t);
  pm("beads", "import", await file("first.jsonl", [{ id: "bd-rose", title: "Rose", issue_type: "plant", status: "open", priority: 1 }]), "--upsert");
  pm("beads", "import", await file("second.jsonl", [
    { id: "bd-rose", title: "Red rose", issue_type: "plant", status: "open", priority: 1 },
    { id: "bd-bud", title: "Cut the buds", issue_type: "task", status: "open", priority: 1, parent: plant, dependencies: [{ issue_id: "bd-bud", depends_on_id: "bd-rose", type: "blocks" }] },
  ]), "--upsert");
  pm("beads", "import", await file("third.jsonl", [
    { id: "bd-moss", title: "Moss", issue_type: "plant", status: "closed", priority: 1, close_reason: "Dried out", closed_at: "2026-12-01T00:00:00.000Z" },
    { id: "bd-vase", title: "Find a vase", issue_type: "task", status: "open", priority: 1, dependencies: [{ issue_id: "bd-vase", depends_on_id: "bd-rose", type: "blocks" }] },
  ]), "--upsert");
  assert.deepEqual(summary(), ["Plant: Moss", "Plant: Red rose", "Plant: Tomato", "Task: Buy soil", "Task: Cut the buds", "Task: Find a vase"]);
  const byId = new Map(rows().map(row => [row.id, row]));
  assert.equal(byId.get("bd-bud")?.parent, plant);
  const { status, close_reason, closed_at } = byId.get("bd-moss") as unknown as Record<string, string>;
  assert.deepEqual([status, close_reason, closed_at], ["closed", "Dried out", "2026-12-01T00:00:00.000Z"]);
  for (const id of ["bd-bud", "bd-vase"]) assert.ok(byId.get(id)?.dependencies?.some(edge => edge.depends_on_id === "bd-rose"), id);
});

test("migrate-identities and transfer work with items of a package type", async t => {
  const { dir, pmRoot, pm, file, summary, plant } = await garden(t);
  pm("update", plant, "--description", "Needs water\n\n[bead_id: bd-old]", "--unset", "garden_marker");
  const { migrated, skipped } = JSON.parse(pm("beads", "migrate-identities", "--apply", "--json")) as { migrated: string[]; skipped: string[] };
  assert.deepEqual([migrated, skipped], [[plant], []]);
  const plan = join(dir, "exchange.json");
  pm("beads", "transfer", await file("rows.jsonl", [{ id: "bd-fern", title: "Fern", issue_type: "plant", status: "open", priority: 2 }]), "--source", "team", "--select", "bd-fern", "--plan-out", plan, "--json");
  pm("beads", "transfer", "--apply-plan", plan, "--json");
  assert.deepEqual(summary(), ["Plant: Fern", "Plant: Tomato", "Task: Buy soil"]);
  assert.equal((await readdir(join(pmRoot, "plants"))).length, 2);
});

test("a command changes nothing about the packages of the running pm", async t => {
  const { pmRoot } = await garden(t);
  const names = () => {
    const active = getActiveExtensionRegistrations();
    return { types: active?.item_types.map(entry => entry.name), fields: active?.item_fields.map(entry => entry.name) };
  };
  await runWithActiveExtensions({ path: pmRoot }, async () => {
    const before = names();
    assert.ok(before.types?.includes("garden") && before.fields?.includes("garden"));
    await withPackageTypes(pmRoot, () => withPackageTypes(pmRoot, () => assert.deepEqual(names(), { types: before.types, fields: [] })));
    assert.deepEqual(names(), before);
  });
});
