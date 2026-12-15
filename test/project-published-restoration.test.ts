import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..");
const version = "2026.11.29";

/** Extract the release block through the next version heading, including spacing. */
function section(markdown: string): string {
  const headings = [...markdown.matchAll(/^## (\d+\.\d+\.\d+(?:-\d+)?)(?= - |\r?$)/gmu)];
  const index = headings.findIndex((heading) => heading[1] === version);
  assert.notEqual(index, -1, `missing release ${version}`);
  return markdown.slice(headings[index]!.index, headings[index + 1]?.index);
}

test("2026.11.29 matches the release tag byte for byte", () => {
  const published = execFileSync("git", ["cat-file", "--filters", `refs/tags/v${version}:CHANGELOG.md`], {
    cwd: root,
    encoding: "utf8",
  });
  const current = readFileSync(resolve(root, "CHANGELOG.md"), "utf8");
  assert.equal(section(current), section(published));
});
