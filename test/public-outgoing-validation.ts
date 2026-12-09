/** Measure outbound operations against an immutable public tracker copy, never the working tracker. */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PmClient } from '@unbrained/pm-cli/sdk';
import { readLiveBeadsSnapshot, beadsAcknowledgementDigest, acknowledgeBeadsSnapshot, readBeadsAcknowledgement, type BeadsAcknowledgement, type SnapshotRecord } from '../reconcile.ts';
import { generateBeadsOutgoingDelta, replayBeadsOutgoingDelta, BeadsOutgoingRefusal } from '../outgoing.ts';
import { extractTracker, fingerprint, permissions, publicSource, readGit } from "./support/public-tracker.ts";

const { root, repository, sourceHead, trackerTree } = publicSource();
const scratch=await mkdtemp(join(tmpdir(),'beads-outgoing-public-')),pmRoot=join(scratch,'.agents','pm');
/** Exact portable acknowledgement of an observed canonical snapshot. */
function ack(records:SnapshotRecord[],previous:string|null,bindings:Record<string,string>):BeadsAcknowledgement {const state={bindings,source:'public-fleet',previous,records};return {schema:1,...state,revision:beadsAcknowledgementDigest(state)};}
try {
  extractTracker(root, sourceHead, scratch);
  const client=new PmClient({pmRoot,noExtensions:true,author:'public-validation'});
  await client.listAllComplete();const live=await readLiveBeadsSnapshot(pmRoot); // Warm SDK-derived caches before freezing the copy.
  await acknowledgeBeadsSnapshot(pmRoot,'public-fleet',live,'public-validation');
  await permissions(pmRoot,true);const before=await fingerprint(pmRoot);
  const previousPath=process.env.PATH;process.env.PATH='';process.env.GIT_CEILING_DIRECTORIES=tmpdir();
  const started=performance.now();
  const baseline=(await readBeadsAcknowledgement(pmRoot,'public-fleet'))!;
  assert.deepEqual(baseline.records,await readLiveBeadsSnapshot(pmRoot));
  const changed=structuredClone(baseline.records);changed[0].fields.title+=' (synthetic change)';changed.at(-1)!.fields.description+='\r\nSynthetic validation change.\r\n';
  const target=ack(changed,baseline.revision,baseline.bindings!),delta=generateBeadsOutgoingDelta(baseline,target);
  assert.equal(delta.mode,'delta');if(delta.mode!=='delta')throw Error('mode');assert.equal(delta.operations.length,2);
  assert.deepEqual(replayBeadsOutgoingDelta(baseline,delta).acknowledgement,target);
  assert.equal(replayBeadsOutgoingDelta(target,delta).unchanged,true);
  assert.throws(()=>replayBeadsOutgoingDelta(ack([],null,{}),delta),error=>error instanceof BeadsOutgoingRefusal&&error.code==='base_mismatch');
  const full=generateBeadsOutgoingDelta(null,target);assert.deepEqual(replayBeadsOutgoingDelta(null,full).acknowledgement,target);
  assert.equal(await fingerprint(pmRoot),before);
  const elapsedMs=Number((performance.now()-started).toFixed(2));process.env.PATH=previousPath;
  assert.equal(readGit(root, `${sourceHead}:.agents/pm`),trackerTree);
  console.log(JSON.stringify({repository,sourceHead,trackerTree,records:baseline.records.length,changedFields:2,operations:delta.operations.length,liveMetadataPreserved:baseline.records.every(row=>row.pmId&&row.version&&row.updatedAt),
    deltaJsonBytes:Buffer.byteLength(JSON.stringify(delta)),fullSnapshotJsonBytes:Buffer.byteLength(JSON.stringify(full)),replayUnchanged:true,
    incorrectBaseRefused:true,fullFallbackVerified:true,readOnly:true,nonGit:true,gitAbsentFromPath:true,trackerFingerprint:before,trackerUnchanged:true,sourceUnchanged:true,elapsedMs},null,2));
}finally{await permissions(scratch,false);await rm(scratch,{recursive:true,force:true});}
