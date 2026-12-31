import { testTime } from "./support/time.ts";
/** Real compiled command and process-death acceptance without git. */
import assert from 'node:assert/strict';
import { installFixtureExtension, scratchTracker } from "./support/tracker.ts";
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getHistoryPath, PmClient, readHistorySnapshot, schemaAddType } from '@unbrained/pm-cli/sdk';
import { planBeadsTransfer, snapshotBeadsTransferSettings, applyBeadsTransfer } from '../transfer.ts';
const root = resolve(import.meta.dirname, '..');

test('compiled CLI plans TOON/JSON, drains and replays chunks, and emits nonzero typed refusal receipts without git', async t => {
  const { dir, pmRoot, client } = await scratchTracker(t, 'beads-transfer-cli-', { author: 'cli-test', subdir: 'tracker' });
  await installFixtureExtension(pmRoot, root, join(root, 'node_modules'));
  const { item: legacy } = await client.create({ title: 'Legacy item', description: '[bead_id: old]' });
  const file = join(dir, 'incoming.jsonl'), output = join(dir, 'plan.json');
  await writeFile(file, '{"id":"a","title":"A","description":"Synthetic payload omitted from receipts","dependencies":["b"]}\n{"id":"b","title":"Late B"}');
  const cli = join(root, 'node_modules', '@unbrained', 'pm-cli', 'dist', 'cli.js');
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: '', GIT_CEILING_DIRECTORIES: tmpdir(), PM_AUTHOR: 'session-agent' };
  /** Use the real pinned host; no git executable exists on its PATH. */
  const invoke = (...args: string[]) => spawnSync(process.execPath, [cli, '--path', pmRoot, ...args], {
    cwd: dir, encoding: 'utf8', env,
  });
  const planned = invoke('--json', 'beads', 'transfer', file, '--source', 'team', '--select', 'a', '--plan-out', output, '--chunk-size', '1');
  assert.equal(planned.status, 0, planned.stdout + planned.stderr);
  assert.equal(JSON.parse(planned.stdout).rows, 2); assert.ok(!planned.stdout.includes('Synthetic payload'));
  const first = invoke('beads-transfer', '--apply-plan', output);
  assert.equal(first.status, 0, first.stdout + first.stderr); assert.match(first.stdout, /complete: false/);
  delete env.PM_AUTHOR;
  const second = invoke('--json', 'beads', 'transfer', '--apply-plan', output, '--migrate-identities');
  assert.equal(second.status, 0, second.stdout + second.stderr); assert.equal(JSON.parse(second.stdout).complete, true);
  assert.equal(JSON.parse(second.stdout).transferred, 2);
  const { items } = await client.listAllComplete();
  assert.equal(items.length, 3);
  for (const item of items.filter(item => item.id !== legacy.id)) {
    const history = await readHistorySnapshot(getHistoryPath(pmRoot, item.id), item.id);
    assert.equal(history.entries[0]?.author, item.title === 'Late B' ? 'session-agent' : 'cli-test');
  }
  assert.equal((await client.get(legacy.id)).item.bead_id, 'old');
  const migration = await readHistorySnapshot(getHistoryPath(pmRoot, legacy.id), legacy.id);
  assert.equal(migration.entries.at(-1)?.author, 'pm-beads');
  const refused = invoke('--json', 'beads', 'transfer', file, '--source', 'team', '--select', 'a', '--max-rows', '1');
  assert.equal(refused.status, 2, refused.stdout + refused.stderr);
  const receipt = JSON.parse(refused.stdout);
  assert.equal(receipt.code, 'closure_limit'); assert.equal(receipt.omission.included, 0); assert.equal(receipt.omission.required, 2);
  // A plan with a type that the tracker does not have would stop after its first rows and could not go on.
  const typed = join(dir, 'typed.jsonl');
  await writeFile(typed, '{"id":"c","title":"C"}\n{"id":"d","title":"D","issue_type":"experiment"}');
  const unknown = invoke('--json', 'beads', 'transfer', typed, '--source', 'team', '--select', 'c,d', '--plan-out', join(dir, 'typed.json'));
  assert.deepEqual([unknown.status, JSON.parse(unknown.stdout).code], [2, 'unknown_type']);
  await assert.rejects(readFile(join(dir, 'typed.json')), /ENOENT/);
  const before = await readFile(file, 'utf8');
  const overwrite = invoke('--json', 'beads', 'transfer', file, '--source', 'team', '--select', 'a', '--plan-out', file);
  assert.equal(overwrite.status, 2, overwrite.stdout + overwrite.stderr); assert.equal(await readFile(file, 'utf8'), before);
});

test('a genuinely SIGKILLed transfer resumes its SDK checkpoint without duplicate items or dangling edges', { timeout: testTime(90_000) }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'beads-transfer-kill-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const pmRoot = join(dir, 'tracker'), file = join(dir, 'plan.json');
  const client = new PmClient({ pmRoot, author: 'kill-test', noExtensions: true }); await client.init('sample');
  const plan = planBeadsTransfer('{"id":"a","title":"A","dependencies":["b"]}\n{"id":"b","title":"B"}', ['a'], 'kill-test', await snapshotBeadsTransferSettings(pmRoot), { chunkSize: 1 });
  await writeFile(file, JSON.stringify(plan));
  const killed = spawnSync(process.execPath, [join(root, 'test', 'fixtures', 'transfer-kill.ts'), pmRoot, file], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: '', GIT_CEILING_DIRECTORIES: tmpdir() },
  });
  assert.equal(killed.signal, 'SIGKILL', killed.stderr); assert.equal((await client.listAllComplete()).items.length, 1);
  // The public coordinator recovers its abandoned lease after its default 30-second TTL.
  const resumed = await applyBeadsTransfer(pmRoot, plan, 'resume-test', { maxChunks: 2, lockWaitMs: 60_000 });
  assert.equal(resumed.transferred, 2); assert.equal(resumed.complete, true);
  const items = (await client.listAllComplete()).items; assert.equal(items.length, 2);
  assert.equal(items.filter(i => i.dependencies?.length === 1).length, 1);
  assert.equal((await applyBeadsTransfer(pmRoot, plan, 'peer')).replayedChunks, 2);
});

test('a type that the receiver does not have refuses the whole transfer, and one that is registered does not', async t => {
  const { pmRoot, client } = await scratchTracker(t, 'beads-transfer-types-', { author: 'types-test', subdir: 'tracker' });
  const rows = ['task', 'bug', 'experiment', ...Array.from({ length: 6 }, (_, n) => `odd-${n}`)].map((issue_type, n) => ({ id: `r${n}`, title: `Row ${n}`, issue_type }));
  /** Plan some of the rows with the settings that the tracker has now. */
  const plan = async (count: number) => planBeadsTransfer(rows.slice(0, count).map(row => JSON.stringify(row)).join('\n'), rows.slice(0, count).map(({ id }) => id), 'types', await snapshotBeadsTransferSettings(pmRoot));
  await assert.rejects(applyBeadsTransfer(pmRoot, await plan(9), 'types-test'), /unknown_type: The receiving tracker has no type for: experiment, odd-0, odd-1, odd-2, odd-3 and 2 more\. Nothing was created\./);
  assert.equal((await client.listAllComplete()).items.length, 0);
  await schemaAddType('Experiment', {}, { pmRoot });
  const done = await applyBeadsTransfer(pmRoot, await plan(3), 'types-test');
  assert.deepEqual([done.complete, done.transferred], [true, 3]);
  assert.deepEqual((await client.listAllComplete()).items.map(({ type }) => type).sort(), ['Experiment', 'Issue', 'Task']);
});
