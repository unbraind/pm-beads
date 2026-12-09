/** Exercise one immutable npm artifact through five real npm/Bun host installation paths. */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type * as RepairSdk from "../repair.ts";
import { decodePackedOutput, hashArtifact, packedTools, type PackedLauncher } from "./support/packed-acceptance.ts";
const root = resolve(import.meta.dirname, ".."), scratch = await mkdtemp(join(tmpdir(), "beads-repair-pack-"));
const { pack, openTracker, exercise } = packedTools(scratch);

/** Link the actual installed package into a real non-git tracker and run the selected launcher. */
async function accept(launcher: PackedLauncher): Promise<void> {
  const { name, client, file, source, sdk, launch } = await openTracker<typeof RepairSdk>(launcher);
  for (const format of ["json", "toon"]) {
    const output = launch(["beads", "repair", file], format);
    assert.equal(output.status, 1, `${name}: ${output.error?.message ?? output.signal ?? ""} ${output.stderr}`);
    const packet = decodePackedOutput(output.stdout, format);
    assert.equal(packet.cycles.length, 1); assert.equal(packet.candidates.length, 1); assert.equal(packet.cycles[0].rows.length, 3);
    assert.equal(sdk.previewBeadsDependencyRepair(source, packet.candidates[0]), source.replace('"dependencies":["b"]', '"dependencies":[]'));
  }
  assert.equal(await readFile(file, "utf8"), source);
  assert.equal((await client.listAllComplete()).items.length, 0);
  results.push({ launcher: name, rows: 3, cycleEdges: 3, candidates: 1, exitCode: 1, sdkResolved: true, nonGit: true });
  process.stderr.write(`Packed acceptance passed: ${name}\n`);
}
const results: { launcher: string; rows: number; cycleEdges: number; candidates: number; exitCode: number; sdkResolved: boolean; nonGit: boolean }[] = [];
try {
  const { packed, artifact, digest } = await pack(root);
  for (const file of ["dist/repair.js", "dist/repair.d.ts", "dist/json-source.js", "examples/dependency-error-repair-packets.md"]) assert(packed.files.some(entry => entry.path === file));
  const host = "@unbrained/pm-cli@2026.10.28";
  await writeFile(join(scratch, "source.jsonl"), ' {"id":"a","title":"A","foreign_revision":9007199254740993,"zero":-0,"overflow":1e400,"decimal":0.12345678901234567890123456789,"dup":1,"dup":2,"dependencies":["b"] }\r\n{"id":"b","title":"B","dependencies":["c"]}\r\n{"id":"c","title":"C","dependencies":["a"]}\r\n');
  await exercise(host, artifact, accept);
  assert.equal(await hashArtifact(artifact), digest);
  console.log(JSON.stringify({ host, artifactSha256: digest, artifactFiles: packed.files.length, exactArtifactUnchanged: true, results }, null, 2));
} finally { await rm(scratch, { recursive: true, force: true }); }
