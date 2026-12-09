/** Exercise one immutable npm artifact through five real npm/Bun host installation paths. */
import { invalidParentRows } from "./support/parent-cases.ts";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type PmClientFullMutationOptions } from "@unbrained/pm-cli/sdk";
import type * as ForecastSdk from "../index.ts";
import { decodePackedOutput, hashArtifact, packedTools, type PackedLauncher } from "./support/packed-acceptance.ts";
const root = resolve(import.meta.dirname, ".."), scratch = await mkdtemp(join(tmpdir(), "beads-forecast-pack-"));
const { pack, openTracker, exercise, run } = packedTools(scratch);

/** Link the actual installed package into a real non-git tracker and run the selected launcher. */
async function accept(launcher: PackedLauncher): Promise<void> {
  const { name, pmRoot, client, file, source, sdk, launch } = await openTracker<typeof ForecastSdk>(launcher);
  const contract=JSON.parse(source),expected=sdk.forecastBeadsDialect(contract);
  for (const format of ["json", "toon"]) {
    const output = launch(["beads", "forecast", file], format);
    assert.equal(output.status, 0, `${name}: ${output.stderr}`);
    const packet = decodePackedOutput(output.stdout, format);
    assert.deepEqual(packet,expected);assert.equal(packet.counts.exact,2);assert.equal(packet.counts.sidecarDependent,1);assert.equal(packet.counts.unsupported,1);
  }
  assert.equal(await readFile(file, "utf8"), source);
  assert.equal((await client.listAllComplete()).items.length, 0);
  // Exercise the actual packed producers and consumers, including refusals rendered in both formats.
  const sourceFile=join(scratch,name,"records.jsonl"),contractFile=join(scratch,name,"contract.json"),exportFile=join(scratch,name,"export.jsonl");
  const hierarchy={schema:1,producer:"packed/parents",fields:[{name:"id",kind:"text"},{name:"title",kind:"text"},{name:"parent",kind:"text"}]};
  await writeFile(contractFile,JSON.stringify(hierarchy));
  for(const rows of invalidParentRows){
    await writeFile(sourceFile,rows.map(row=>JSON.stringify(row)).join("\r\n"));
    for(const command of [["beads","import"],["beads-import"]])for(const format of ["json","toon"]){
      const refused=launch([...command,sourceFile,"--dialect",contractFile],format);assert.equal(refused.status,2,`${name}: ${refused.stderr}`);
      assert.equal((await client.listAllComplete()).items.length,0);
    }
  }
  const extended={schema:1,producer:"packed/extensions",fields:[{name:"id",kind:"text"},{name:"title",kind:"text"},{name:"vendor",kind:"json"}]};
  const bare='{"id":"a","title":"A"}',enriched='{"id":"a","title":"A","vendor":{"nested":[1,null,true]}}';
  const stale=sdk.captureBeadsExtensions(bare,["vendor"]);
  assert.throws(()=>sdk.assertBeadsDialectImportable(enriched,extended,stale),error=>error instanceof sdk.BeadsDialectRefusal&&error.code==="invalid_snapshot");
  const sidecar=sdk.captureBeadsExtensions(enriched,["vendor"]);sdk.assertBeadsDialectImportable(enriched,extended,sidecar);
  await writeFile(sourceFile,enriched);let outcome=launch(["beads","import",sourceFile,"--no-preserve-timestamps"]);assert.equal(outcome.status,0,outcome.stderr);
  const id=(await client.listAllComplete()).items[0].id;
  for(const command of [["beads","import"],["beads-import"]])for(const alias of ["labels","tags"]){
    await client.update(id,{tags:'["old"]'});await writeFile(sourceFile,JSON.stringify({id:"a",title:"A",[alias]:[]}));
    outcome=launch([...command,sourceFile,"--upsert","--no-preserve-timestamps"]);assert.equal(outcome.status,0,outcome.stderr);assert.deepEqual((await client.get(id)).item.tags,[]);
  }
  outcome=launch(["beads","export","--output",exportFile]);assert.equal(outcome.status,0,outcome.stderr);
  const exported=await readFile(exportFile,"utf8");assert.deepEqual(JSON.parse(exported).labels,[]);
  assert.deepEqual(JSON.parse(sdk.restoreBeadsExtensions(exported,sidecar).text).vendor,JSON.parse(enriched).vendor);
  await client.update(id,{tags:'["replayed"]'});await writeFile(sourceFile,exported);outcome=launch(["beads","import",sourceFile,"--upsert","--no-preserve-timestamps"]);assert.equal(outcome.status,0,outcome.stderr);assert.deepEqual((await client.get(id)).item.tags,[]);
  await writeFile(sourceFile,[{id:"b",title:"B",parent:""},{id:"c",title:"C",parent:""},{id:"a",title:"A",parent:"b"}].map(row=>JSON.stringify(row)).join("\n"));
  outcome=launch(["beads","import",sourceFile,"--upsert","--no-preserve-timestamps"]);assert.equal(outcome.status,0,outcome.stderr);
  await writeFile(sourceFile,[{id:"b",title:"B",parent:"a"},{id:"a",title:"A",parent:"c"},{id:"c",title:"C",parent:""}].map(row=>JSON.stringify(row)).join("\r\n"));
  outcome=launch(["beads-import",sourceFile,"--upsert","--dialect",contractFile,"--no-preserve-timestamps"]);assert.equal(outcome.status,0,outcome.stderr);
  const rewired=(await client.listAllComplete()).items,b=rewired.find(row=>row.bead_id==="b")!,c=rewired.find(row=>row.bead_id==="c")!;
  assert.equal((await client.get(id)).item.parent,c.id);assert.equal(b.parent,id);assert.equal(c.parent,undefined);
  for(const command of [["beads","import"],["beads-import"]])for(const format of ["json","toon"]){
    await writeFile(sourceFile,[{id:"a",title:"A",parent:"b"},{id:"a",title:"A",parent:""}].map(row=>JSON.stringify(row)).join("\r\n"));
    outcome=launch([...command,sourceFile,"--upsert","--no-preserve-timestamps"],format);assert.equal(outcome.status,0,outcome.stderr);
    assert.equal((await client.get(id)).item.parent,undefined,`${name}: final duplicate clear`);
  }
  const collisionOptions:PmClientFullMutationOptions={title:"Collision",type:"Task",beadId:id,unset:["parent"]};
  const collision=(await client.create(collisionOptions)).item.id;
  const baseline=(await sdk.readLiveBeadsSnapshot(pmRoot)).map(({id,fields})=>({id,fields}));
  await sdk.acknowledgeBeadsSnapshot(pmRoot,"packed-collision",baseline,"packed-acceptance");
  const incoming=structuredClone(baseline);incoming.find(row=>row.id==="a")!.fields.parent=id;
  await sdk.applyBeadsReconciliation(pmRoot,await sdk.planBeadsReconciliation(pmRoot,"packed-collision",incoming),"packed-acceptance");
  assert.equal((await client.get(id)).item.parent,collision);
  const planFile=join(scratch,name,"collision-plan.json");
  for(const command of [["beads","reconcile"],["beads-reconcile"]])for(const format of ["json","toon"]){
    outcome=launch(["beads","export","--output",exportFile]);assert.equal(outcome.status,0,outcome.stderr);
    const rows=(await readFile(exportFile,"utf8")).split("\n").filter(Boolean).map(line=>JSON.parse(line) as Record<string,unknown>);
    rows.find(row=>row.id===id)!.title=`Collision ${command.length} ${format}`;
    await writeFile(sourceFile,rows.map(row=>JSON.stringify(row)).join("\r\n"));
    outcome=launch([...command,sourceFile,"--source","packed-collision","--plan-out",planFile],format);assert.equal(outcome.status,0,outcome.stderr);
    outcome=launch([...command,"--source","packed-collision","--apply-plan",planFile],format);assert.equal(outcome.status,0,outcome.stderr);
    assert.equal((await client.get(id)).item.parent,collision,`${name}: retained external parent`);
  }
  results.push({ launcher: name, fields:4,formats:2,sdkResolved:true,nonGit:true,reviewClasses:5,acyclicRewire:true,duplicateTargets:true,identityCollisions:true });
  process.stderr.write(`Packed acceptance passed: ${name}\n`);
}
const results: { launcher: string; fields:number; formats:number; sdkResolved: boolean; nonGit: boolean; reviewClasses:number; acyclicRewire:boolean; duplicateTargets:boolean; identityCollisions:boolean }[] = [];
try {
  const { packed, artifact, digest } = await pack(root);
  for (const file of ["dist/forecast.js", "dist/forecast.d.ts", "dist/snapshot-schema.js", "examples/dialect-conversion-forecasts.md"]) assert(packed.files.some(entry => entry.path === file));
  const host = "@unbrained/pm-cli@2026.10.28";
  await writeFile(join(scratch,"source.jsonl"),JSON.stringify({schema:1,producer:"packed/v1",fields:[{name:"id",kind:"text"},{name:"title",kind:"text"},{name:"vendor",kind:"json"},{name:"status",kind:"text"}]}));
  await exercise(host, artifact, accept);
  assert.equal(await hashArtifact(artifact), digest);
  const verified=join(scratch,"verified-artifact");await mkdir(verified);run("tar",["-xf",artifact,"-C",verified]);
  for(const entry of packed.files)assert.deepEqual(await readFile(join(verified,"package",entry.path)),await readFile(join(root,entry.path)),`Shipped file changed after validation: ${entry.path}`);
  console.log(JSON.stringify({ host, artifactSha256: digest, artifactFiles: packed.files.length, exactArtifactUnchanged: true, artifactMatchesWorkspace:true, results }, null, 2));
} finally { await rm(scratch, { recursive: true, force: true }); }
