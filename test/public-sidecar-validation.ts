/** Read-only public-tracker measurement; synthetic extension values are clearly distinguished. */
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PmClient } from '@unbrained/pm-cli/sdk';
import { captureBeadsExtensions, restoreBeadsExtensions, BeadsSidecarRefusal } from '../index.ts';

import { extractTracker, fingerprint, permissions, readGit, readPublicRows, removePublicCopy } from "./support/public-tracker.ts";

const root = resolve(import.meta.dirname, '..');
const sourceHead = readGit(root, 'origin/main');
const sourceTrackerTree = readGit(root, 'origin/main:.agents/pm');
const dir = await mkdtemp(join(tmpdir(), 'beads-sidecar-public-'));
const originalPath = process.env.PATH;
const originalCeiling = process.env.GIT_CEILING_DIRECTORIES;
const started = performance.now();
try {
  extractTracker(root, 'origin/main', dir);
  const pmRoot = join(dir, '.agents', 'pm');
  await permissions(pmRoot, true);
  const copiedBefore = await fingerprint(pmRoot);
  process.env.PATH = ''; process.env.GIT_CEILING_DIRECTORIES = tmpdir();
  const client = new PmClient({ pmRoot, noExtensions: true });
  const { items, rows: native } = await readPublicRows(client, true);
  const enriched = native.map((row, i) => ({ ...row, fleet_extension: { nested: { sequence: i, values: [true, null, 'synthetic-extension'] } }, unselected_extension: { retained: false } }));
  const incoming = enriched.map(row => JSON.stringify(row)).join('\n');
  const sidecar = captureBeadsExtensions(incoming, ['fleet_extension']);
  const exported = native.map(row => JSON.stringify(row)).join('\n');
  const result = restoreBeadsExtensions(exported, sidecar);
  const restored = result.text.trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>);
  let nestedRestored = 0;
  for (let i = 0; i < restored.length; i++) {
    assert.deepEqual(restored[i].fleet_extension, enriched[i].fleet_extension);
    assert.equal(restored[i].unselected_extension, undefined);
    nestedRestored++;
  }
  const refusals: string[] = [];
  for (const attempt of [
    () => captureBeadsExtensions(incoming, ['dependencies']),
    () => captureBeadsExtensions(JSON.stringify({ id: 'synthetic-private', title: 'Synthetic', fleet_extension: { apiToken: 'synthetic' } }), ['fleet_extension']),
    () => captureBeadsExtensions(JSON.stringify({ id: 'synthetic-large', title: 'Synthetic', fleet_extension: 'x'.repeat(17000) }), ['fleet_extension']),
    () => restoreBeadsExtensions(native.map((row, i) => JSON.stringify(i === 0 ? { ...row, fleet_extension: { conflicting: true } } : row)).join('\n'), sidecar),
  ]) {
    assert.throws(attempt, (error: unknown) => { assert(error instanceof BeadsSidecarRefusal); refusals.push(error.code); return true; });
  }
  assert.equal(await fingerprint(pmRoot), copiedBefore);
  process.env.PATH = originalPath;
  assert.equal(readGit(root, 'origin/main:.agents/pm'), sourceTrackerTree);
  const receipt = { schema: sidecar.schema, version: sidecar.version, action: 'restore', bytes: Buffer.byteLength(result.text), loss: result.loss,
    remedy: 'Unselected extension fields were omitted; review opt-in fields and recapture if needed.' };
  console.log(JSON.stringify({ source: 'unbraind/pm-beads', sourceHead, sourceTrackerTree, nonGit: true, gitAbsentFromPath: true, sourceUnchanged: true, copiedTrackerUnchanged: true,
    publicItemsRead: items.length, nativeExportRecords: native.length, syntheticNestedExtensionsRestored: nestedRestored, preservedFields: result.loss.preservedFields, droppedFields: result.loss.droppedFields,
    nativeJsonlBytes: Buffer.byteLength(exported), sidecarBytes: Buffer.byteLength(JSON.stringify(sidecar)), restoredJsonlBytes: Buffer.byteLength(result.text), compactJsonBytes: Buffer.byteLength(JSON.stringify(receipt)),
    refusals, elapsedSeconds: Number(((performance.now() - started) / 1000).toFixed(2)) }, null, 2));
} finally {
  await removePublicCopy(dir, originalPath, originalCeiling);
}
