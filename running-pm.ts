import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { resolvePmPackageRootFromModule } from "@unbrained/pm-cli/sdk";

/**
 * The command that starts the pm that runs this package. The first `pm` on the PATH can be another version, which
 * would read and write the project in its own way, and on Windows `pm` alone cannot be started. Outside of a running
 * pm, for example in a script that uses the SDK, the `pm` of the PATH is taken.
 */
export function runningPm(entry = process.argv[1]): { command: string; prefix: string[] } {
  try {
    const root = resolvePmPackageRootFromModule(pathToFileURL(realpathSync(entry!)).href);
    const { name, bin } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name?: string; bin: { pm: string } };
    if (name === "@unbrained/pm-cli") return { command: process.execPath, prefix: [join(root, bin.pm)] };
  } catch { /* This process was not started by pm. */ }
  return { command: "pm", prefix: [] };
}

/** Start the running pm with these arguments and wait for its result. */
export function spawnPm(args: readonly string[], options: { encoding: "utf-8"; maxBuffer?: number }): SpawnSyncReturns<string> {
  const { command, prefix } = runningPm();
  return spawnSync(command, [...prefix, ...args], options);
}
