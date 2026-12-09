/** Real compiled CLI acceptance exercises host TOON/JSON rendering with no git executable. */
import assert from 'node:assert/strict';
import { installFixtureExtension, scratchTracker } from "./support/tracker.ts";
import test from 'node:test';
import { writeFile } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import type { PmClientFullMutationOptions } from '@unbrained/pm-cli/sdk';
import { readLiveBeadsSnapshot,acknowledgeBeadsSnapshot,readBeadsAcknowledgement,planBeadsReconciliation,applyBeadsReconciliation,beadsAcknowledgementDigest } from '../reconcile.ts';
import { ensureBeadIdentityField } from '../identity.ts';
import { generateBeadsOutgoingDelta } from '../outgoing.ts';

test('compiled outgoing command renders exact JSON and compact TOON and refuses a wrong base without git',async t=>{
  const root = resolve(import.meta.dirname, '..');
  const { dir, pmRoot, client } = await scratchTracker(t, 'beads-outgoing-cli-', { author: 'cli-test', subdir: 'tracker', name: 'outgoing' });
  await ensureBeadIdentityField(client);
  for(const id of ['é','e\u0301','A']){const options:PmClientFullMutationOptions={title:id,type:'Task',beadId:id};await client.create(options);}
  await installFixtureExtension(pmRoot, root, join(root, 'node_modules'));
  const live=await readLiveBeadsSnapshot(pmRoot);
  const base=await acknowledgeBeadsSnapshot(pmRoot,'team',live,'cli-test');
  await client.update(live[0].pmId,{title:'New',description:'large payload '.repeat(2000)});
  await applyBeadsReconciliation(pmRoot,await planBeadsReconciliation(pmRoot,'team',await readLiveBeadsSnapshot(pmRoot)),'cli-test');
  const target=(await readBeadsAcknowledgement(pmRoot,'team'))!;
  const b=join(dir,'base.json'),n=join(dir,'target.json'),d=join(dir,'delta.json');
  const delta=generateBeadsOutgoingDelta(base,target);
  await writeFile(b,JSON.stringify(base));await writeFile(n,JSON.stringify(target));await writeFile(d,JSON.stringify(delta));
  /** Invoke the real pinned host in a non-git workspace with no executable search path. */
  const run=(...args:string[])=>spawnSync(process.execPath,[join(root,'node_modules','@unbrained','pm-cli','dist','cli.js'),'--path',pmRoot,...args],{cwd:dir,encoding:'utf8',env:{...process.env,PATH:'',GIT_CEILING_DIRECTORIES:tmpdir()}});
  const json=run('--json','beads','outgoing','--base',b,'--target',n);assert.equal(json.status,0,json.stderr);assert.deepEqual(JSON.parse(json.stdout),delta);
  const toon=run('beads-outgoing','--base',b,'--target',n);assert.equal(toon.status,0,toon.stderr);assert.match(toon.stdout,/mode: "delta"/);assert.match(toon.stdout,/operations\[2\]/);
  const replay=run('--json','beads','outgoing','--base',b,'--replay',d);assert.equal(replay.status,0,replay.stderr);assert.deepEqual(JSON.parse(replay.stdout),{acknowledgement:target,unchanged:false});
  const again=run('--json','beads','outgoing','--base',n,'--replay',d);assert.equal(again.status,0,again.stderr);assert.equal(JSON.parse(again.stdout).unchanged,true);
  const wrong={...base,previous:base.revision};wrong.revision=beadsAcknowledgementDigest(wrong);await writeFile(b,JSON.stringify(wrong));
  const refused=run('--json','beads','outgoing','--base',b,'--replay',d);assert.equal(refused.status,2);assert.match(refused.stdout+refused.stderr,/base_mismatch/);
});
