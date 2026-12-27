/** A disposable tracker with the import and the export of the package, for tests that compare both ways. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { PmClient } from "@unbrained/pm-cli/sdk";
import { parseBeadsText, type PmItem } from "../../index.ts";
import { harness, runExport, runImport } from "../helpers.ts";

/** Write records as a Beads file. */
export const lines = (rows: object[]) => rows.map((entry) => JSON.stringify(entry)).join("\n");

/** Create the tracker. `said` collects what the commands report. */
export async function roundTrip(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "beads-round-trip-")), pmRoot = join(root, ".agents", "pm"), file = join(root, "issues.jsonl");
  const client = new PmClient({ cwd: root, pmRoot, author: "fixture", noExtensions: true });
  await client.init("demo", { defaults: true, agentGuidance: "skip", mergeFence: false });
  const ext = await harness(), said: string[] = [];
  t.after(async () => { await ext.deactivate(); rmSync(root, { recursive: true, force: true }); });
  t.mock.method(console, "error", (line: string) => { said.push(line); });
  return {
    client, said,
    load: (rows: object[], options: Record<string, unknown> = {}) => {
      writeFileSync(file, lines(rows));
      return runImport(ext, { args: [file], options: { "no-preserve-timestamps": true, ...options }, pmRoot });
    },
    items: async () => (await client.listAllComplete({ includeBody: true })).items as PmItem[],
    exported: async () => {
      await runExport(ext, { options: { output: file }, pmRoot });
      return parseBeadsText(readFileSync(file, "utf8"));
    },
  };
}
