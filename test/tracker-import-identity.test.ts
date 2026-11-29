import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { parseImportOptions, runImport, type GhIssue } from "pm-github";
import { buildGithubOwnershipIndex, githubOwnedIdentityKeys, githubRepositoryHash, readGithubOwnershipSnapshot } from "pm-github/dist/import-ownership.js";

const root = resolve(import.meta.dirname, "..");
const repo = "unbraind/pm-beads";
const identity = repo + "#194";
const deliveryRecords = [
  ["chores", "pm-beads-42kv"],
  ["issues", "pm-beads-mxra"],
] as const;

test("the complete tracker has unique import owners and retains both PR 194 delivery records", async () => {
  const snapshot = await readGithubOwnershipSnapshot(join(root, ".agents/pm"), [repo]);
  for (const item of snapshot.items) githubOwnedIdentityKeys(item, snapshot);
  for (const [, id] of deliveryRecords) {
    const item = snapshot.byId.get(id);
    assert.ok(item, `Missing delivery record ${id}`);
    assert.equal(item.status, "closed");
    assert.ok(item.tags?.includes("gh:" + identity));
    assert.match(String(item.close_reason), /Delivered by #194\b/);
    assert.ok(!snapshot.claimants.get(identity)?.has(id));
  }
});

const urlOwner = { id: "url-owner", github_url: `https://github.com/${repo}/pull/194` };
const legacy = { id: `fixture-github-${githubRepositoryHash(repo)}-194` };

for (const owner of [
  { id: "number-owner", github_repo: repo, github_number: 194 },
  { ...legacy, author: "pm-github" },
]) {
  test(`the import gate rejects an explicit URL also claimed by ${owner.id}`, () => {
    const index = buildGithubOwnershipIndex([urlOwner, owner], [repo]);
    assert.throws(() => githubOwnedIdentityKeys(urlOwner, index), {
      code: "github_import_owner_conflict", expected: identity,
      owners: [identity, `${identity} claimed by ${owner.id}`],
    });
    const unproven = buildGithubOwnershipIndex([urlOwner, legacy], [repo]);
    assert.deepEqual(githubOwnedIdentityKeys(legacy, unproven), []);
    assert.deepEqual(githubOwnedIdentityKeys(urlOwner, unproven), [identity]);
  });
}

test("gated import creates a separate PR 194 mirror and replay preserves every item and history byte", async t => {
  const workspace = mkdtempSync(join(tmpdir(), "beads-import-identity-"));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  const pmRoot = join(workspace, ".agents/pm");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: workspace, encoding: "utf8" }).trim();
  // Copy only the canonical delivery records, their histories, and the tracker configuration.
  const fixture = [".gitignore", ".agents/pm/settings.json", ".agents/pm/schema"];
  for (const [folder, id] of deliveryRecords) {
    fixture.push(`.agents/pm/${folder}/${id}.toon`, `.agents/pm/history/${id}.jsonl`);
  }
  for (const path of fixture) {
    mkdirSync(dirname(join(workspace, path)), { recursive: true });
    cpSync(join(root, path), join(workspace, path), { recursive: true });
  }
  git("init", "--quiet");
  git("add", "--", ...fixture);
  git("-c", "user.name=unbrained", "-c", "user.email=1153461+unbraind@users.noreply.github.com", "commit", "--no-gpg-sign", "-qm", "Delivery records");

  const pr: GhIssue = {
    number: 194, title: "Dependency update", body: "", state: "closed", labels: [],
    assignee: null, milestone: null, html_url: `https://github.com/${repo}/pull/194`, pull_request: {},
    created_at: "2026-10-30T01:30:12Z", updated_at: "2026-11-03T11:12:55Z", closed_at: "2026-11-03T11:12:45Z",
  };
  // Scheduled issue sync excludes PRs. Opt in here to exercise a real write for the shared number.
  const options = parseImportOptions({ state: "all", includePrs: true, atomic: true, gate: true });
  const source = { resolveToken: () => undefined, fetchIssues: async () => [pr], fetchIssueTimeline: async () => [] };
  const first = await runImport(repo, pmRoot, options, source);
  assert.ok("imported" in first && "gate" in first);
  assert.equal(first.gate?.verdict, "pass");
  assert.deepEqual([first.imported, first.updated], [1, 0]);
  const snapshot = await readGithubOwnershipSnapshot(pmRoot, [repo]);
  const mirror = `pm-beads-github-${githubRepositoryHash(repo)}-194`;
  assert.deepEqual([...snapshot.claimants.get(identity)!.keys()], [mirror]);
  const added = [`.agents/pm/history/${mirror}.jsonl`, `.agents/pm/issues/${mirror}.toon`];
  assert.deepEqual(git("ls-files", "--others", "--exclude-standard").split("\n").sort(), added);
  git("diff", "--exit-code");
  git("add", "--", ...added);

  const repeat = await runImport(repo, pmRoot, options, source);
  assert.ok("imported" in repeat && "gate" in repeat);
  assert.equal(repeat.gate?.verdict, "pass");
  assert.deepEqual([repeat.imported, repeat.updated], [0, 0]);
  git("diff", "--exit-code");
  assert.equal(git("ls-files", "--others", "--exclude-standard"), "");
});
