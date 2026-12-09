/** Exercise the package launchers without scanning the worktree from its own coverage run. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

const root = join(import.meta.dirname, "..");

/** Use the actual npm-script entrypoint, but run it against a disposable source tree. */
function gateFixture(t: TestContext, gate: "lint" | "duplication", launcher: string) {
  const { scripts } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts: Record<string, string> };
  assert.equal(scripts[gate], `node scripts/${launcher}`);
  const cwd = mkdtempSync(join(tmpdir(), "beads-quality-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  /** Run in a child so the launcher can set a failing status without affecting node:test. */
  const run = () => spawnSync(process.execPath, [join(root, "scripts", launcher)], { cwd, encoding: "utf8" });
  return { cwd, run };
}

test("release:check runs lint before duplication and both before build", () => {
  const { scripts } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts: Record<string, string> };
  const qualitySteps = scripts["release:check"].split(" && ").filter(step =>
    ["npm run lint", "npm run duplication", "npm run build"].includes(step),
  );
  assert.deepEqual(qualitySteps, ["npm run lint", "npm run duplication", "npm run build"]);
});

test("lint accepts clean TypeScript and fails on a canonical rule violation", t => {
  const { cwd, run } = gateFixture(t, "lint", "lint.ts");
  const file = join(cwd, "source.ts");
  writeFileSync(file, "export const message = 'clean';\n");
  const clean = run();
  assert.equal(clean.status, 0, clean.stderr);
  writeFileSync(file, "export const message: any = 'invalid';\n");
  const invalid = run();
  assert.equal(invalid.status, 1, invalid.stderr);
  assert.match(invalid.stderr, /no-restricted-syntax/);
});

test("duplication accepts a unique source and fails when the same source is repeated", t => {
  const { cwd, run } = gateFixture(t, "duplication", "duplication-gate.ts");
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ duplicationGate: { threshold: 0, minTokens: 50 } }));
  const program = Array.from({ length: 10 }, (_, index) => `export const field${index} = ${index} * 2;\n`).join("");
  writeFileSync(join(cwd, "first.ts"), program);
  const clean = run();
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /1 source\(s\), 0 clone pair\(s\)/);
  writeFileSync(join(cwd, "second.ts"), program);
  const invalid = run();
  assert.equal(invalid.status, 1, invalid.stderr);
  assert.match(invalid.stdout, /first\.ts.*<->.*second\.ts|second\.ts.*<->.*first\.ts/);
});
