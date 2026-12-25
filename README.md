# silent-check

A test gate that prints green is not a test gate that ran. silent-check reports the two ways a
JavaScript/TypeScript test suite goes silently empty: a test file the harness never exports in, and a
runner that exits 0 having performed no checks.

It is a static reader. It does not execute your tests, installs no dependencies, and phone home is
not a feature it has.

## Usage

```console
$ npx silent-check scan test
no-entry    test/fixture.mjs  (no export named run)
2 file(s) scanned, 1 finding(s)

$ npx silent-check scan . --export run --json
$ npx silent-check scan packages --contract auto --ignore '**/fixtures/**,**/build/**'
$ npx silent-check guard -- npm test

$ npx silent-check guard --timeout 300000 -- npm test
```

Exit 0 means no finding. Exit 1 means a finding. Exit 2 means the tool was called wrongly — an
unknown flag, a bad flag value, or a scan directory that does not exist. A mistyped path is an
error, not a clean scan of zero files.

### `scan [dir]`

Every `.mjs`, `.cjs`, `.js`, `.ts`, `.mts`, `.cts` file under a test directory (`test`, `tests`,
`__tests__`, `spec`, `__spec__` by default) must export one named entry point, `run` unless `--export`
says otherwise. A file that does not is reported as `no-entry`. `export default` does not satisfy a
named export, because a harness looking for a name does not find it.

Exports are read statically: `export function run`, `export async function run`, `export const run`,
`export { run }`, `exports.run = …`, `module.exports.run = …`, `module.exports = { run }`.

`--contract` picks what a test file is checked against:

- `export` (default) — the file must export the named entry point.
- `register` — a check is registered by a call, so the file must call `test`/`it`/`describe`/`suite`;
  the `node:test` runner needs no export at all. A file that loads and registers nothing is `no-entry`.
- `auto` — per file: a file that registers a check is judged by `register`, the rest by `export`.

`export` stays the default because it is the contract this tool's own harness uses; a `node:test`
tree needs `--contract auto`. Without the flag you get one `no-entry` per test file.

`--ignore` takes comma-separated globs matched against the path relative to the scanned directory
(and against the `test/`-relative path), and prunes a matching subtree before it is read. `*` matches
within one path segment, `**` crosses segments. A fixture directory, a vendored tree, or a build
output is noise the tool cannot judge, so it is excluded rather than reported.

### `guard -- <command...>`

Runs the command and counts the checks its summary reports (`# pass N` and `ℹ pass N` from
node:test, `N passed` from jest and vitest, `N passing` from mocha, and pytest's
`[N failed, ]M passed in X.XXs` — bare or decorated with `====`). If the command exits 0 with fewer checks than `--min-checks`
(default 1), the finding is `zero-checks`. When the runner exits non-zero, silent-check passes that exit
code through and reports no finding of its own: a red runner is not a silent one.

The count is a heuristic read from summary lines. A runner whose summary this pattern does not
recognise is reported as zero checks, never as green.

## Fixtures

`fixtures/<case>/expect.json` states the exit code and finding kinds the CLI must return for that case,
and `node scripts/self-gate.mjs` runs every fixture plus a scan of this repository's own `test/`. A
fixture without an expectation fails the gate, so a new case cannot enter unjudged.

Fixtures and `scripts/` are repository-only: they are not in the npm package, so `npm test` there
needs a clone. The published package carries `bin/`, `src/`, this README, `THREAT-MODEL.md` and the
two licences.

## Limits

Not a test runner, not a coverage tool, not a linter. It follows relative re-exports up to three hops
(`export { run } from './x'`, `export * from './x'`), does not evaluate TypeScript, and does not know
your runner's output format beyond the summary lines above. A runner that prints two summary lines of
the same kind is reported as `spoofed-summary`, never summed, and two kinds in one output as
`conflicting-summary`. Python and Go tree scans are out of scope: pytest's summary line is
guarded and the tree scan of a Python project is not; `go test`'s per-package `ok` line is guarded,
counts packages rather than individual checks, and a package with `[no test files]` is zero checks.

**Single-file analysis, no cross-file resolution.** A test file whose `describe`/`it` calls live in a
sibling helper — a table-driven factory such as `defineCoverageCases('config')` — is reported as
`no-entry` under `--contract auto` or `register`, because the registrations are not in the file that
is scanned. This is the known false positive of the static contract: name the factory's output in the
same file, or add the helper to `--ignore`, or judge that tree with `--contract export` and an
`--export` name the factory does satisfy.

Measured on a real monorepo (vitest, read-only): `scan .` reported 1166 `no-entry` under the default
`export` contract; `scan packages --contract auto` reported 59, of which ~30 are non-test helpers
and fixtures, 7 are the cross-file factory case above, and the rest are vendored build trees. Zero
`zero-checks`, `spoofed-summary`, `conflicting-summary` or `timeout` findings.

The narrowing that matters is what a runner filter does: `scan packages --contract auto
--ext '.test.ts,.spec.ts'` scanned 658 files and reported 7 findings, and all 7 are the
`defineCoverageCases` factory above. Judge a tree on the files your runner actually executes
(`--ext` for a filename suffix, `--ignore` for a subtree), never on the directory name.

### Preset for a vitest or jest monorepo

Judge the files the runner executes, and nothing else:

```console
$ npx silent-check scan packages --contract auto \
    --ext '.test.ts,.spec.ts,.test.tsx,.spec.tsx' \
    --ignore '**/fixtures/**,**/build/**,**/node_modules/**,**/__snapshots__/**'
```

`--ext` is the runner filter (`*.test.*` files); `--ignore` removes trees the tool cannot judge.
Neither is applied by default, so the same tree always gives the same answer for the same flags.

### Non-goal: an autonomous `node:assert` script

A script that imports `node:assert` and calls `assert.equal(...)` at top level exits 0 and prints no
summary. `guard` reports it as `zero-checks`, and `scan` reports it as `no-entry`. That is deliberate:
at run time, without a summary, `guard` cannot tell `node empty.js` from `node entry.test.js`, so it
stays fail-closed. Documenting the boundary beats loosening the gate for one exception.

There is no `assert` contract yet: wrap the script in `test()`/`describe()`, or keep its directory out of
the scan. Run `guard` on the runner's own summary, never on a bare `node` invocation.

## Field notes: measured on real repositories

Shallow clones, `--contract auto`, `--ext '.test.js,.spec.js,.test.ts,.spec.ts,.test.mjs,.spec.mjs'`.

| repository | files scanned | findings | what the findings are |
|---|---|---|---|
| axios/axios | 142 | 2 | `tests/**/formBodyLength*.test.js`: two lines that import a helper and call it |
| expressjs/express | 0 | 0 | its tests are `test/*.js` with no `.test` in the name, so no file matches |
| iamkun/dayjs | 94 | 0 | — |

The two axios findings are not bugs and not false positives: the file registers its checks inside the
imported `formBodyLengthCases.js`, and without cross-file resolution a delegated test and an empty one
look the same. silent-check reports what it can prove from one file and stops there. The same reason
behind `guard`'s fail-closed `zero-checks` on a bare `node:assert` script: an unreadable summary is a
finding, never a green verdict.

What this does not show: it is not a survey of the JavaScript ecosystem. Three repositories, one
afternoon, no claim beyond the table.

## Threat model

`THREAT-MODEL.md` carries the STRIDE pass over the CLI: the trust boundaries feeding `scan` and
`guard`, the closed entries (re-export follow, summary-line spoofing, symlink walk, runner timeout),
the accepted ones (tree is untrusted input, CI log is the record), and what would refute each.

## Licence

MIT. See `LICENSE`.
