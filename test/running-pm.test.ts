/** The package works with the pm that runs it, not with the first one on the PATH. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { test } from "node:test";
import { runningPm } from "../running-pm.ts";

const ROOT = resolve(import.meta.dirname, "..");
// The launcher follows links, as an isolated dependency store has them.
const CLI = realpathSync(join(ROOT, "node_modules", "@unbrained", "pm-cli", "dist", "cli.js"));

test("the running pm is found, or the one of the PATH outside of pm", () => {
  assert.deepEqual(runningPm(CLI), { command: process.execPath, prefix: [CLI] });
  assert.deepEqual(runningPm(import.meta.filename), { command: "pm", prefix: [] });
  assert.deepEqual(runningPm(join(ROOT, "missing.js")), { command: "pm", prefix: [] });
});

test("the installed package reads and writes with the running pm", { skip: process.platform === "win32" }, (t) => {
  const root = mkdtempSync(join(tmpdir(), "running-pm-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin"), used = join(root, "other-pm-used");
  mkdirSync(bin);
  writeFileSync(join(bin, "pm"), `#!/bin/sh\n: > '${used}'\nexit 1\n`);
  chmodSync(join(bin, "pm"), 0o755);
  // A tracker that the caller selects with PM_PATH or PM_GLOBAL_PATH stays out of it.
  const outside = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("PM_")));
  /** Run the pm of this package while another one comes first on the PATH. */
  const pm = (...args: string[]): string => {
    const run = spawnSync(process.execPath, [CLI, ...args], { cwd: root, encoding: "utf8", timeout: 120_000, env: { ...outside, HOME: root, PATH: `${bin}${delimiter}${process.env.PATH}`, PM_AUTHOR: "fixture", PM_TELEMETRY_DISABLED: "1", PM_SENTRY_DISABLED: "1", GIT_CEILING_DIRECTORIES: tmpdir() } });
    assert.equal(run.status, 0, `${args.join(" ")}: ${run.stderr}${run.stdout}`);
    return run.stdout;
  };
  pm("init", "own", "--defaults", "--agent-guidance", "skip", "--no-merge-fence");
  const [packed] = JSON.parse(execFileSync("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", root], { cwd: ROOT, encoding: "utf8", timeout: 120_000 })) as { filename: string }[];
  pm("package", "install", join(root, packed!.filename), "--project");
  writeFileSync(join(root, "issues.jsonl"), `${JSON.stringify({ id: "bd-1", title: "Buy soil", status: "open", priority: 2, issue_type: "task", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" })}\n`);
  pm("beads", "import", "issues.jsonl");
  assert.match(pm("list", "--json"), /Buy soil/);
  pm("beads", "export", "--output", "out.jsonl");
  assert.ok(existsSync(join(root, "out.jsonl")));
  assert.ok(!existsSync(used), "the pm of the PATH was used");
});
