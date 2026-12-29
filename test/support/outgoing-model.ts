import { testDepth } from "./depth.ts";
/** Seeded state-machine differential: native SDK state is the oracle, never hand-written normalization. */
import { seededRandom as random } from "./seeded.ts";
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PmClient, preserveMutationStdinTokenFields, type PmClientFullMutationOptions } from '@unbrained/pm-cli/sdk';
import { ensureBeadIdentityField } from '../../identity.ts';
import { beadsAcknowledgementDigest, readLiveBeadsSnapshot, acknowledgeBeadsSnapshot, planBeadsReconciliation, applyBeadsReconciliation, readBeadsAcknowledgement, type BeadsAcknowledgement, type SnapshotRecord } from '../../reconcile.ts';
import { generateBeadsOutgoingDelta, replayBeadsOutgoingDelta, BeadsOutgoingRefusal } from '../../outgoing.ts';
import { harnessWithPinnedCli, runImport, runExport } from '../helpers.ts';
import { assertBeadsDialectImportable, type BeadsProducerContract } from '../../forecast.ts';
import { pmItemToBead, type PmItem } from '../../index.ts';

/** Exact real-format portable acknowledgement from an SDK-owned observation. */
export function snapshot(records: SnapshotRecord[], previous: string | null): BeadsAcknowledgement {
  const state = { source:'model', previous, records:records.map(({id,fields})=>({id,fields})) };
  return {schema:1,...state,revision:beadsAcknowledgementDigest(state)};
}
/** Read every transport-owned native field through the SDK, retaining relation identity. One list is as exact as a read of each item and three times as fast. */
async function native(client:PmClient, ids:Map<string,string>) {
  const external = new Map([...ids].map(([external,id])=>[id,external]));
  const rows=[],listed=new Map((await client.listAllComplete({includeBody:true})).items.map(item=>[item.id,item]));
  for(const [id,pmId] of ids) {
    const item=listed.get(pmId)!;
    rows.push({id,title:item.title,description:item.description,status:item.status,type:item.type,priority:item.priority,
      tags:item.tags,assignee:item.assignee,parent:item.parent ? external.get(item.parent) : undefined,deadline:item.deadline,
      sprint:item.sprint,release:item.release,dependencies:item.dependencies?.map(edge=>({id:external.get(edge.id),kind:edge.kind})).sort((a,b)=>String(a.id).localeCompare(String(b.id)))});
  }
  return rows;
}

/** Open the canonical dialect and prepare its export destination behind the pinned host. */
export async function dialectExportFixture(t: test.TestContext, dir: string) {
  const ext = await harnessWithPinnedCli(t);
  const file = join(dir, 'export.jsonl');
  const dialect = JSON.parse(await readFile(new URL('../fixtures/dialects/canonical.json', import.meta.url), 'utf8')) as BeadsProducerContract;
  const dialectFields = new Set(dialect.fields.map(field => field.name));
  return { ext, file, dialect, dialectFields };
}

/**
 * Random mutation/export/delta/reconciliation sequences with older replay, checked against the state that the SDK reads.
 *
 * @param t - The test, which removes the folder at its end.
 * @param seed - The start of the random choices. Two test files share the sequences, so that they run at the same time.
 * @param sequences - How many sequences run at full depth.
 */
export async function outgoingModel(t: test.TestContext, seed: number, sequences: number): Promise<void> {
  const dir=await mkdtemp(join(tmpdir(),'beads-outgoing-model-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const sourceRoot=join(dir,'oracle'),targetRoot=join(dir,'receiver');
  const oracle=new PmClient({pmRoot:sourceRoot,author:'model',noExtensions:true}),receiver=new PmClient({pmRoot:targetRoot,author:'model',noExtensions:true});
  const sourceIds=new Map<string,string>(),targetIds=new Map<string,string>();
  for(const [client,ids] of [[oracle,sourceIds],[receiver,targetIds]] as const){
    await client.init('model');await ensureBeadIdentityField(client);
    for(const id of ['a','b','c']) {const options:PmClientFullMutationOptions={title:id,type:'Task',beadId:id,description:'initial'};ids.set(id,(await client.create(options)).item.id);}
  }
  const initial=(await readLiveBeadsSnapshot(targetRoot)).map(({id,fields})=>({id,fields}));
  await acknowledgeBeadsSnapshot(targetRoot,'model',initial,'model');
  let sender=snapshot(initial,null),recipient=structuredClone(sender);
  const saved:BeadsAcknowledgement[]=[sender];const next=random(seed);
  const fields=['title','description','status','type','priority','tags','assignee','parent','deadline','sprint','release','dependencies'] as const;
  const { ext, file, dialect, dialectFields } = await dialectExportFixture(t, dir);
  for(let sequence=0;sequence<testDepth(sequences);sequence++) {
    // Each sequence contains a native mutation, a portable exchange, a retry and an older-input attempt.
    const field=fields[sequence%fields.length],id=['a','b','c'][next()%3],pmId=sourceIds.get(id)!;
    const options:PmClientFullMutationOptions={message:`sequence-${sequence}`};
    const choice=next()%4;
    if(field==='title') options.title=`  title ${next()%1000}  `;
    else if(field==='description') options.description=['  leading and trailing  ','line one\r\nline two\r\n','\r\n','',`text ${next()}`][next()%5];
    else if(field==='status') {options.status=['open','in_progress','blocked','canceled'][choice];}
    else if(field==='type') options.type=['Task','Issue','Feature','Chore'][choice];
    else if(field==='priority') options.priority=next()%5;
    else if(field==='tags') options.tags=JSON.stringify(choice?[`tag-${choice}`,'a,b']:[]);
    else if(field==='dependencies') {const item=(await oracle.get(pmId)).item;options.depRemove=(item.dependencies??[]).map(edge=>`id=${JSON.stringify(edge.id)},kind=blocked_by`);if(choice&&id!=='a')options.dep=[`id=${JSON.stringify(sourceIds.get('a'))},kind=blocked_by,author=model`];}
    else if(field==='parent') {if(choice&&id!=='a')options.parent=sourceIds.get('a');else options.unset=['parent'];}
    else if(field==='deadline') {if(choice)options.deadline=`2026-11-${String(choice+1).padStart(2,'0')}`;else options.unset=['deadline'];}
    else {if(choice)options[field]=`${field}-${choice}`;else options.unset=[field];}
    await oracle.update(pmId,preserveMutationStdinTokenFields(options,['description']));
    const observed=await readLiveBeadsSnapshot(sourceRoot);
    // Forecast and guard use production normalization on every random state, with no writes or alternate model normalizer.
    const nativeRows=(await oracle.listAllComplete()).items;
    const externalIds=new Map(nativeRows.map(item=>[item.id,String(item.bead_id)]));
    const dialectText=nativeRows.map(item=>Object.fromEntries(Object.entries(pmItemToBead(item as PmItem,externalIds,true)).filter(([name])=>dialectFields.has(name)))).map(row=>JSON.stringify(row)).join(sequence%2?'\r\n':'\n');
    const forecast=assertBeadsDialectImportable(dialectText,dialect);
    assert.equal(forecast.counts.exact,dialect.fields.length);assert.equal(forecast.importable,true);

    const target=snapshot(observed,sender.revision),before=structuredClone(recipient);
    const delta=generateBeadsOutgoingDelta(sequence%17===0?null:sender,target);
    recipient=replayBeadsOutgoingDelta(recipient,JSON.parse(JSON.stringify(delta))).acknowledgement;
    assert.deepEqual(recipient,target,`sequence ${sequence}`);
    assert.equal(replayBeadsOutgoingDelta(recipient,delta).unchanged,true);
    const plan=await planBeadsReconciliation(targetRoot,'model',recipient.records);
    await applyBeadsReconciliation(targetRoot,plan,'model');
    assert.deepEqual(await native(receiver,targetIds),await native(oracle,sourceIds),`native ${field}, sequence ${sequence}`);
    const unchanged=await planBeadsReconciliation(targetRoot,'model',recipient.records);
    assert.equal(unchanged.changes.length,0);
    if(sequence%8===0){
      // Export -> ordinary upsert is a distinct public import/export path, verified by native SDK reads.
      const expected=await native(receiver,targetIds);
      await runExport(ext,{pmRoot:targetRoot,options:{output:file}});
      const raw=await readFile(file,'utf8');
      // Earlier duplicate edits must not survive the final explicit replacement,
      // including a cleared parent. Both reference and observed state use SDK reads.
      const rows=raw.split('\n').filter(Boolean).map(line=>JSON.parse(line) as Record<string,unknown>);
      await writeFile(file,[{id:'b',title:'Earlier replay',parent:'a',labels:['older']},...rows.map(row=>({...row,parent:row.parent??''}))].map(row=>JSON.stringify(row)).join(sequence%16===0?'\r\n':'\n')+'\n');
      // Dirty the receiver AFTER export: an explicit empty collection must restore the SDK-observed model, not leave stale tags.
      for(const pmId of targetIds.values()) await receiver.update(pmId,{tags:'["stale-after-export"]'});
      await runImport(ext,{pmRoot:targetRoot,args:[file],options:{upsert:true,'no-preserve-timestamps':true}});
      assert.deepEqual(await native(receiver,targetIds),expected,`upsert sequence ${sequence}`);
    }
    const old=saved[next()%saved.length],oldDelta=generateBeadsOutgoingDelta(before,old);
    if(old.revision!==recipient.revision&&before.revision!==recipient.revision)assert.throws(()=>replayBeadsOutgoingDelta(recipient,oldDelta),error=>error instanceof BeadsOutgoingRefusal&&error.code==='base_mismatch');
    assert.deepEqual(await native(receiver,targetIds),await native(oracle,sourceIds));
    assert(await readBeadsAcknowledgement(targetRoot,'model'));
    sender=target;saved.push(target);
  }
}
