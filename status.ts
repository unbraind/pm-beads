import { normalizeStatusInput, readSettings, resolveRuntimeStatusRegistry } from "@unbrained/pm-cli/sdk";

/** The statuses of pm that Beads knows, too. */
const SHARED = new Set(["open", "in_progress", "blocked", "closed", "canceled", "draft"]);

/**
 * Read which status of Beads each status of a project stands for. A status of the project's own, such as `shipped`, stands
 * for the one with the same role: finished work is closed in Beads and work in progress is in progress. An import that
 * finds the same status in its record leaves the item as it is, so an export can be read back without a loss.
 */
export async function beadsStatuses(pmRoot: string): Promise<(status: string | undefined) => string | undefined> {
  const registry = resolveRuntimeStatusRegistry((await readSettings(pmRoot)).schema);
  return (status) => {
    if (status === undefined) return undefined;
    const id = normalizeStatusInput(status, registry) ?? status;
    if (SHARED.has(id)) return id;
    // The status that new items get is open work, although it can have the active role as well.
    if (id === registry.open_status) return "open";
    if (registry.terminal_canceled_statuses.has(id)) return "canceled";
    if (registry.terminal_statuses.has(id)) return "closed";
    if (registry.blocked_statuses.has(id)) return "blocked";
    return registry.draft_statuses.has(id) ? "draft" : registry.active_statuses.has(id) ? "in_progress" : status;
  };
}
