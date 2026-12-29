/** Records that leave a tracker and come back, checked against the state that the SDK reads. */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PmClient, type PmClientFullMutationOptions } from '@unbrained/pm-cli/sdk';
import { ensureBeadIdentityField } from '../identity.ts';
import { generateBeadsOutgoingDelta, replayBeadsOutgoingDelta } from '../outgoing.ts';
import { canonicalBeadsRecord } from '../reconcile.ts';
import { runExport, runImport } from './helpers.ts';
import { dialectExportFixture, outgoingModel, snapshot } from './support/outgoing-model.ts';
import { seededRandom as random } from './support/seeded.ts';

test('the first 256 of 512 random mutation/export/delta/reconciliation sequences, seed 0x251025', t=>outgoingModel(t,0x251025,256));

test('outbound snapshots retain SDK-configured custom statuses under 32 random role registries',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'beads-outgoing-status-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const client=new PmClient({pmRoot:join(dir,'tracker'),author:'model',noExtensions:true});await client.init('statuses');
  const next=random(0x510025),roles=[['active'],['active','blocked'],['terminal','terminal_done'],['terminal','terminal_canceled']];
  let current=snapshot([],null);
  for(let sequence=0;sequence<32;sequence++){
    const status=`custom_${next().toString(36)}`;
    await client.schemaAddStatus(status,{role:roles[next()%roles.length]});
    const created=await client.create({title:`Status ${sequence}`,type:'Task',status,closeReason:'Synthetic lifecycle fixture'});
    const item=(await client.get(created.item.id)).item;
    const row=canonicalBeadsRecord({id:`r${sequence}`,title:item.title});
    // Status strings are opaque transport data. SDK registry roles remain the authority for lifecycle decisions.
    assert.equal(typeof item.status,'string');
    row.fields.status=item.status!;
    const target=snapshot([row],current.revision),delta=generateBeadsOutgoingDelta(current,target);
    assert.equal(replayBeadsOutgoingDelta(current,delta).acknowledgement.records[0].fields.status,item.status);
    current=target;
  }
});

test('export/upsert retains comma-bearing native tag boundaries through the SDK',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'beads-outgoing-tags-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const pmRoot=join(dir,'tracker'),client=new PmClient({pmRoot,author:'model',noExtensions:true});await client.init('tags');await ensureBeadIdentityField(client);
  const options:PmClientFullMutationOptions={title:'Tags',type:'Task',beadId:'tags',tags:JSON.stringify(['a,b','a','b','tag-1'])};
  const id=(await client.create(options)).item.id;
  const expected=(await client.get(id)).item.tags;
  const { ext, file } = await dialectExportFixture(t, dir);
  await runExport(ext,{pmRoot,options:{output:file}});
  await runImport(ext,{pmRoot,args:[file],options:{upsert:true,'no-preserve-timestamps':true}});
  assert.deepEqual((await client.get(id)).item.tags,expected);
});
