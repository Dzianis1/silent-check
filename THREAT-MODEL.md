# Threat model — silent-check

Scope: the CLI at `bin/silent-check.mjs` and its two modules `src/scan.mjs`, `src/guard.mjs`.
Method: STRIDE over the data-flow diagram below. Each finding carries an ID, the STRIDE letter, the
attacker, the asset, the existing control (with file:line), and the residual risk. Trust boundaries are
marked `TB`.

## System under analysis

```
  TB1                          TB2                        TB3
  developer / CI  --args-->  silent-check  --reads--> test tree (untrusted input)
       |                         |  --spawns-->  test runner (child process)
       |                         |  --writes-->   stdout / JSON findings
       |                         +---------------> exit code 0 | 1 | 2
```

Assets ranked by what the tool exists to protect:

1. **Verdict integrity** — the exit code a CI gate reads (0 clean, 1 finding, 2 usage).
2. **Test-tree confidentiality** — repository content the tool parses but must not disclose.
3. **Child-process containment** — the runner the tool spawns.
4. **Maintainer reputation** — the project sees every line it prints.

## STRIDE findings

| ID | STRIDE | Threat | Existing control | Residual risk |
|---|---|---|---|---|
| S-1 | Spoofing | A test file re-exports the named entry point through a barrel (`export { run } from './x'`, `export * from './x'`) so the harness silently runs nothing while the file looks covered | `exportReached` follows reported specifiers up to 3 hops, relative paths only; `export { helper } from …` still fails because the name is checked, not just the presence of a barrel | **closed** — fixture `barrel-reexport`, `barrel-star` (exit 0) and `barrel-missing-name` (exit 1, `no-entry`) |
| T-1 | Tampering | Source tampering in the test tree changes the count `countChecks` sees | none — the tool reads the tree it is pointed at | **accepted** — the tool is not a sandbox; the tree is the input |
| T-3 | Tampering | A runner whose summary the patterns miss (pytest `N passed in Xs`, `go test ok pkg`) is read as zero checks | `PYTEST_PASS_RE` covers the mixed and decorated forms and `JEST_PASS_RE` the duration/total suffix; a mixed pytest line is its own kind, so a jest-shaped line beside it is `conflicting-summary` | **closed for the forms named, fail-closed elsewhere** — an unreadable summary is `zero-checks`, never green |
| T-4 | Tampering | `go test` reports packages, not checks, so its summary was read as zero checks and a green Go run looked silent | `GO_PKG_RE` counts per-package `ok` lines as its own `go` kind; many lines of that kind sum instead of being `spoofed-summary`, a `FAIL` line is never counted, and `[no test files]` stays zero | **closed for the forms named, fail-closed elsewhere** — the count is packages, and the exit code still carries the failure |
| T-2 | Tampering | A runner prints a fake summary line (`# pass 99`) to make a silent skip look green | `countChecksStrict` takes the last summary of one kind and reports `spoofed-summary` when a kind appears more than once, `conflicting-summary` when two kinds appear | **closed** — fixtures `spoofed-summary`, `conflicting-summary` (exit 1); the count is still a heuristic, README says so |
| R-1 | Repudiation | A green run leaves no record that the tool ran | exit code + stdout only, no journal | **accepted** — CI log is the record |
| I-1 | Info disclosure | `scan` echoes a path that reveals repository layout | `detail` names the missing export, path is printed verbatim | **accepted** — same repo tree the caller already has |
| I-2 | Info disclosure | A finding string could carry a file path outside the target tree | `walk` skips `entry.isSymbolicLink()` before descending or reading | **closed** — symlinked file or directory under `dir` is not read; probe: a link to a file outside the tree is not scanned |
| D-1 | Denial of service | A huge test tree or a runner that never exits stalls CI | `guard` passes `timeout: timeoutMs` (default `DEFAULT_TIMEOUT_MS` = 60000) to `spawnSync`; a hit is a `timeout` finding, not a pass | **closed** — `ETIMEDOUT` is detected and reported; fixture `timeout-runner` covers it |
| D-2 | DoS | Symlink loop under `dir` recurses until stack/heap limit | `walk` keeps a `visited` set of `realpath` results and skips symlinks | **closed** — a loop back to an ancestor is visited once; probe: `scanned` stays 1 with a loop present |
| E-1 | Elevation | `guard -- <cmd>` spawns an arbitrary command | `spawnSync` executes exactly what the caller passes after `--` | **by design** — caller chose the command; not a vulnerability |
| E-2 | Elevation | `--min-checks` or `--export` injected from an untrusted config | `parse` rejects non-finite or negative `--min-checks` with exit 2 | **closed** — `--min-checks` validated at `bin/silent-check.mjs` |

## Cross-cutting: the silent-skip class itself

The tool's own premise is a threat to any CI that trusts it: `guard` only reads a count, and a count of
one is not a check. The exit contract is the control — see `README.md`. Every entry that was open on 20.12 is now closed:
S-1 and T-2 by the re-export follower and the last-summary rule, D-1, D-2 and I-2 by the timeout and symlink
controls. What stays accepted is by design (T-1, R-1, I-1, E-1) or a known limit of a static reader.

## What would refute this model

- A test tree that makes `scan` return a path outside `dir` — refutes I-2's closed claim.
- A `guard` invocation that hangs past its timeout with `timeout` set on `spawnSync` — refutes D-1.
- A symlink loop that makes `walk` visit one directory twice — refutes D-2.
- A test file whose `export * from './x'` reaches a module with no `run` — refutes S-1's *closed* label:
  the follower would report no finding where the harness runs zero checks.
- Two summary lines of the same kind in one runner output that the tool reports as green — refutes T-2's
  *closed* label (`spoofed-summary` absent).

## Out of scope

Network exfiltration (the tool makes no network call), credential handling (none), and the cryptographic
provenance of fixture files. No cloud or Kubernetes surface exists: the tool has no deployment beyond
the npm package and the CI runner it is called from.
