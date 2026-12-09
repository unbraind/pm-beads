/** Shared scratch tracker and compiled extension fixtures. */
import { cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { PmClient } from "@unbrained/pm-cli/sdk";

/** Create a real disposable tracker, optionally nested under the scratch directory. */
export async function scratchTracker(t: TestContext, prefix: string, options: {
  author?: string;
  subdir?: string;
  name?: string;
} = {}) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const pmRoot = options.subdir ? join(dir, options.subdir) : dir;
  const client = new PmClient({ pmRoot, noExtensions: true, author: options.author });
  await client.init(options.name ?? "sample");
  return { dir, pmRoot, client };
}

/** Install the compiled extension and its dependency link into a fixture tracker. */
export async function installFixtureExtension(pmRoot: string, packageDir: string, modules: string): Promise<void> {
  const extension = join(pmRoot, "extensions", "pm-beads");
  await mkdir(extension, { recursive: true });
  for (const entry of ["dist", "manifest.json", "package.json"]) {
    await cp(join(packageDir, entry), join(extension, entry), { recursive: true });
  }
  await symlink(modules, join(extension, "node_modules"), "junction");
}

/** Give compiled CLI tests only Node and the pinned pm executable on PATH. */
export async function pinnedCliBin(directory: string, packageDir: string): Promise<string> {
  const bin = join(directory, "bin");
  await mkdir(bin);
  await symlink(process.execPath, join(bin, "node"));
  await symlink(join(packageDir, "node_modules", "@unbrained", "pm-cli", "dist", "cli.js"), join(bin, "pm"));
  return bin;
}
