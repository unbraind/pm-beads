# Changelog

## 2027.1.2 - 2027-01-02

### Fixed

- Require pm 2026.11.23, because with older versions a command started through the SDK can wait forever ([pm-beads-minimum-pm](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-minimum-pm.toon))
- An exported row cannot come back alone when another item of the project blocks it ([pm-beads-own-blockers](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-own-blockers.toon))
- Profile and reduce Beads upsert work on large trackers ([pm-beads-3fqn](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-3fqn.toon))
- Importing an unchanged export with --upsert takes each parent away and sets it again ([pm-beads-upsert-unchanged](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-upsert-unchanged.toon))

## 2027.1.1 - 2027-01-01

### Fixed

- Make the npm README executable from top to bottom ([pm-beads-mqot](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-mqot.toon))
- Applying a reviewed plan records pm-beads although the project has a default author ([pm-beads-reviewed-plan-author](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-reviewed-plan-author.toon))

### Dependencies

- Bump jscpd ([#344](https://github.com/unbraind/pm-beads/pull/344))
- Bump the pm-toolchain group with 4 updates ([#343](https://github.com/unbraind/pm-beads/pull/343))

## 2026.12.31 - 2026-12-31

### Removed

- Test or remove the code that merged coverage reported as covered ([pm-beads-hidden-coverage-gaps](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-hidden-coverage-gaps.toon))

## 2026.12.30 - 2026-12-30

### Fixed

- A release check that runs out of time fails without a reason ([pm-beads-coverage-timeout](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-coverage-timeout.toon))
- Finished work in a status of the project's own is exported as open ([pm-beads-own-status](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-own-status.toon))
- Reading and the first import work with the first pm on the PATH instead of the running one ([pm-beads-running-pm](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-running-pm.toon))

## 2026.12.29 - 2026-12-29

### Fixed

- pm beads import --upsert doubles items that the project itself exported ([pm-beads-upsert-own-ids](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-upsert-own-ids.toon))
- pm beads export leaves out items whose type comes from another package ([pm-beads-package-types](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-package-types.toon))
- The export leaves out why and when an issue ended, and a transfer can get stuck ([pm-beads-closing-evidence](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-closing-evidence.toon))

### Other

- Adopt pm-cli 2026.11.23 host-aligned SDK behaviour ([pm-beads-sdk-host-1123](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-sdk-host-1123.toon)) (recorded late, declared release v2026.11.24)
- Adopt the released reusable Daily Release caller ([pm-beads-release-caller-rollout](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-release-caller-rollout.toon)) (recorded late, declared release v2026.11.15)
- Close delivered pm items and reserve in progress for active work (2026-10-24) ([pm-beads-u3oy](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-u3oy.toon)) (recorded late, declared release v2026.10.25)
- Keep published dependency updates in the generated changelog ([pm-beads-c6sb](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-c6sb.toon)) (recorded late, declared release v2026.11.24)
- Restore the published 2026.11.29 changelog section ([pm-beads-4o6f](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-4o6f.toon)) (recorded late, declared release v2026.12.14)

## 2026.12.28 - 2026-12-28

### Fixed

- The import of a Beads file loses texts and brings deleted issues back ([pm-beads-texts-and-deletions](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-texts-and-deletions.toon))
- Every dependency of a Beads export becomes a blocker ([pm-beads-dependency-types](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-dependency-types.toon))

### Other

- Describe the declarations that the docstring check did not see ([pm-beads-docstrings-after-interfaces](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-docstrings-after-interfaces.toon))

### Dependencies

- Bump the pm-toolchain group with 4 updates ([#328](https://github.com/unbraind/pm-beads/pull/328))

## 2026.12.27 - 2026-12-27

### Dependencies

- Bump the pm-github-workflows group with 2 updates ([#322](https://github.com/unbraind/pm-beads/pull/322))

## 2026.12.26 - 2026-12-26

### Fixed

- Refuse a blocks edge that the import would lose ([pm-beads-np1y](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-np1y.toon))
- Report malformed rows by line instead of crashing ([pm-beads-4kw8](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-4kw8.toon))
- Default imports drop dependencies on items that are already in the workspace ([pm-beads-default-import-workspace-deps](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-default-import-workspace-deps.toon))
- Valid imports are refused when they depend on an item of a custom type ([pm-beads-custom-type-references](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-custom-type-references.toon))

## 2026.12.25 - 2026-12-25

### Dependencies

- Bump pm-changelog ([#317](https://github.com/unbraind/pm-beads/pull/317))

## 2026.12.24 - 2026-12-24

### Fixed

- Authenticate CI release lookups and continue merged releases from their tag ([pm-beads-ci-token-continuation](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-ci-token-continuation.toon))

### Dependencies

- Bump the pm-toolchain group with 2 updates ([#315](https://github.com/unbraind/pm-beads/pull/315))
- Bump the dependencies group across 1 directory with 3 updates ([#308](https://github.com/unbraind/pm-beads/pull/308))

## 2026.12.23 - 2026-12-23

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#312](https://github.com/unbraind/pm-beads/pull/312))
- Bump the codeql-action group across 1 directory with 2 updates ([#248](https://github.com/unbraind/pm-beads/pull/248))

## 2026.12.22 - 2026-12-22

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#310](https://github.com/unbraind/pm-beads/pull/310))

## 2026.12.21 - 2026-12-21

### Dependencies

- Bump the pm-toolchain group with 4 updates ([#307](https://github.com/unbraind/pm-beads/pull/307))

## 2026.12.20 - 2026-12-20

### Dependencies

- Bump unbraind/pm-ops/.github/workflows/daily-release.yml ([#305](https://github.com/unbraind/pm-beads/pull/305))
- Bump the pm-github-workflows group with 2 updates ([#304](https://github.com/unbraind/pm-beads/pull/304))

## 2026.12.19 - 2026-12-19

### Closed

- Closed: Daily Release workflow is failing ([pm-beads-github-be8d2d927676-294](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-github-be8d2d927676-294.toon))

## 2026.12.18 - 2026-12-18

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#300](https://github.com/unbraind/pm-beads/pull/300))

## 2026.12.17 - 2026-12-17

### Dependencies

- Bump the pm-toolchain group with 2 updates ([#298](https://github.com/unbraind/pm-beads/pull/298))

## 2026.12.16 - 2026-12-16

### Closed

- Closed: Daily Release workflow is failing ([pm-beads-github-be8d2d927676-290](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-github-be8d2d927676-290.toon))

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#295](https://github.com/unbraind/pm-beads/pull/295))

## 2026.12.14 - 2026-12-15

### Fixed

- Duplicate \#194 import identity across two closed tracker records blocks gated sync ([pm-beads-github-be8d2d927676-220](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-github-be8d2d927676-220.toon))
- Forecast contract reader can block before rejecting nonregular inputs ([pm-beads-github-be8d2d927676-192](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-github-be8d2d927676-192.toon))

### Closed

- Closed: Daily Release workflow is failing ([pm-beads-github-be8d2d927676-276](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-github-be8d2d927676-276.toon))
- Closed: Daily gated issue sync is failing ([pm-beads-github-be8d2d927676-266](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-github-be8d2d927676-266.toon))
- Closed: Gated issue sync \#233 rewrites two already-published changelog sections ([pm-beads-github-be8d2d927676-258](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-github-be8d2d927676-258.toon))
- Closed: Daily Release workflow is failing ([pm-beads-github-be8d2d927676-204](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-github-be8d2d927676-204.toon))

### Dependencies

- Bump the dependencies group across 1 directory with 2 updates ([#288](https://github.com/unbraind/pm-beads/pull/288))
- Bump the pm-toolchain group with 4 updates ([#287](https://github.com/unbraind/pm-beads/pull/287))
- Bump the pm-toolchain group across 1 directory with 3 updates ([#284](https://github.com/unbraind/pm-beads/pull/284))
- Bump @types/node ([#285](https://github.com/unbraind/pm-beads/pull/285))

## 2026.12.13 - 2026-12-13

### Dependencies

- Bump unbraind/pm-ops/.github/workflows/daily-release.yml ([#282](https://github.com/unbraind/pm-beads/pull/282))
- Bump the pm-github-workflows group with 2 updates ([#281](https://github.com/unbraind/pm-beads/pull/281))

## 2026.12.12 - 2026-12-12

No changes.

## 2026.12.11 - 2026-12-11

### Fixed

- Adopt the canonical fleet ESLint and duplication gates ([pm-beads-16rg](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-16rg.toon))

## 2026.12.10 - 2026-12-10

### Other

- Use pm-ops' shared changelog date verifier export ([pm-beads-shared-changelog-date](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-shared-changelog-date.toon))

### Dependencies

- Bump the pm-toolchain group across 1 directory with 3 updates ([#274](https://github.com/unbraind/pm-beads/pull/274))

## 2026.12.9 - 2026-12-09

No changes.

## 2026.12.6 - 2026-12-06

### Dependencies

- Bump tar and @unbrained/pm-cli ([#261](https://github.com/unbraind/pm-beads/pull/261))
- Bump the pm-github-workflows group with 2 updates ([#264](https://github.com/unbraind/pm-beads/pull/264))
- Bump unbraind/pm-ops/.github/workflows/daily-release.yml ([#265](https://github.com/unbraind/pm-beads/pull/265))

## 2026.12.4 - 2026-12-04

### Dependencies

- Bump the pm-toolchain group with 2 updates ([#262](https://github.com/unbraind/pm-beads/pull/262))
- Bump the pm-toolchain group with 4 updates ([#260](https://github.com/unbraind/pm-beads/pull/260))

## 2026.11.29 - 2026-11-29

### Dependencies

- Bump @types/node from 26.6.6 to 26.6.11 in the dependencies group ([#256](https://github.com/unbraind/pm-beads/pull/256))
- Bump unbraind/pm-ops/.github/workflows/daily-release.yml from 2026.11.22 to 2026.11.24 ([#252](https://github.com/unbraind/pm-beads/pull/252))

## 2026.11.26 - 2026-11-26

### Dependencies

- Bump unbraind/pm-ops/.github/workflows/daily-release.yml from 2026.11.18 to 2026.11.22 ([#249](https://github.com/unbraind/pm-beads/pull/249))

## 2026.11.24 - 2026-11-24

No changes.

## 2026.11.22 - 2026-11-22

### Dependencies

- Bump unbraind/pm-ops/.github/workflows/daily-release.yml ([#243](https://github.com/unbraind/pm-beads/pull/243))
- Bump unbraind/pm-github/.github/workflows/pm-github-sync.yml ([#241](https://github.com/unbraind/pm-beads/pull/241))
- Bump unbraind/pm-github/.github/workflows/pm-github-closeout.yml ([#242](https://github.com/unbraind/pm-beads/pull/242))
- Bump pm-changelog ([#237](https://github.com/unbraind/pm-beads/pull/237))

## 2026.11.17 - 2026-11-17

### Other

- Apply Fleet CI v2 quick PR and deep tiers ([pm-beads-ci-v2](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-ci-v2.toon))
- Adopt pm-cli option contract and current pm-toolchain ([pm-beads-option-contract-1114](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-option-contract-1114.toon))

## 2026.11.16 - 2026-11-16

No changes.

## 2026.11.15 - 2026-11-15

### Dependencies

- Bump unbraind/pm-github/.github/workflows/pm-github-closeout.yml ([#229](https://github.com/unbraind/pm-beads/pull/229))
- Bump unbraind/pm-github/.github/workflows/pm-github-sync.yml ([#228](https://github.com/unbraind/pm-beads/pull/228))

## 2026.11.11 - 2026-11-11

### Dependencies

- Bump the pm-toolchain group with 2 updates ([#222](https://github.com/unbraind/pm-beads/pull/222))

## 2026.11.10 - 2026-11-10

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#219](https://github.com/unbraind/pm-beads/pull/219))

## 2026.11.9 - 2026-11-09

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#217](https://github.com/unbraind/pm-beads/pull/217))
- Bump unbraind/pm-github/.github/workflows/pm-github-sync.yml ([#216](https://github.com/unbraind/pm-beads/pull/216))
- Bump unbraind/pm-github/.github/workflows/pm-github-closeout.yml ([#215](https://github.com/unbraind/pm-beads/pull/215))
- Bump the codeql-action group with 2 updates ([#214](https://github.com/unbraind/pm-beads/pull/214))
- Bump the pm-toolchain group with 2 updates ([#212](https://github.com/unbraind/pm-beads/pull/212))
- Bump @unbrained/pm-cli ([#211](https://github.com/unbraind/pm-beads/pull/211))

## 2026.11.4 - 2026-11-04

### Fixed

- Ambient receiver fixture must opt into explicit SDK focus inheritance (pm-cli GH-1577) ([pm-beads-mxra](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-mxra.toon))

### Other

- Migrate off SDK sentinels for the pm-toolchain bump ([pm-beads-42kv](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-42kv.toon))

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#207](https://github.com/unbraind/pm-beads/pull/207))
- Bump the pm-toolchain group across 1 directory with 3 updates ([#194](https://github.com/unbraind/pm-beads/pull/194))

## 2026.11.2 - 2026-11-02

### Closed

- Closed: Daily Release workflow is failing ([pm-beads-github-be8d2d927676-184](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-github-be8d2d927676-184.toon))
- Closed: Node 26 Bun gate misses nonzero CLI stderr fallback branch despite passing tests ([pm-beads-github-be8d2d927676-189](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-github-be8d2d927676-189.toon))

### Dependencies

- Bump @types/node ([#201](https://github.com/unbraind/pm-beads/pull/201))

## 2026.11.1 - 2026-11-01

### Dependencies

- Bump unbraind/pm-github/.github/workflows/pm-github-sync.yml ([#197](https://github.com/unbraind/pm-beads/pull/197))
- Bump unbraind/pm-github/.github/workflows/pm-github-closeout.yml ([#198](https://github.com/unbraind/pm-beads/pull/198))

## 2026.10.31 - 2026-10-31

No changes.

## 2026.10.29 - 2026-10-29

### Added

- Forecast compatibility with named Beads producer dialects before import ([pm-beads-5t1j](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/features/pm-beads-5t1j.toon))
- Explain invalid Beads dependencies with bounded row repair packets ([pm-beads-y6cp](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/features/pm-beads-y6cp.toon))

### Changed

- Verify Dependabot sync workflow update in PR 169 ([pm-beads-56vl](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-56vl.toon))

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#191](https://github.com/unbraind/pm-beads/pull/191))
- Bump unbraind/pm-github/.github/workflows/pm-github-sync.yml from 2026.10.16 to 2026.10.19 ([#169](https://github.com/unbraind/pm-beads/pull/169))

## 2026.10.28 - 2026-10-28

### Added

- Send acknowledged Beads changes as compact field operations ([pm-beads-1hs9](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/features/pm-beads-1hs9.toon))

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#185](https://github.com/unbraind/pm-beads/pull/185))

## 2026.10.27 - 2026-10-27

### Other

- Use SDK certification for complete Beads workspace reads ([pm-beads-hsjo](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-hsjo.toon))

### Closed

- Closed: Daily Release workflow is failing ([pm-beads-github-be8d2d927676-181](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-github-be8d2d927676-181.toon))

### Dependencies

- Bump the pm-toolchain group across 1 directory with 3 updates ([#177](https://github.com/unbraind/pm-beads/pull/177))

## 2026.10.26 - 2026-10-26

### Added

- Resume bounded Beads transfers with dependency closure and chunk receipts ([pm-beads-tma4](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/features/pm-beads-tma4.toon))

### Fixed

- Point the npm homepage at the package's website and link the author ([pm-beads-qkin](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-qkin.toon))

### Closed

- Closed: Daily Release workflow is failing ([pm-beads-github-be8d2d927676-172](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-github-be8d2d927676-172.toon))

## 2026.10.25 - 2026-10-25

### Added

- Preserve opted-in Beads extensions with versioned sidecars and explicit loss reports ([pm-beads-je7c](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/features/pm-beads-je7c.toon))
- Reconcile Beads snapshots against an acknowledged base and live tracker ([pm-beads-i59r](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/features/pm-beads-i59r.toon))

### Dependencies

- Bump unbraind/pm-github/.github/workflows/pm-github-closeout.yml ([#168](https://github.com/unbraind/pm-beads/pull/168))
- Bump the codeql-action group with 2 updates ([#167](https://github.com/unbraind/pm-beads/pull/167))

## 2026.10.24 - 2026-10-24

### Closed

- Closed: Daily Release workflow is failing ([pm-beads-github-be8d2d927676-162](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-github-be8d2d927676-162.toon))

## 2026.10.23 - 2026-10-23

### Changed

- Enable the gated GitHub issue sync ([pm-beads-vqk9](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-vqk9.toon))
- Adopt pm-github 2026.10.16: default-branch-safe gated sync and daily gated closeout PRs ([pm-beads-bv5f](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-bv5f.toon))

### Fixed

- A release run bumped and committed a new version every night while publishing was impossible, because the only externally-failable step runs last ([pm-beads-wav0](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-wav0.toon))
- The changelog gate stamps an untagged version with the current date, so its verdict flips every midnight with no commit ([pm-beads-znub](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-znub.toon))
- Measure marker growth with CPU time under concurrent fleet load ([pm-beads-j957](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-j957.toon))
- The release job authenticated with a stored npm token that expired, so publishing stopped while every other gate stayed green ([pm-beads-g150](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-g150.toon))

### Other

- Enable GitHub CodeQL code scanning ([pm-beads-uqb0](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-uqb0.toon))
- Certify pm-beads on PM CLI/SDK 2026.10.4 and consolidate pending dependency updates ([pm-beads-8h18](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-8h18.toon))

### Dependencies

- Bump the pm-toolchain group across 1 directory with 3 updates ([#158](https://github.com/unbraind/pm-beads/pull/158))

## 2026.10.21 - 2026-10-21

No changes.

## 2026.10.20 - 2026-10-20

### Dependencies

- Bump the pm-toolchain group with 2 updates ([#154](https://github.com/unbraind/pm-beads/pull/154))

## 2026.10.19 - 2026-10-19

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#152](https://github.com/unbraind/pm-beads/pull/152))

## 2026.10.18 - 2026-10-18

### Dependencies

- Bump the codeql-action group with 2 updates ([#150](https://github.com/unbraind/pm-beads/pull/150))
- Bump the pm-toolchain group across 1 directory with 3 updates ([#144](https://github.com/unbraind/pm-beads/pull/144))

## 2026.10.17 - 2026-10-17

No changes.

## 2026.10.16 - 2026-10-16

No changes.

## 2026.10.15 - 2026-10-15

### Dependencies

- Bump @types/node ([#142](https://github.com/unbraind/pm-beads/pull/142))
- Bump @unbrained/pm-cli ([#141](https://github.com/unbraind/pm-beads/pull/141))

## 2026.10.12 - 2026-10-12

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#138](https://github.com/unbraind/pm-beads/pull/138))

## 2026.10.11 - 2026-10-11

### Dependencies

- Bump the codeql-action group with 2 updates ([#136](https://github.com/unbraind/pm-beads/pull/136))

## 2026.10.9 - 2026-10-09

### Dependencies

- Bump the pm-toolchain group with 2 updates ([#134](https://github.com/unbraind/pm-beads/pull/134))

## 2026.10.5 - 2026-10-05

### Other

- Auto-merge green Dependabot updates and group the pm toolchain into one daily PR ([pm-beads-lgqs](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-lgqs.toon))

## 2026.10.4 - 2026-10-04

No changes.

## 2026.9.26 - 2026-09-26

### Fixed

- A publish that npm accepts late is reported as failed and the GitHub Release is skipped on bun mirror lag ([pm-beads-t2vu](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-t2vu.toon))

### Other

- Certify pm CLI 2026.9.23 and adopt the guarded pm-ops merge-driver launcher ([pm-beads-mp67](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-mp67.toon))

## 2026.9.22 - 2026-09-22

### Other

- Certify pm CLI 2026.9.21 and install merge drivers through the canonical pm-ops launcher ([pm-beads-hmg2](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-hmg2.toon))

### Dependencies

- Bump yaml from 2.9.0 to 2.9.1 ([#118](https://github.com/unbraind/pm-beads/pull/118))
- Bump @types/node from 26.5.1 to 26.6.2 ([#119](https://github.com/unbraind/pm-beads/pull/119))

## 2026.9.18 - 2026-09-18

### Other

- Certify pm CLI 2026.9.17 ([pm-beads-e4cs](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-e4cs.toon))

### Dependencies

- Bump pm-changelog from 2026.9.6 to 2026.9.13 ([#112](https://github.com/unbraind/pm-beads/pull/112))
- Bump @types/node from 26.4.1 to 26.5.1 ([#113](https://github.com/unbraind/pm-beads/pull/113))
- Bump the codeql-action group across 1 directory with 2 updates ([#114](https://github.com/unbraind/pm-beads/pull/114))

## 2026.9.13 - 2026-09-13

### Other

- Certify pm CLI 2026.9.12 and the pm-ops 2026.9.11 auditor ([pm-beads-v36s](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-v36s.toon))

## 2026.9.11 - 2026-09-11

### Other

- Certify pm CLI 2026.9.10 and pick up the canonical auditor fixes the lockfile was holding back ([pm-beads-e7xw](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-e7xw.toon))

## 2026.9.9 - 2026-09-09

No changes.

## 2026.9.8 - 2026-09-08

### Security

- Consume the canonical attestation gate instead of carrying a copy of it ([pm-beads-mv6h](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-mv6h.toon))

## 2026.9.6 - 2026-09-06

### Other

- Pin the pm toolchain to 2026.9 and stop requiring a clock-stamped changelog control ([pm-beads-3cun](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-3cun.toon))

### Dependencies

- Bump @types/node from 26.4.0 to 26.4.1 ([#103](https://github.com/unbraind/pm-beads/pull/103))

## 2026.9.3 - 2026-09-03

### Security

- Resolve polynomial-redos and incomplete-sanitization code-scanning alerts by measurement ([pm-beads-3pk9](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-3pk9.toon))

## 2026.9.1 - 2026-09-01

### Closed

- Closed: Daily Release workflow is failing ([pm-beads-github-be8d2d927676-85](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-github-be8d2d927676-85.toon))
- Closed: Move the host CLI pin and its version-contract constant together so the bump can land ([pm-beads-vb7j](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-vb7j.toon))

## 2026.8.31 - 2026-08-31

### Fixed

- Remove the unused changelog verifier test import ([pm-beads-3uet](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-3uet.toon))
- Run the changelog date guard against same-day release suffixes ([pm-beads-7uxj](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-7uxj.toon))
- Rebase the changelog date verifier onto the current release workflow ([pm-beads-vuzd](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-vuzd.toon))
- CodeQL action updates split into mutually blocking pull requests ([pm-beads-1d0b](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-1d0b.toon))

### Closed

- Closed: Pin pm-changelog 2026.8.30 before the next release ([pm-beads-h8cp](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-h8cp.toon))

### Dependencies

- Bump @types/node from 26.2.0 to 26.4.0 ([#91](https://github.com/unbraind/pm-beads/pull/91))

## 2026.8.29 - 2026-08-29

### Fixed

- Prevent a failed provenance publish from silently falling back to an unattested publish ([pm-beads-y1gg](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-y1gg.toon))

## 2026.8.28 - 2026-08-28

### Fixed

- Release coverage gate is below 100 percent and omits executable tooling ([pm-beads-cjey](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-cjey.toon))
- Canonicalize complete workspace reads and adopt the current pm host contract ([pm-beads-1uz3](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-1uz3.toon))
- Keep beads export stdout as pure JSONL without host summary output ([pm-beads-y76h](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-y76h.toon))

### Other

- Finish attested publishing review backlog ([pm-beads-bxqr](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-bxqr.toon))
- Alert on daily release failure and require merge drivers in CI ([pm-beads-rgm0](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-rgm0.toon))
- Resolve CodeRabbit findings on PR 75 ([pm-beads-bfw8](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-bfw8.toon))
- Resolve PR 75 review thread and history drift on lajb ([pm-beads-1bgo](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-1bgo.toon))

### Closed

- Closed: The identity gate deadlocks the one remediation its own failure message prescribes ([pm-beads-a3xr](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-a3xr.toon))
- Closed: Remove absolute host paths and non-public identities from the entire reachable Git history ([pm-beads-lajb](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-lajb.toon))

### Dependencies

- Bump pm-ops from 2026.8.8 to 2026.8.10 ([#72](https://github.com/unbraind/pm-beads/pull/72))
- Bump pm-changelog from 2026.8.6 to 2026.8.12 ([#71](https://github.com/unbraind/pm-beads/pull/71))
- Bump @types/node from 26.1.2 to 26.2.0 ([#70](https://github.com/unbraind/pm-beads/pull/70))

## 2026.8.16 - 2026-08-16

### Fixed

- A truncated list-all answer is consumed as if it were complete ([pm-beads-vulo](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-vulo.toon))

## 2026.8.14 - 2026-08-14

### Fixed

- Declaring the pm CLI as a runtime dependency gives consumers a second nested copy whenever their host pin differs ([pm-beads-yk8k](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-yk8k.toon))

## 2026.8.10 - 2026-08-10

### Fixed

- Propagate the docstring gate entry guard fix ([pm-beads-sidy](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-sidy.toon))
- The mandatory docstring gate could skip its own scan and still exit zero ([pm-beads-cg9v](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-cg9v.toon))

### Other

- Adopt the canonical pm-ops docstring gate ([pm-beads-c7mx](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-c7mx.toon))

### Closed

- Closed: Fix daily release ordering so npm publish no longer races ahead of the protected main push ([pm-beads-kbnm](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-kbnm.toon))

## 2026.8.7 - 2026-08-07

### Other

- Gate CI on strict tracked pm project health ([pm-beads-bzpz](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-bzpz.toon))

## 2026.8.4 - 2026-08-04

### Fixed

- Route terminal-status transitions through pm close for pm-cli 2026.8.3 ([pm-beads-dgk3](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-dgk3.toon))

### Other

- Resolve pm-changelog to the release that derives release dates in UTC ([pm-beads-bjqg](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-bjqg.toon))

## 2026.8.3 - 2026-08-03

### Dependencies

- Bump pm-changelog from 2026.7.25 to 2026.7.29 ([#58](https://github.com/unbraind/pm-beads/pull/58))
- Bump @types/node from 26.1.1 to 26.1.2 ([#59](https://github.com/unbraind/pm-beads/pull/59))

## 2026.7.29 - 2026-07-29

### Added

- Enforce a real coverage gate by running tests against TypeScript sources ([pm-beads-wdyb](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/features/pm-beads-wdyb.toon))

### Other

- Adopt pm-cli 2026.7.29 ([pm-beads-foyv](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-foyv.toon))

## 2026.7.28 - 2026-07-28

### Removed

- Replace the dynamic SDK runtime import with a typed top-level import and remove all source any ([pm-beads-w143](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-w143.toon))

### Other

- Adopt pm-cli 2026.7.28 and cover the flag-declaration form the host never validates ([pm-beads-9scl](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-9scl.toon))

## 2026.7.27 - 2026-07-27

### Fixed

- beads validate and beads diff fail to register on pm-cli 2026.7.27 because each redeclares the host-owned --json global ([pm-beads-080q](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-080q.toon))

### Removed

- Adopt pm-cli 2026.7.26 typed authoring contracts and remove the any-cast defineExtension shim ([pm-beads-i8t0](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-i8t0.toon))

### Other

- Adopt typed SDK define builders for every registration ([pm-beads-c4rw](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-c4rw.toon))

## 2026.7.26 - 2026-07-26

### Other

- Enable governance duplicate-detection advisory mode and adopt pm-cli 2026.7.25 ([pm-beads-89ni](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-89ni.toon))

### Closed

- Closed: Documented install command fails: pm install github.com/unbraind/pm-beads cannot resolve an entry file ([pm-beads-00wh](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-00wh.toon))

### Dependencies

- Bump pm-changelog from 2026.7.24 to 2026.7.25 ([#48](https://github.com/unbraind/pm-beads/pull/48))

## 2026.7.25 - 2026-07-25

### Other

- Adopt --respect-item-release in changelog scripts and bump pm-changelog to 2026.7.24 ([pm-beads-anzm](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-anzm.toon))

### Closed

- Closed: pm item reads are capped at Node's 1 MiB spawnSync default, so a mature tracker fails with no diagnosis ([pm-beads-6a9l](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-6a9l.toon))

## 2026.7.23 - 2026-07-23

### Other

- Adopt pm field-aware merge driver for multi-agent branch-merge safety ([pm-beads-crk5](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-crk5.toon))

### Closed

- Closed: Merge-safety docs follow-up: clarify verify scope + pin pm-cli 2026.7.22 (Greptile P1/P2) ([pm-beads-fiq7](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-fiq7.toon))
- Closed: Recommend pm merge reconcile (2026.7.22) over raw history-repair in Multi-agent merge safety docs ([pm-beads-dlsd](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-dlsd.toon))

## 2026.7.22 - 2026-07-22

No changes.

## 2026.7.20 - 2026-07-20

### Dependencies

- Bump actions/setup-node from 6 to 7 ([#34](https://github.com/unbraind/pm-beads/pull/34))
- Bump @unbrained/pm-cli from 2026.7.11 to 2026.7.19 ([#35](https://github.com/unbraind/pm-beads/pull/35))
- Bump pm-changelog from 2026.7.11 to 2026.7.18 ([#36](https://github.com/unbraind/pm-beads/pull/36))

## 2026.7.19 - 2026-07-19

### Other

- Harden release bun-verify so registry-mirror lag cannot block the GitHub release ([pm-beads-87lb](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-87lb.toon))

## 2026.7.13 - 2026-07-13

### Dependencies

- Bump pm-changelog from 2026.7.10 to 2026.7.11 ([#33](https://github.com/unbraind/pm-beads/pull/33))
- Bump @unbrained/pm-cli from 2026.7.10 to 2026.7.11 ([#32](https://github.com/unbraind/pm-beads/pull/32))

## 2026.7.11 - 2026-07-11

### Added

- Full pm ecosystem production pass for pm-beads ([pm-beads-vxw7](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/features/pm-beads-vxw7.toon))

### Other

- Adopt current pm SDK, changelog, Node types, TypeScript 7, and checkout action ([pm-beads-8wev](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-8wev.toon))

## 2026.7.10 - 2026-07-10

No changes.

## 2026.7.6 - 2026-07-06

### Fixed

- Fix release CI ordering (publish-before-tag) ([pm-beads-j4up](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-j4up.toon))

### Other

- Align Node engine with pm CLI runtime ([pm-beads-7wd9](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-7wd9.toon))
- Regenerate CHANGELOG after pm close item ([pm-beads-tsu9](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-tsu9.toon))

## 2026.6.14 - 2026-06-14

No changes.

## 2026.6.13 - 2026-06-13

No changes.

## 2026.6.12 - 2026-06-12

### Added

- Hard import gate, history-consistent timestamps, first-class import/export contracts ([pm-beads-q3t0](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/features/pm-beads-q3t0.toon))

### Fixed

- beads validate --no-workspace is a silent no-op (runtime normalizes flag to workspace:false) ([pm-beads-u440](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-u440.toon))

### Other

- Align pm-beads with pm CLI 2026.6.12 release readiness ([pm-beads-pib4](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-pib4.toon))
- Restore pm CLI runtime dependency for pm-beads ([pm-beads-w7n9](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-w7n9.toon))

### Closed

- Closed: Promote pm beads validate to first-class command registration ([pm-beads-azv0](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-azv0.toon))

## 2026.6.10-1 - 2026-06-10

No changes.

## 2026.6.10 - 2026-06-09

No changes.

## 2026.6.9 - 2026-06-09

### Added

- Add beads diff for round-trip fidelity auditing ([pm-beads-tjrz](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/features/pm-beads-tjrz.toon))

## 2026.6.8 - 2026-06-08

### Other

- Full-cycle hardening wave: pm-beads ([pm-beads-n412](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-n412.toon))

## 2026.6.7 - 2026-06-07

### Added

- Preserve Beads planning fields across import and export ([pm-beads-t5s9](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/features/pm-beads-t5s9.toon))

### Other

- Harden release readiness checks ([pm-beads-xdzs](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-xdzs.toon))
- Align package dependencies to pm CLI/SDK 2026.6.6 ([pm-beads-j930](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/chores/pm-beads-j930.toon))

## 2026.6.5-1 - 2026-06-05

### Added

- beads validate does not detect dependency cycles ([pm-beads-27rw](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/features/pm-beads-27rw.toon))

## 2026.6.5 - 2026-06-05

No changes.

## 2026.6.4-1 - 2026-06-04

### Added

- preflight: fail-fast Beads-JSONL schema gate before import ([pm-beads-7mj4](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/features/pm-beads-7mj4.toon))

## 2026.6.4 - 2026-06-04

### Added

- Timestamp fidelity, workspace dep validation, and import/export row filters ([pm-beads-vv5z](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/features/pm-beads-vv5z.toon))

## 2026.6.3 - 2026-06-02

### Added

- Round-trip deepening: idempotent upsert import + beads validate ([pm-beads-qxdz](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/features/pm-beads-qxdz.toon))

### Other

- Unit tests for upsert key + validate; functional round-trip with real data ([pm-beads-1rmb](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-1rmb.toon))
- beads validate <file\> command (--json, nonzero exit on structural problems) ([pm-beads-dxnh](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-dxnh.toon))
- Idempotent import: --upsert keyed on bead_id marker ([pm-beads-vqsd](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-vqsd.toon))

## 2026.6.2 - 2026-06-02

### Added

- Add Beads JSONL exporter + id/dependency round-trip ([pm-beads-yd0o](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/features/pm-beads-yd0o.toon))

## 2026.6.1 - 2026-06-01

### Fixed

- Command handler threw plain Error (no exitCode) → runtime double-invocation ([pm-beads-itf1](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-itf1.toon))

## 2026.5.31 - 2026-05-31

No changes.

## 2026.5.30 - 2026-05-30

No changes.

## 2026.5.29 - 2026-05-29

### Added

- Hands-on functional test pass 2026-05-29 (real data) ([pm-beads-dt52](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/features/pm-beads-dt52.toon))

### Fixed

- beads import --dry-run silently ignored (still writes) ([pm-beads-nfpq](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-nfpq.toon))

### Other

- Production-readiness audit 2026-05-29 ([pm-beads-e6t2](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-e6t2.toon))
- Production-readiness audit 2026-05-28 ([pm-beads-xwv6](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-xwv6.toon))

### Closed

- Closed: beads import returns error object instead of throwing (exit 0 on failure + malformed file) ([pm-beads-w7ru](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/issues/pm-beads-w7ru.toon))

## 2026.5.28 - 2026-05-28

### Added

- Add publish retry + provenance fallback to release workflow ([pm-beads-rsp7](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-rsp7.toon))

## 2026.5.27 - 2026-05-27

### Added

- Add bun-install verification to release workflow ([pm-beads-cvk6](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-cvk6.toon))

## 2026.5.26 - 2026-05-26

### Fixed

- ci: fix release workflow step ordering ([pm-beads-jwwg](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-jwwg.toon))

### Other

- Release readiness hardening for pm-beads ([pm-beads-urtk](https://github.com/unbraind/pm-beads/blob/main/.agents/pm/tasks/pm-beads-urtk.toon))
