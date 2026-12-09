/** Install and verify one exact package archive through the supported consumer entrypoints. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { PmClient } from "@unbrained/pm-cli/sdk";
import { decodeToon } from "@unbrained/pm-cli/sdk/testing";
import { installFixtureExtension } from "./tracker.ts";
import { testTime } from "./time.ts";

/** One installed host invocation, optionally wrapped by a package runner. */
export interface PackedLauncher {
  name: string;
  packageDir: string;
  bin: string;
  prefix?: string[];
  extra?: Record<string, string>;
}

const require = createRequire(import.meta.url);

/** Wire isolated subprocesses for installation and acceptance in a non-git scratch directory. */
export function packedTools(scratch: string) {
  const childEnv = { ...process.env, NPM_CONFIG_USERCONFIG: "/dev/null", npm_config_userconfig: "/dev/null", GIT_CEILING_DIRECTORIES: scratch,
    NPM_CONFIG_CACHE: join(scratch, "npm-cache"), npm_config_cache: join(scratch, "npm-cache"), npm_config_prefer_offline: "true" };
  for (const key of Object.keys(childEnv)) if (/TOKEN|SECRET|PASSWORD|CREDENTIAL|API_KEY|NPM_MEDIA_SERVER/i.test(key)) delete childEnv[key as keyof typeof childEnv];
  /** Execute a bounded install or command without exposing environment values or inherited credentials. */
  function run(bin: string, args: string[], cwd = scratch, extra: Record<string, string> = {}): string {
    const result = spawnSync(bin, args, { cwd, env: { ...childEnv, ...extra }, encoding: "utf8", timeout: testTime(240_000), maxBuffer: 16 * 1024 * 1024 });
    if (result.status !== 0) throw new Error(`Acceptance subprocess failed (${bin.split("/").at(-1)}): ${result.stderr.slice(-1000)}`);
    return result.stdout;
  }
  /** Package once, retaining the exact artifact and the npm-reported inventory. */
  async function pack(root: string) {
    const [packed] = JSON.parse(run("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", scratch], root)) as
      { filename: string; files: { path: string }[] }[];
    const artifact = join(scratch, packed.filename);
    return { packed, artifact, digest: await hashArtifact(artifact) };
  }

  /** Link the actual installed package into a real non-git tracker. */
  async function openTracker<T>({ name, packageDir, bin, prefix = [], extra = {} }: PackedLauncher) {
    const pmRoot = join(scratch, name, "tracker"), client = new PmClient({ pmRoot, noExtensions: true, author: "packed-acceptance" });
    await client.init("sample");
    await installFixtureExtension(pmRoot, packageDir, resolve(packageDir, ".."));
    const file = join(scratch, "source.jsonl");
    const source = await readFile(file, "utf8"), sdk = require(join(packageDir, "dist/index.js")) as T;
    /** Invoke the installed host using the format flag only for JSON. */
    function launch(args: string[], format = "json") {
      const flags = format === "json" ? ["--json"] : [];
      return spawnSync(bin, [...prefix, "--path", pmRoot, ...flags, ...args], {
        cwd: scratch, env: { ...childEnv, ...extra }, encoding: "utf8", timeout: testTime(240_000), maxBuffer: 1024 * 1024,
      });
    }
    return { name, client, pmRoot, file, source, sdk, launch };
  }

  /** Install through npm global, Bun global and npm local, then check all five launchers. */
  async function exercise(host: string, artifact: string, accept: (launcher: PackedLauncher) => Promise<void>): Promise<void> {
    const npmGlobal = join(scratch, "npm-global");
    run("npm", ["install", "--global", "--prefix", npmGlobal, "--ignore-scripts", "--no-audit", "--no-fund", host, artifact]);
    await accept({ name: "npm-global", packageDir: join(npmGlobal, "lib/node_modules/pm-beads"), bin: join(npmGlobal, "bin/pm") });
    const bunGlobal = join(scratch, "bun-global"), bunBin = join(scratch, "bun-bin");
    await mkdir(bunGlobal); await mkdir(bunBin);
    await writeFile(join(bunGlobal, "package.json"), '{"name":"packed-global-acceptance","private":true}\n');
    run("bun", ["add", "--global", "--ignore-scripts", host, artifact], scratch, {
      BUN_INSTALL_GLOBAL_DIR: bunGlobal, BUN_INSTALL_BIN: bunBin, BUN_INSTALL_CACHE_DIR: join(scratch, "bun-cache"),
    });
    await accept({ name: "bun-global", packageDir: join(bunGlobal, "node_modules/pm-beads"), bin: join(bunBin, "pm") });
    const local = join(scratch, "local"); await mkdir(local); await writeFile(join(local, "package.json"), '{"name":"packed-acceptance","private":true,"type":"module"}\n');
    run("npm", ["install", "--prefix", local, "--ignore-scripts", "--no-audit", "--no-fund", host, artifact]);
    const packageDir = join(local, "node_modules/pm-beads");
    await accept({ name: "project-local", packageDir: packageDir, bin: join(local, "node_modules/.bin/pm") });
    await accept({ name: "npx", packageDir, bin: "npx", prefix: ["--yes", "--package", host, "pm"], extra: { npm_config_cache: join(scratch, "npm-cache") } });
    await accept({ name: "bunx", packageDir, bin: "bunx", prefix: ["--bun", "--package", host, "pm"], extra: { BUN_INSTALL_CACHE_DIR: join(scratch, "bun-cache") } });
  }
  return { run, pack, openTracker, exercise };
}

/** Read the artifact bytes afresh when checking they did not change. */
export async function hashArtifact(file: string): Promise<string> {
  return createHash("sha256").update(await readFile(file)).digest("hex");
}

/** Decode the requested CLI format. */
export function decodePackedOutput(stdout: string, format: string) {
  return format === "json" ? JSON.parse(stdout) : decodeToon(stdout);
}
