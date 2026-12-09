/** Read-only public tracker measurement and transfer acceptance in an independent non-git receiver. */
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PmClient, WorkspaceTransactionInterruptedError } from '@unbrained/pm-cli/sdk';
import { planBeadsTransfer, snapshotBeadsTransferSettings, applyBeadsTransfer, summarizeBeadsTransfer, BeadsTransferRefusal } from '../index.ts';
import { extractTracker, fingerprint, permissions, readGit, readPublicRows, removePublicCopy } from "./support/public-tracker.ts";

const root = resolve(import.meta.dirname, '..');
const sourceDirectory = process.argv[2] ? resolve(process.argv[2]) : root;
const sourceRepository = process.argv[3] ?? 'unbraind/pm-beads';
const sourceHead = readGit(sourceDirectory, 'origin/main');
const sourceTrackerTree = readGit(sourceDirectory, 'origin/main:.agents/pm');
const dir = await mkdtemp(join(tmpdir(), 'beads-transfer-public-'));
const originalPath = process.env.PATH, originalCeiling = process.env.GIT_CEILING_DIRECTORIES;
const started = performance.now();
try {
  extractTracker(sourceDirectory, 'origin/main', dir);
  const sourceRoot = join(dir, '.agents', 'pm'); await permissions(sourceRoot, true);
  const before = await fingerprint(sourceRoot);
  process.env.PATH = ''; process.env.GIT_CEILING_DIRECTORIES = tmpdir();
  const source = new PmClient({ pmRoot: sourceRoot, noExtensions: true });
  const { items, rows } = await readPublicRows(source, true);
  const text = rows.map(row => JSON.stringify(row)).join('\n');
  const pmRoot = join(dir, 'receiver'); const receiver = new PmClient({ pmRoot, author: 'public-transfer-validation', noExtensions: true }); await receiver.init('sample');
  const settings = await snapshotBeadsTransferSettings(pmRoot);
  const plan = planBeadsTransfer(text, rows.map(row => row.id!), 'public-fleet', settings, { chunkSize: 15 });
  let interrupted = false;
  await assert.rejects(applyBeadsTransfer(pmRoot, plan, 'public-transfer-validation', { maxChunks: 10_000, onTransition(c) {
    if (!interrupted && c.transition === 'step_applied') { interrupted = true; throw new WorkspaceTransactionInterruptedError('deterministic public-data interruption'); }
  } }), WorkspaceTransactionInterruptedError);
  const result = await applyBeadsTransfer(pmRoot, plan, 'public-transfer-validation', { maxChunks: 10_000 });
  const replay = await applyBeadsTransfer(pmRoot, plan, 'public-transfer-validation', { maxChunks: 10_000 });
  const received = (await receiver.listAllComplete()).items; const receivedIds = new Set(received.map(row => row.id));
  const dependencies = received.flatMap(row => row.dependencies ?? []);
  const parents = received.filter(row => row.parent);
  assert.equal(received.length, rows.length); assert.equal(result.transferred, rows.length); assert.equal(result.skipped, 0);
  assert.equal(replay.replayedChunks, result.totalChunks);
  assert(dependencies.every(edge => receivedIds.has(edge.id))); assert(parents.every(row => receivedIds.has(row.parent!)));
  const refusals: string[] = [];
  for (const options of [{ maxRows: 1 }, { maxBytes: 1 }]) {
    assert.throws(() => planBeadsTransfer(text, rows.map(row => row.id!), 'public-fleet', settings, options), (error: unknown) => {
      assert(error instanceof BeadsTransferRefusal); refusals.push(error.omission!.dimension); return true;
    });
  }
  assert.equal(await fingerprint(sourceRoot), before);
  process.env.PATH = originalPath;
  assert.equal(readGit(sourceDirectory, 'origin/main:.agents/pm'), sourceTrackerTree);
  console.log(JSON.stringify({ source: sourceRepository, sourceHead, sourceTrackerTree, nonGit: true, gitAbsentFromPath: true, copiedTrackerReadOnly: true,
    sourceUnchanged: true, copiedTrackerUnchanged: true, publicItemsRead: items.length, inputJsonlBytes: Buffer.byteLength(text), plannedRows: plan.records.length,
    plannedChunks: result.totalChunks, transferred: result.transferred, skipped: result.skipped, duplicateRows: received.length - rows.length,
    resolvedDependencyEdges: dependencies.length, resolvedParentLinks: parents.length, danglingEdges: 0, replayedChunks: replay.replayedChunks,
    closureRefusals: refusals, planBytes: Buffer.byteLength(JSON.stringify(plan)), compactPlanJsonBytes: Buffer.byteLength(JSON.stringify(summarizeBeadsTransfer(plan))),
    compactResumeJsonBytes: Buffer.byteLength(JSON.stringify(result)), elapsedSeconds: Number(((performance.now() - started) / 1000).toFixed(2)) }, null, 2));
} finally {
  await removePublicCopy(dir, originalPath, originalCeiling);
}
