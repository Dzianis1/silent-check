# Changelog

## 0.3.0

`go test` prints no count of its own, so the guard read a green Go run as zero checks.

- `guard` counts `go test`'s per-package `ok` lines: `ok  \tpkg\t0.123s`, `ok\tpkg\t(cached)`.
  One green package is one check; a multi-package run (`go test ./...` prints one such line per
  package) sums instead of being flagged `spoofed-summary`, since many lines of one kind are
  normal Go output and not a forged second summary.
- `go test` is its own kind (`go`), so a Go summary beside a TAP or jest summary is
  `conflicting-summary`. A `FAIL` line is never counted green, and a package reported with
  `[no test files]` is zero checks — the exit code is not 0 there either.
- `fixtures/go-ok-single`, `fixtures/go-ok-two-packages` and `fixtures/go-no-test-files` cover
  the three forms; the self-gate runs 20 fixtures and the unit suite 56 checks.

## 0.2.1

A runner guard that read only an exact-line summary called pytest zero checks.

- `guard` counts pytest's summary: `3 passed in 0.45s`, `1 failed, 2 passed in 1.2s`, and the
  verbose form decorated with `=` (`==== 2 passed in 0.06s ====`). A jest/vitest line carrying
  a total or a duration (`Tests: 4 passed, 4 total`) is read too. Before this, a green pytest run
  exited 0 with `checks 0` and was reported as `zero-checks`.
- A mixed pytest line is its own kind (`pytest`), so a jest-shaped and a pytest-shaped summary in
  one output is `conflicting-summary`; a bare `N passed in Xs` line is jest-shaped, which is the
  same shape as jest's own. Both readings are fail-closed: a repeated kind is `spoofed-summary`,
  an unknown summary stays zero.
- `fixtures/pytest-summary`, `fixtures/pytest-mixed-summary` and `fixtures/pytest-verbose-summary`
  cover the three forms; the self-gate runs 17 fixtures and the unit suite 49 checks.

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
