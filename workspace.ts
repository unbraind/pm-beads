/** The view of the tracker that every command of this package shares. */
import {
  PmClient, createEmptyExtensionRegistrationRegistry, getActiveExtensionRegistrations, readSettings,
  resolveItemTypeRegistry, runWithActiveExtensions, setActiveExtensionRegistrations,
} from "@unbrained/pm-cli/sdk";
import type { CommandDefinition, ExtensionApi } from "@unbrained/pm-cli/sdk/authoring";

/**
 * Run in a scope of its own, with the item types of all installed packages and
 * nothing else of them.
 *
 * Without the types, pm leaves out every item of a package type and still calls a
 * list complete, and it refuses to write such an item. Everything else must stay
 * out: imported items take no default fields of other packages, and start no hooks.
 * The running pm keeps its packages. runInActiveExtensionScope would change them.
 */
export function inOwnScope<T>(pmRoot: string, run: () => Promise<T>): Promise<T> {
  const item_types = getActiveExtensionRegistrations()?.item_types ?? [];
  return runWithActiveExtensions({ path: pmRoot, noExtensions: true }, async () => {
    setActiveExtensionRegistrations({ ...createEmptyExtensionRegistrationRegistry(), item_types }, pmRoot);
    return run();
  });
}

/** Run a command {@link inOwnScope}. Outside a running pm there are no packages to keep out. */
export async function withPackageTypes<T>(pmRoot: string, run: () => T | Promise<T>): Promise<T> {
  return getActiveExtensionRegistrations() === null ? run() : inOwnScope(pmRoot, async () => run());
}

/** Register commands, importers and exporters that run inside {@link withPackageTypes}. */
export function commandsWithPackageTypes(api: ExtensionApi): ExtensionApi {
  return {
    ...api,
    registerCommand: (definition: string | CommandDefinition) => {
      const { run, ...rest } = definition as CommandDefinition;
      api.registerCommand({ ...rest, run: context => withPackageTypes(context.pm_root, () => run!(context)) });
    },
    registerImporter: (name, run, options) => api.registerImporter(name, context => withPackageTypes(context.pm_root, () => run(context)), options),
    registerExporter: (name, run, options) => api.registerExporter(name, context => withPackageTypes(context.pm_root, () => run(context)), options),
  };
}

/** A client that takes the item types from {@link withPackageTypes} and loads no packages itself. */
export function trackerClient(pmRoot: string, author?: string): PmClient {
  return PmClient.forActiveExtensionHost({ pmRoot, noExtensions: true, author });
}

/** The item types of the project settings and of the installed packages. */
export function trackerTypes(settings: Awaited<ReturnType<typeof readSettings>>) {
  return resolveItemTypeRegistry(settings, getActiveExtensionRegistrations());
}
