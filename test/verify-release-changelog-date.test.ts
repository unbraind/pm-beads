/** Verify this repository's launcher without duplicating the pm-ops suite. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { devNull } from "node:os";
import { join, resolve } from "node:path";
import test, { type TestContext } from "node:test";
import { invocationsIn, main as sharedMain, verify as sharedVerify } from "pm-ops/release-changelog-date";
import { main, verify } from "../scripts/verify-release-changelog-date.ts";
import { scratchTracker } from "./support/tracker.ts";

const root = resolve(import.meta.dirname, "..");
const today = new Date().toISOString().slice(0, 10);

test("the launcher re-exports the shared verify and main", () => {
  assert.equal(verify, sharedVerify);
  assert.equal(main, sharedMain);
});

test("the launcher passes on this checkout as-is", () => {
  const { failures } = verify(root, today);
  assert.deepEqual(failures, [], failures.join("\n"));
  const output = execFileSync(process.execPath, ["scripts/verify-release-changelog-date.ts"], { cwd: root, encoding: "utf8" });
  assert.match(output, /^ok - the flag changes the heading:/m);
});

test("the launcher can be imported from Node stdin without running", () => {
  const imported = execFileSync(process.execPath, ["--input-type=module", "-"], {
    cwd: root, encoding: "utf8", input: 'import { verify } from "./scripts/verify-release-changelog-date.ts"; if (typeof verify !== "function") process.exit(1);',
  });
  assert.equal(imported, "", "importing from stdin must not run the launcher");
});

const fixtureDay = "2026-01-03";
const dateFromVersion = /(?<!\S)--date-from-version(?!\S)/gu;
const pinnedDay = /(?<!\S)--date-fallback(?:[ \t]+|=)\d{4}-\d{2}-\d{2}(?!\S)/u;

/** Select generator hooks and pin only those still deriving their date from the version. */
function pinChangelogHooks(scripts: Readonly<Record<string, string>>, day: string): Record<string, string> {
  const pinned = Object.fromEntries(Object.entries(scripts)
    .filter(([, script]) => script.split(/[|;&]/).some((segment) =>
      /(?<![\w-])pm-changelog\s/u.test(segment) &&
      (segment.search(dateFromVersion) !== -1 || pinnedDay.test(segment))))
    .map(([name, script]) => {
      const rewritten = script.replace(dateFromVersion, "--date-fallback " + day);
      assert.match(rewritten, pinnedDay, name + " must pin an ISO day");
      assert.equal(rewritten.search(dateFromVersion), -1, name + " must not retain a version-derived date");
      return [name, rewritten];
    }));
  assert.ok(Object.keys(pinned).length > 0, "at least one changelog hook must be selected");
  return pinned;
}

test("the launcher accepts pinned changelog hooks from the release-prepared manifest", async (t) => {
  const { scripts } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts: Record<string, string> };
  // Daily Release selects these default hooks, then replaces each date policy
  // with a literal fallback day. In this repository the operands are in the
  // hook text itself, so the same replacement can be replayed in memory.
  // https://github.com/unbraind/pm-ops/blob/v2026.12.10/.github/workflows/daily-release.yml#L61-L75
  // https://github.com/unbraind/pm-ops/blob/v2026.12.10/.github/workflows/daily-release.yml#L781-L795
  // https://github.com/unbraind/pm-ops/blob/v2026.12.10/scripts/prepare-release-changelog.ts#L17-L32
  // https://github.com/unbraind/pm-ops/blob/v2026.12.10/release-changelog-options.ts#L1990-L1992
  const releaseHooks = new Set(["changelog:full", "changelog:check", "release:notes"]);
  const releasePin = "--date-fallback 2026-01-04";
  const dateOption = /(?<!\S)--date-(?:from-version|fallback(?:[ \t]+|=)\d{4}-\d{2}-\d{2})(?!\S)/gu;
  const prepared = Object.fromEntries(Object.entries(scripts).map(([name, script]) =>
    [name, releaseHooks.has(name) ? script.replace(dateOption, releasePin) : script]));
  const releasePinned = Object.fromEntries(Object.entries(prepared).filter(([name, script]) =>
    releaseHooks.has(name) && script.includes(releasePin)));
  assert.ok(Object.keys(releasePinned).length > 0, "the release preparation replay must pin at least one hook");

  const checkedIn = pinChangelogHooks(scripts, fixtureDay);
  const pinned = pinChangelogHooks(prepared, fixtureDay);
  assert.deepEqual(pinned, { ...checkedIn, ...releasePinned },
    "release preparation must not drop any dated hook or change its pinned day");
  await assertPinnedFixture(t, pinned);
});

test("the launcher accepts pinned changelog hooks from the checked-in manifest", async (t) => {
  const { scripts } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts: Record<string, string> };
  await assertPinnedFixture(t, pinChangelogHooks(scripts, fixtureDay));
});

/** Verify every selected hook in a Git-isolated tracker with one delivered item. */
async function assertPinnedFixture(t: TestContext, pinned: Record<string, string>): Promise<void> {
  const manifest = JSON.stringify({ version: "2026.1.2", scripts: pinned }, null, 2);
  // verify spawns git itself, so cleaning only the fixture setup is not enough.
  const inherited = Object.entries(process.env).filter(([key]) => /^(?:GIT|PM)_/i.test(key));
  const isolated = {
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_NOSYSTEM: "1",
    PM_TELEMETRY_DISABLED: "1",
    PM_SENTRY_DISABLED: "1",
  };
  try {
    for (const [key] of inherited) delete process.env[key];
    Object.assign(process.env, isolated);
    const { dir: fixture, client } = await scratchTracker(t, "pm-beads-pinned-changelog-", { author: "fixture", subdir: ".agents/pm", name: "Pinned changelog" });
    writeFileSync(join(fixture, "package.json"), manifest);
    symlinkSync(join(root, "node_modules"), join(fixture, "node_modules"), "junction");
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: fixture });
    // The verifier's own generator probe requires a nonempty pending release.
    await client.create({
      type: "Chore", title: "Delivered fixture change", status: "closed",
      closeReason: "Fixture change delivered", author: "fixture",
    });
    execFileSync("git", ["add", "package.json"], { cwd: fixture });
    const { failures, notes } = verify(fixture, today);
    assert.deepEqual(failures, [], failures.join("\n"));
    // The shared parse exposes names, while verify reports the count.
    const invocations = invocationsIn({ file: "package.json", text: manifest });
    assert.deepEqual(new Set(invocations.map(({ script }) => script)), new Set(Object.keys(pinned)));
    const expectedAudit = `ok - package.json: ${invocations.length} generator invocation(s),`;
    assert.ok(notes.some((note) => note.startsWith(expectedAudit)), notes.join("\n"));
  } finally {
    for (const key of Object.keys(isolated)) delete process.env[key];
    Object.assign(process.env, Object.fromEntries(inherited));
  }
}
