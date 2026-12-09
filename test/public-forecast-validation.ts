/** Measure dialect forecasts on a frozen public tracker copy with no git or source writes. */
import assert from "node:assert/strict";
import { forecastBeadsDialect, assertBeadsDialectImportable, type BeadsProducerContract } from "../forecast.ts";
import { captureBeadsExtensions } from "../sidecar.ts";
import { withFrozenPublicRows } from "./support/public-tracker.ts";

const result = await withFrozenPublicRows("beads-dialect-public-", ({ repository, sourceHead, trackerTree, rows, text, before }) => {
  const known=new Map<string, BeadsProducerContract["fields"][number]["kind"]>([["priority","priority"],["labels","labels"],["tags","labels"],["dependencies","blockers"]]);
  const fields=[...new Set(rows.flatMap(row=>Object.keys(row)))].sort().map(name=>({name,kind:known.get(name)??"text" as const}));
  const contract:BeadsProducerContract={schema:1,producer:"public-fleet/native-export-v1",fields};
  const started=performance.now(), full=forecastBeadsDialect(contract);
  assert.deepEqual(forecastBeadsDialect({...contract,fields:[...fields].reverse()}),full);
  // A second explicit contract selects the existing native canonical fields, excluding audited unsupported fields and the redundant owner alias.
  const selected:BeadsProducerContract={...contract,producer:"public-fleet/canonical-projection-v1",fields:fields.filter(field=>!["owner","status","issue_type","created_at","updated_at","closed_at","completed_at"].includes(field.name))};
  const selectedFields=new Set(selected.fields.map(field=>field.name));
  const projected=rows.map(row=>Object.fromEntries(Object.entries(row).filter(([name])=>selectedFields.has(name))));
  const selectedText=projected.map(row=>JSON.stringify(row)).join("\r\n");
  const projectedReport=assertBeadsDialectImportable(selectedText,selected);
  assert.equal(projectedReport.counts.unsupported,0);
  const extended:BeadsProducerContract={...selected,producer:"public-fleet/extension-projection-v1",fields:[...selected.fields,{name:"vendor",kind:"json"}]};
  const enriched=projected.map((row,index)=>({...row,vendor:{nested:{sequence:index,values:[true,null,"synthetic"]}}})).map(row=>JSON.stringify(row)).join("\n");
  const sidecar=captureBeadsExtensions(enriched,["vendor"]);
  assert.equal(assertBeadsDialectImportable(enriched,extended,sidecar).counts.sidecarDependent,1);
  return {repository,sourceHead,trackerTree,records:rows.length,sourceJsonlBytes:Buffer.byteLength(text),
    fullContractFields:full.fields.length,fullCounts:full.counts,exactProjectionFields:projectedReport.fields.length,exactProjectionCounts:projectedReport.counts,
    extensionRecords:sidecar.loss.preservedFields,forecastJsonBytes:Buffer.byteLength(JSON.stringify(full)),
    elapsedMs:Number((performance.now()-started).toFixed(2)),readOnly:true,nonGit:true,gitAbsentFromPath:true,trackerUnchanged:true,trackerFingerprint:before};
});
console.log(JSON.stringify(result, null, 2));
