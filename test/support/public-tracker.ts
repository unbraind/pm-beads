/** Shared scaffolding for measurements against a disposable public tracker archive. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PmClient } from "@unbrained/pm-cli/sdk";
import { decodeBeadId, pmItemToBead, type PmItem } from "../../index.ts";

const root = resolve(import.meta.dirname, "../..");
const repository = "unbraind/pm-beads";

/** Resolve the same public source snapshot for each measurement that requires a visibility check. */
export function publicSource() {
  assert.equal(JSON.parse(execFileSync("gh", ["api", `repos/${repository}`], { encoding: "utf8" })).private, false);
  const sourceHead = readGit(root, "origin/main");
  return { repository, sourceHead, trackerTree: readGit(root, `${sourceHead}:.agents/pm`), root };
}

/** Resolve an exact commit or tree without modifying the source checkout. */
export function readGit(directory: string, ref: string): string {
  return execFileSync("git", ["-C", directory, "rev-parse", ref], { encoding: "utf8" }).trim();
}

/** Extract just the archived tracker into an already-created scratch directory. */
export function extractTracker(directory: string, ref: string, scratch: string): void {
  const input = execFileSync("git", ["-C", directory, "archive", ref, ".agents/pm"], { maxBuffer: 64 * 1024 * 1024 });
  execFileSync("tar", ["-x", "-C", scratch], { input });
}

/** Fingerprint the names and bytes in a disposable tracker. */
export async function fingerprint(directory: string): Promise<string> {
  const hash = createHash("sha256");
  for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(directory, entry.name);
    hash.update(entry.name);
    hash.update(entry.isDirectory() ? await fingerprint(path) : await readFile(path));
  }
  return hash.digest("hex");
}

/** Set fixture permissions so the tracker stays read-only but can be removed afterward. */
export async function permissions(directory: string, readonly: boolean, skipSymlinks = false): Promise<void> {
  if (!readonly) await chmod(directory, 0o700);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await permissions(path, readonly, skipSymlinks);
    else if (!skipSymlinks || !entry.isSymbolicLink()) await chmod(path, readonly ? 0o400 : 0o600);
  }
  if (readonly) await chmod(directory, 0o500);
}

/** Restore an environment entry, including when it was originally absent. */
export function restoreVariable(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

/** Read the complete tracker and export it using the chosen Beads identity policy. */
export async function readPublicRows(client: PmClient, preserveIds: boolean) {
  const { items } = await client.listAllComplete();
  const ids = new Map(items.map(item => [item.id, (preserveIds ? decodeBeadId(item as PmItem) : undefined) ?? item.id]));
  const rows = items.map(item => pmItemToBead(item as PmItem, ids, preserveIds));
  return { items, rows };
}

/** Run a forecast or repair measurement with a warmed, frozen tracker and git off PATH. */
export async function withFrozenPublicRows<T>(prefix: string, measure: (
  input: ReturnType<typeof publicSource> & { rows: Awaited<ReturnType<typeof readPublicRows>>["rows"]; text: string; before: string },
) => T | Promise<T>): Promise<T> {
  const source = publicSource();
  const scratch = await mkdtemp(join(tmpdir(), prefix));
  const pmRoot = join(scratch, ".agents", "pm");
  try {
    await mkdir(scratch, { recursive: true });
    extractTracker(source.root, source.sourceHead, scratch);
    const client = new PmClient({ pmRoot, noExtensions: true, author: "public-validation" });
    await client.listAllComplete(); // Warm existing SDK caches before freezing.
    await permissions(pmRoot, true);
    const before = await fingerprint(pmRoot);
    const previousPath = process.env.PATH;
    const previousCeiling = process.env.GIT_CEILING_DIRECTORIES;
    try {
      process.env.PATH = "";
      process.env.GIT_CEILING_DIRECTORIES = tmpdir();
      const { items, rows } = await readPublicRows(client, false);
      const text = rows.map(row => JSON.stringify(row)).join("\n");
      const result = await measure({ ...source, rows, text, before });
      assert.equal(await fingerprint(pmRoot), before);
      assert.deepEqual((await client.listAllComplete()).items, items);
      return result;
    } finally {
      restoreVariable("PATH", previousPath);
      restoreVariable("GIT_CEILING_DIRECTORIES", previousCeiling);
    }
  } finally {
    await permissions(scratch, false);
    await rm(scratch, { recursive: true, force: true });
  }
}

/** Restore both inherited CLI environment entries and remove just the scratch copy. */
export async function removePublicCopy(dir: string, path: string | undefined, ceiling: string | undefined): Promise<void> {
  restoreVariable("PATH", path);
  restoreVariable("GIT_CEILING_DIRECTORIES", ceiling);
  await permissions(dir, false);
  await rm(dir, { recursive: true, force: true });
}
