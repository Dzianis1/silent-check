# Changelog

## 0.2.0

A scan directory that does not exist is now an error, not a clean scan of zero files.

- `scan` on a missing directory exits 2 with `silent-check: scan directory <path> does not exist`
  (`--json` adds an error envelope). A mistyped `scan tests` used to print `0 file(s) scanned,
  0 finding(s)` and exit 0 — the scanner itself was the silent pass.
- `--ignore 'glob,glob'` prunes matching subtrees before reading them; `*` matches one path
  segment, `**` crosses segments. No ignore rules are applied by default.
- `--ext` matches a filename suffix, so `.test.ts` selects `a.test.ts` (previously only the last
  extension segment matched).
- `fixtures/ignore-noise` and `fixtures/missing-dir` cover the two new paths; the self-gate runs 14
  fixtures, the unit suite 36 checks.

## 0.1.0

- `scan [dir]`: a test file must export a named entry point (default `run`); `--contract
  export|register|auto`, `--export NAME`, `--test-dir`, `--min-checks`.
- `guard -- <command>`: a runner that exits 0 with fewer checks than `--min-checks` is `zero-checks`;
  `--timeout MS` reports the runner that never returns.
- Findings: `no-entry`, `zero-checks`, `spoofed-summary`, `conflicting-summary`, `timeout`.
- `--json` output, 11 fixtures, self-gate, MIT licence.
