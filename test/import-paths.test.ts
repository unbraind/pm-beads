/**
 * Import-path behavior tests driven through a scripted real `pm` executable.
 *
 * These tests exercise the spawn-based branches of the importer black-box: by
 * putting ./fixtures/stub-pm.ts on PATH, `index.ts` runs its production code
 * unchanged while the child answers with scripted failure and recovery behavior
 * (failing updates, invalid-type rejections, failing closes and history
 * repairs). A few pure helpers that are unreachable through the CLI surface are
 * driven directly and labeled as such.
 */

import assert from "node:assert/strict";
import { scratchTracker } from "./support/tracker.ts";
import test from "node:test";

import {
  CommandError,
  EXIT_CODE,
  parseBeadsFile,
} from "../index.ts";
import {CHMOD_ROOT_SKIP, EXISTING_MARKER_ITEM, envelope, harness, jsonl, runCommand, runConfiguredImport, runImport, stubScenario, type ImportResult, type StubScenario} from "./helpers.ts";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The repo-local real pm binary's directory, resolved against THIS file rather
// than process.cwd(), so the test does not depend on the runner's working
// directory being the repository root.
const REPO_BIN_DIR = dirname(fileURLToPath(import.meta.resolve("../node_modules/.bin/pm")));

/** Write the standard input file for a scripted import. */
function writeImportRows(s: StubScenario, rows: Parameters<typeof jsonl>[0]): string {
  const file = s.jsonlPath("in.jsonl");
  writeFileSync(file, jsonl(rows), "utf-8");
  return file;
}

/** Run the import against the harness's scripted workspace. */
function importFromStub(
  ext: Awaited<ReturnType<typeof harness>>, s: StubScenario, file: string, options: Record<string, unknown> = {},
): Promise<ImportResult> {
  return runImport(ext, { args: [file], options, pmRoot: join(s.dir, "ws") });
}

test("an empty input file reports zero imports without spawning any pm command", async () => {
  const ext = await harness();
  const s = stubScenario({});
  try {
    const file = s.jsonlPath("empty.jsonl");
    writeFileSync(file, "\n\n", "utf-8");
    const result = await importFromStub(ext, s, file);
    assert.deepEqual(result, { imported: 0, skipped: 0 });
    assert.deepEqual(s.logLines(), []);
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

for (const [name, options, message] of [
  ["--upsert without preserved ids is a usage error", { upsert: true, "no-preserve-ids": true }, /--upsert requires/],
  ["--merge-strategy without --upsert is a usage error", { "merge-strategy": "skip" }, /only applies with --upsert/],
] as const) {
  test(name, async () => {
    const ext = await harness();
    const s = stubScenario({});
    try {
      const file = writeImportRows(s, [{ id: "bd-1", title: "A" }]);
      await assert.rejects(
        () => importFromStub(ext, s, file, options),
        (err: unknown) => err instanceof CommandError && err.exitCode === EXIT_CODE.USAGE && message.test(err.message),
      );
    } finally {
      await ext.deactivate();
      s.restorePath();
    }
  });
}

test("merge-strategy fail aborts before any write when a bead id already exists in the workspace", async () => {
  const ext = await harness();
  const s = stubScenario({ listEnvelope: envelope([EXISTING_MARKER_ITEM]) });
  try {
    const file = writeImportRows(s, [{ id: "bd-1", title: "A" }]);
    await assert.rejects(
      () => importFromStub(ext, s, file, { upsert: true, "merge-strategy": "fail" }),
      (err: unknown) => {
        assert.ok(err instanceof CommandError && /already imported as pm-existing-1/.test(err.message));
        // All-or-nothing: only the list read may have happened, no writes.
        assert.ok(s.logLines().every((argv) => argv.includes("list")));
        return true;
      },
    );
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

test("merge-strategy fail aborts when the same bead id appears twice in the input", async () => {
  const ext = await harness();
  const s = stubScenario({ listEnvelope: envelope([]) });
  try {
    const file = writeImportRows(s, [
      { id: "bd-9", title: "First" },
      { id: "bd-9", title: "Second" },
    ]);
    await assert.rejects(
      () => importFromStub(ext, s, file, { upsert: true, "merge-strategy": "fail" }),
      (err: unknown) => err instanceof CommandError && /appears more than once in the input \(records 1 and 2\)/.test(err.message),
    );
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

test("dry-run previews creates per batch without writing anything", async () => {
  const ext = await harness();
  const s = stubScenario({});
  try {
    const file = writeImportRows(s, [
      { id: "bd-1", title: "One" },
      { id: "bd-2", title: "Two" },
    ]);
    const result = await importFromStub(ext, s, file, { "dry-run": true, "batch-size": "1" });
    assert.equal(result.wouldImport, 2);
    assert.equal(result.batches, 2);
    assert.deepEqual(s.logLines(), []);
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

test("a successful import wires blocker edges and parent links to the created ids", async () => {
  const ext = await harness();
  const s = stubScenario({
    listEnvelope: envelope([]),
    create: {},
  });
  try {
    const file = writeImportRows(s, [
      { id: "bd-1", title: "Parent task", priority: 1, labels: ["core"], assignee: "ana", sprint: "S1", release: "R1", deadline: "2030-01-02T03:04:05Z" },
      { id: "bd-2", title: "Child task", parent: "bd-1", dependencies: [{ depends_on_id: "bd-1" }] },
    ]);
    const result = await importFromStub(ext, s, file);
    assert.equal(result.imported, 2);
    assert.equal(result.dependencies, 1);
    assert.equal(result.parents, 1);
    assert.equal(result.filtered, undefined);
    const updates = s.logLines().filter((argv) => argv.includes("update"));
    const childUpdate = updates.find((argv) => argv.includes("pm-stub-2"))!;
    assert.ok(childUpdate.some((a) => a.startsWith('id="pm-stub-1",')), "blocker edge resolves to the created parent id");
    const parentUpdate = updates.find((argv) => argv.includes("--parent"))!;
    assert.ok(parentUpdate.includes("pm-stub-1"), "parent link resolves via beadToPm");
    const firstCreate = s.logLines().find((argv) => argv.includes("create"))!;
    for (const flag of ["--priority", "1", "--tags", '["core"]', "--assignee", "ana", "--sprint", "S1", "--release", "R1", "--deadline"]) {
      assert.ok(firstCreate.includes(flag), `create carries ${flag}`);
    }
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

test("merge-strategy skip leaves matched items untouched but keeps their edges resolvable", async () => {
  const ext = await harness();
  const s = stubScenario({
    listEnvelope: envelope([EXISTING_MARKER_ITEM]),
  });
  try {
    const file = writeImportRows(s, [
      { id: "bd-1", title: "Existing" },
      { id: "bd-2", title: "Blocked by existing", dependencies: ["bd-1"] },
    ]);
    const result = await importFromStub(ext, s, file, { upsert: true, "merge-strategy": "skip" });
    assert.equal(result.imported, 1);
    assert.equal(result.skipped, 1);
    assert.ok(!s.logLines().some((argv) => argv.includes("update") && !argv.includes("--dep")),
      "the matched item is never updated");
    const depArgs = s.logLines().find((argv) => argv.includes("--dep"))!;
    assert.ok(depArgs.some(arg => arg.startsWith('id="pm-existing-1",kind=blocked_by,author=')), "edges resolve to the skipped item's pm id with explicit authorship");
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

test("upsert update omits an unchanged status, routes closed through pm close, and replaces deps", async () => {
  const ext = await harness();
  const s = stubScenario({
    listEnvelope: envelope([
      { ...EXISTING_MARKER_ITEM, bead_id: "bd-1", status: "open" },
      { id: "pm-existing-2", bead_id: "bd-2", title: "Second", status: "closed", description: "" },
    ]),
  });
  try {
    const file = writeImportRows(s, [
      { id: "bd-1", title: "Existing", status: "closed", close_reason: "done upstream", closed_at: "2029-05-05T05:05:05Z" },
      { id: "bd-2", title: "Already closed", status: "closed", dependencies: ["bd-1"] },
    ]);
    const result = await importFromStub(ext, s, file, { upsert: true });
    assert.equal(result.updated, 2);
    const closeCalls = s.logLines().filter((argv) => argv.includes("close"));
    assert.equal(closeCalls.length, 1, "an already-closed item is not closed again");
    assert.ok(closeCalls[0].includes("done upstream"), "close reason is the source record's own evidence");
    assert.ok(closeCalls[0].includes("--completed-at"), "source completion time is carried");
    const firstUpdate = s.logLines().find((argv) => argv.includes("update") && argv.includes("pm-existing-1"))!;
    assert.ok(!firstUpdate.includes("--status"), "unchanged status is omitted");
    assert.equal(s.logLines().filter((argv) => argv.includes("--dep")).length, 1, "one update sets all links");
    assert.ok(s.logLines().some((a) => a.some((x) => x.startsWith('id="pm-existing-1",'))), "edge resolves to existing item id");
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

test("a strict-type rejection on update retries once without --type and preserves the canonical type", async () => {
  const ext = await harness();
  const s = stubScenario({
    listEnvelope: envelope([{ ...EXISTING_MARKER_ITEM, bead_id: "bd-1" }]),
    update: { invalidTypeTimes: 1 },
  });
  try {
    const file = writeImportRows(s, [{ id: "bd-1", title: "Synonym typed", issue_type: "bug" }]);
    const result = await importFromStub(ext, s, file, { upsert: true });
    assert.equal(result.updated, 1);
    const titleUpdates = s.logLines().filter((argv) =>
      argv.includes("update") && !argv.some((a) => ["--dep", "--replace-deps", "--clear-deps", "--parent"].includes(a)));
    assert.equal(titleUpdates.length, 2, "the rejected update is retried exactly once as a separate process");
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

test("a failed update counts the record as skipped and still resolves other records' edges to it", async () => {
  const ext = await harness();
  const s = stubScenario({
    listEnvelope: envelope([{ ...EXISTING_MARKER_ITEM, bead_id: "bd-1" }]),
    update: { fail: true },
  });
  try {
    const file = writeImportRows(s, [
      { id: "bd-1", title: "Broken" },
      { id: "bd-3", title: "Depends on broken", dependencies: ["bd-1"] },
    ]);
    const result = await importFromStub(ext, s, file, { upsert: true });
    assert.ok(s.logLines().some(argv => argv.includes("update") && argv.includes("--title") && argv.includes("Broken")), "the structured item reaches the failing update transport");
    assert.equal(result.updated, 0);
    assert.equal(result.skipped, 1);
    const depArgs = s.logLines().find((argv) => argv.includes("--dep"))!;
    assert.ok(depArgs.some(arg => arg.startsWith('id="pm-existing-1",kind=blocked_by,author=')), "edge kept pointing at the existing item with explicit authorship");
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

test("when every attempted record fails the import throws instead of reporting success", async () => {
  const ext = await harness();
  const s = stubScenario({ listEnvelope: envelope([]), create: { fail: true } });
  try {
    const file = writeImportRows(s, [{ id: "bd-1", title: "Doomed" }]);
    await assert.rejects(
      () => importFromStub(ext, s, file),
      (err: unknown) => err instanceof CommandError && /No items imported — all 1 attempted record\(s\) failed\./.test(err.message),
    );
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

test("a create that succeeds without a usable id fails that record, not the import", async () => {
  const ext = await harness();
  const s = stubScenario({ listEnvelope: envelope([]), create: { noId: true } });
  try {
    const file = writeImportRows(s, [{ id: "bd-1", title: "Ghost" }]);
    await assert.rejects(
      () => importFromStub(ext, s, file),
      (err: unknown) => err instanceof CommandError && /No items imported/.test(err.message),
    );
    // The child exited 0 — the record failed on id extraction, not on the spawn.
    assert.equal(s.logLines().filter((argv) => argv.includes("create")).length, 1);
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

test("a failed terminal close on a fresh create counts the record as failed", async () => {
  const ext = await harness();
  const s = stubScenario({
    listEnvelope: envelope([]),
    create: {},
    close: { fail: true },
  });
  try {
    const file = s.jsonlPath("in.jsonl");
    // The open record succeeds so the import completes; only the closed one fails.
    writeFileSync(file, jsonl([
      { id: "bd-1", title: "Healthy" },
      { id: "bd-2", title: "Closed upstream", status: "done" },
    ]), "utf-8");
    const result = await importFromStub(ext, s, file);
    assert.equal(result.imported, 1);
    assert.equal(result.skipped, 1);
    assert.ok(s.logLines().some((argv) => argv.includes("close") && argv.includes("--reason")));
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

test("dependency-edge and parent-link failures degrade to warnings, not crashes", async () => {
  const ext = await harness();
  const s = stubScenario({
    listEnvelope: envelope([]),
    depFail: true,
    parentFail: true,
  });
  try {
    const file = writeImportRows(s, [
      { id: "bd-1", title: "Anchor" },
      { id: "bd-2", title: "Wired", dependencies: ["bd-1"], parent: "bd-1" },
    ]);
    const result = await importFromStub(ext, s, file);
    assert.equal(result.imported, 2);
    assert.equal(result.dependencies ?? 0, 0);
    assert.equal(result.parents ?? 0, 0);
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

// --- Timestamp fidelity ----------------------------------------------------

const ISO = "2026-01-02T03:04:05.000Z";

/** Scenario preloaded with a persisted item file the stub-created id maps to. */
function scenarioWithItem(itemBody: string): ReturnType<typeof stubScenario> {
  return stubScenario(
    { listEnvelope: envelope([]) },
    { "tasks/pm-stub-1.toon": itemBody },
  );
}

test("source timestamps are explicitly skipped without item or history writes", async () => {
  const ext = await harness();
  const original = 'id: pm-stub-1\ntitle: T\ncreated_at: "2000-01-01T00:00:00.000Z"\n';
  const s = scenarioWithItem(original);
  try {
    const file = writeImportRows(s, [{ id: "bd-1", title: "Timed", created_at: ISO, updated_at: ISO }]);
    const result = await runImport(ext, { args: [file], options: {}, pmRoot: s.dir });
    assert.equal(result.timestamped ?? 0, 0);
    assert.equal(readFileSync(join(s.dir, "tasks", "pm-stub-1.toon"), "utf-8"), original);
    assert.ok(!s.logLines().some(argv => argv.includes("history-repair")));
  } finally { await ext.deactivate(); s.restorePath(); }
});

test("records without valid timestamps skip the timestamp pass", async () => {
  const ext = await harness();
  const s = scenarioWithItem("id: pm-stub-1\ntitle: T\n");
  try {
    const file = writeImportRows(s, [{ id: "bd-1", title: "Untimed" }, { id: "bd-2", title: "Invalid time", created_at: "bad" }]);
    const result = await runImport(ext, { args: [file], options: {}, pmRoot: s.dir });
    assert.equal(result.timestamped ?? 0, 0);
  } finally { await ext.deactivate(); s.restorePath(); }
});

// --- Directly-driven defensive helpers -------------------------------------

test("parseBeadsFile substitutes an __invalid sentinel instead of dropping a malformed line", () => {
  const dir = mkdtempSync(join(tmpdir(), "beads-parse-"));
  try {
    const file = join(dir, "mixed.jsonl");
    writeFileSync(file, '{"id":"a","title":"ok"}\n{broken}\n', "utf-8");
    const records = parseBeadsFile(file);
    assert.equal(records.length, 2);
    assert.equal(records[1].__invalid, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a row filter excludes matching records from a real import and reports the count", async () => {
  const ext = await harness();
  const s = stubScenario({ listEnvelope: envelope([]) });
  try {
    const file = writeImportRows(s, [
      { id: "bd-keep", title: "Keep", issue_type: "bug" },
      { id: "bd-skip", title: "Skip", issue_type: "task" },
    ]);
    const result = await importFromStub(ext, s, file, { "filter-type": "bug" });
    assert.equal(result.imported, 1);
    assert.equal(result.filtered, 1);
    const createdTitles = s.logLines().filter((argv) => argv.includes("create"));
    assert.equal(createdTitles.length, 1);
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

test("a failed dependency replace on an upserted item degrades to a warning", async () => {
  const ext = await harness();
  const s = stubScenario({
    listEnvelope: envelope([{ ...EXISTING_MARKER_ITEM, bead_id: "bd-1" }]),
    depFail: true,
  });
  try {
    const file = writeImportRows(s, [
      // The workspace-matched bead (bd-1 via the marker) carries edges itself,
      // so its UPSERT path takes the failing dependency update.
      { id: "bd-1", title: "Existing", dependencies: ["bd-3"] },
      { id: "bd-3", title: "Fresh anchor" },
    ]);
    const result = await importFromStub(ext, s, file, { upsert: true });
    // bd-1 is upserted WITH edges → the dependency update fails → warning.
    assert.ok(s.logLines().some((argv) => argv.includes("--dep")));
    assert.equal(result.dependencies ?? 0, 0);
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

test("the legacy beads-import alias command runs the same import core", async () => {
  const ext = await harness();
  const s = stubScenario({ listEnvelope: envelope([]) });
  try {
    const file = writeImportRows(s, [{ id: "bd-alias", title: "Via alias" }]);
    const result = (await runCommand(ext, {
      command: "beads-import",
      args: [file],
      options: {},
      pmRoot: join(s.dir, "ws"),
    })) as ImportResult;
    assert.equal(result.imported, 1);
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

test("an import that depends on a workspace item refuses an unreadable tracker before it writes", { skip: CHMOD_ROOT_SKIP }, async () => {
  const ext = await harness();
  const s = stubScenario({
    listEnvelope: envelope([{ id: "pm-old", title: "Old", description: "[bead_id: bd-old]" }]),
  });
  try {
    // The CLI fallback (the scripted pm) knows bd-old, so the file is valid.
    // Linking it needs the tracker itself, which the SDK cannot read.
    mkdirSync(join(s.dir, "ws"), { recursive: true });
    chmodSync(join(s.dir, "ws"), 0o000);
    const file = writeImportRows(s, [{ id: "bd-new", title: "Depends on old", dependencies: ["bd-old"] }]);
    await assert.rejects(importFromStub(ext, s, file), /Tracker root is not readable/u);
    assert.ok(!s.logLines().some((argv) => argv.includes("create") || argv.includes("update")));
  } finally {
    chmodSync(join(s.dir, "ws"), 0o755);
    await ext.deactivate();
    s.restorePath();
  }
});

test("--tags overrides record labels; --no-preserve-timestamps skips pass three", async () => {
  const ext = await harness();
  const s = stubScenario({ listEnvelope: envelope([]) });
  try {
    const file = writeImportRows(s, [
      { id: "bd-t1", title: "Tagged", labels: ["from-record"], created_at: "2026-01-01T00:00:00.000Z" },
      { id: "bd-t2", name: "Name Field Wins" },
    ]);
    const result = await importFromStub(ext, s, file, { tags: "override-all", "no-preserve-timestamps": true });
    assert.equal(result.imported, 2);
    assert.equal(result.timestamped ?? 0, 0, "timestamps are not preserved when opted out");
    const firstCreate = s.logLines().find((argv) => argv.includes("create"))!;
    assert.deepEqual(firstCreate.slice(firstCreate.indexOf("--tags") + 1, firstCreate.indexOf("--tags") + 2), ["override-all"]);
    const creates = s.logLines().filter((argv) => argv.includes("create"));
    const secondCreate = creates[1]!;
    assert.ok(secondCreate.includes("Name Field Wins"), `the \`name\` alias satisfies the title: ${JSON.stringify(creates)}`);
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

test("a one-byte read buffer kills the real pm child and is reported as a buffer overrun", { skip: CHMOD_ROOT_SKIP }, async () => {
  const ext = await harness();
  const dir = mkdtempSync(join(tmpdir(), "beads-enobufs-"));
  mkdirSync(dir, { recursive: true });
  const savedPath = process.env.PATH ?? "";
  const originalBuffer = process.env.PM_JSON_MAX_BUFFER;
  // The repo-local CLI answers every list with more than one byte, so a 1-byte
  // cap kills the child mid-read — the exact unattributable failure the cap
  // exists to name.
  process.env.PATH = `${REPO_BIN_DIR}:${savedPath}`;
  process.env.PM_JSON_MAX_BUFFER = "1";
  try {
    // The input file itself must be readable; the overrun then happens in the
    // workspace cross-check's real `pm list` child.
    writeFileSync(join(dir, "in.jsonl"), '{"id":"bd-1","title":"Fine"}\n', "utf-8");
    mkdirSync(join(dir, "ws-exists-but-uninitialized"), { recursive: true });
    // An unreadable root makes the SDK store refuse, forcing the real CLI read
    // that then overruns the one-byte buffer.
    chmodSync(join(dir, "ws-exists-but-uninitialized"), 0o000);
    await assert.rejects(
      () => runCommand(ext, {
        command: "beads validate",
        args: [join(dir, "in.jsonl")],
        options: {},
        pmRoot: join(dir, "ws-exists-but-uninitialized"),
      }),
      (err: unknown) => err instanceof CommandError && /exceeded the 1 byte read buffer/.test(err.message),
    );
  } finally {
    process.env.PATH = savedPath;
    if (originalBuffer === undefined) delete process.env.PM_JSON_MAX_BUFFER;
    else process.env.PM_JSON_MAX_BUFFER = originalBuffer;
    chmodSync(join(dir, "ws-exists-but-uninitialized"), 0o755);
    await ext.deactivate();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--no-preserve-ids imports without bead markers and --batch-size batches real writes", async () => {
  const ext = await harness();
  const s = stubScenario({ listEnvelope: envelope([]) });
  try {
    const file = writeImportRows(s, [
      { id: "bd-a", title: "A" },
      { id: "bd-b", title: "B" },
    ]);
    const result = await importFromStub(ext, s, file, { "no-preserve-ids": true, "batch-size": "1" });
    assert.equal(result.imported, 2);
    assert.equal(result.batches, 2);
    for (const create of s.logLines().filter((argv) => argv.includes("create"))) {
      assert.ok(!create.some((a) => String(a).includes("[bead_id:")), "no provenance marker is written");
    }
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

test("the configured legacy beads-import alias also falls back to the file key", async t => {
  const ext = await harness();
  t.after(() => ext.deactivate());
  const { pmRoot, client } = await scratchTracker(t, "beads-configured-alias-", { author: "fixture" });
  const file = join(pmRoot, "opt.jsonl");
  writeFileSync(file, jsonl([{ id: "bd-opt2", title: "Via alias option" }]), "utf-8");
  await assert.rejects(runCommand(ext, { command: "beads-import", options: { file }, pmRoot }), { code: "unknown_option" });
  assert.equal((await runConfiguredImport(ext, "beads-import", pmRoot, file)).imported, 1);
  assert.deepEqual((await client.listAllComplete()).items.map(item => item.bead_id), ["bd-opt2"]);
});


test("identity field registration failures stop before creating or updating source rows", async () => {
  const ext = await harness();
  try {
    for (const stderr of ["registration refused", ""]) {
      const scenario = stubScenario({ schemaFail: { stderr } });
      try {
        const file = scenario.jsonlPath("rows.jsonl");
        writeFileSync(file, jsonl([{ id: "source", title: "Source" }]));
        await assert.rejects(runImport(ext, { pmRoot: scenario.dir, args: [file], options: {} }),
          new RegExp(stderr || "Could not register Beads identity field"));
        assert.ok(!scenario.logLines().some(args => args.includes("create")));
      } finally { scenario.restorePath(); }
    }
  } finally { await ext.deactivate(); }
});

test("merge-strategy fail looks only at the rows that the import would write", async () => {
  const ext = await harness();
  const s = stubScenario({ listEnvelope: envelope([EXISTING_MARKER_ITEM]) });
  try {
    // The filter leaves out the row that collides, and a row without an id cannot collide.
    const file = writeImportRows(s, [{ id: "bd-1", title: "Filtered", issue_type: "bug" }, { title: "No id", issue_type: "epic" }, { id: "bd-3", title: "Wanted", issue_type: "epic" }]);
    const result = await importFromStub(ext, s, file, { upsert: true, "merge-strategy": "fail", "filter-type": "epic", "dry-run": true });
    assert.deepEqual(result, { dryRun: true, wouldImport: 2, wouldUpdate: 0, wouldSkip: 0, filtered: 1 });
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});

test("the refusal of unreadable ids names five records and counts the rest", async () => {
  const ext = await harness();
  const s = stubScenario({ listEnvelope: envelope([]) });
  try {
    const file = writeImportRows(s, Array.from({ length: 7 }, (_row, index) => ({ id: `${index}${"x".repeat(5000)}`, title: `Row ${index}` })));
    await assert.rejects(() => importFromStub(ext, s, file), (error: unknown) => {
      assert.ok(error instanceof CommandError);
      assert.match(error.message, /refusing to import: 7 record\(s\)/);
      assert.equal(error.message.match(/^ {2}record /gm)?.length, 5);
      assert.match(error.message, /\.\.\. and 2 more/);
      return true;
    });
  } finally {
    await ext.deactivate();
    s.restorePath();
  }
});
