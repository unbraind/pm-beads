/** Measure repair packets on a frozen public tracker copy with no git or source writes. */
import assert from "node:assert/strict";
import { explainBeadsDependencies, previewBeadsDependencyRepair } from "../repair.ts";
import { withFrozenPublicRows } from "./support/public-tracker.ts";

const result = await withFrozenPublicRows("beads-repair-public-", ({ repository, sourceHead, trackerTree, rows, text, before }) => {
  const started = performance.now(), baseline = explainBeadsDependencies(text);
  const baselineMs = Number((performance.now() - started).toFixed(2));
  assert.equal(baseline.valid, true);
  // Inject a synthetic cycle only into in-memory exported JSONL; keep real tracker data read-only.
  const changed = structuredClone(rows); assert(changed.length >= 3);
  for (let index = 0; index < 3; index++) changed[index].dependencies = [...(changed[index].dependencies ?? []), changed[(index + 1) % 3].id!];
  const broken = changed.map(row => JSON.stringify(row)).join("\r\n"), brokenStarted = performance.now();
  const packet = explainBeadsDependencies(broken), elapsedMs = Number((performance.now() - brokenStarted).toFixed(2));
  assert.equal(packet.candidates.length, 1); const fixed = previewBeadsDependencyRepair(broken, packet.candidates[0]);
  assert.equal(explainBeadsDependencies(fixed).valid, true);
  return { repository, sourceHead, trackerTree, records: rows.length, sourceJsonlBytes: Buffer.byteLength(text),
    nativeEdges: baseline.counts.edges, nativeGaps: baseline.counts.gaps, nativeCycles: baseline.counts.cycles, baselineMs,
    syntheticCycleRows: packet.cycles.flatMap(cycle => cycle.rows).length, cycleEdges: packet.cycles.flatMap(cycle => cycle.edges).length,
    candidateEdits: packet.candidates[0].remove.length, analyses: packet.counts.analyses, packetJsonBytes: Buffer.byteLength(JSON.stringify(packet)), elapsedMs,
    candidateRevalidated: true, readOnly: true, nonGit: true, gitAbsentFromPath: true, trackerUnchanged: true, trackerFingerprint: before };
});
console.log(JSON.stringify(result, null, 2));
