/**
 * Runner guard: a command that exits 0 while its summary reports zero checks is a silent skip.
 *
 * The count is read from the runner's own summary lines. It is a heuristic and the README says so:
 * a runner whose summary this pattern does not recognise is reported as zero checks, never as green.
 */
import { spawnSync } from 'node:child_process';

/** Default wall-clock cap on the guarded runner. A hang is a finding, never a silent pass. */
export const DEFAULT_TIMEOUT_MS = 60000;

const COUNT_RE = /(?:^|\s)(\d+)\s+(?:passing|passed)\b|#\s*pass\s+(\d+)|^\s*(?:ℹ|i)\s*pass\s+(\d+)\s*$/gm;

/** Summary lines grouped by kind: TAP `# pass N`, jest/vitest `N passed`, mocha `N passing`. */
const TAP_PASS_RE = /^#\s*pass\s+(\d+)\s*$/gm;
/* A jest/vitest summary line carries the total and a duration: `Tests: 4 passed, 4 total`,
 * `3 passed in 0.45s`, and pytest decorates its summary with `=`: `===== 2 passed in 0.06s =====`.
 * The old exact-line pattern saw none of these and reported zero checks. */
const JEST_PASS_RE = /^[\s=]*(?:Tests:\s*)?(\d+)\s+passed\b[^\n]*$/gm;
/* pytest with any preceding counters: `1 failed, 2 passed in 1.20s`, `1 failed, 2 errors, 3 passed`.
 * A bare `3 passed in 0.45s` is matched by JEST_PASS_RE, so a pytest run contributes kind `jest`.
 * A red pytest summary is zero-counted on purpose: the exit code carries the failure, and the
 * count only decides whether a green exit ran at least `minChecks`. */
const PYTEST_PASS_RE = /^[\s=]*(?:\d+\s+(?:failed|error|errors|skipped|deselected|xfailed),?\s*)+(\d+)\s+passed\b[^\n]*$/gm;
const MOCHA_PASS_RE = /^\s*(\d+)\s+passing\s*(?:\([^)]*\))?\s*$/gm;
/* `go test ./...` prints one line per package: `ok  \tgithub.com/x/y\t0.123s` and, for a package
 * with no test files, `ok  \tgithub.com/x/y\t[no test files]`. Go does not print a number, so the
 * count is the number of `ok` lines — one package reported green is one check that ran. A `FAIL`
 * line is not counted: the exit code is non-zero there and the guard passes it through. */
const GO_PKG_RE = /^ok\s+\S+\s+(?:[0-9.]+s|\(cached\))\s*$/gm;

/* One matching line is one package reported green, so the count is the number of lines.
 * `go test` prints no number of its own, unlike TAP/jest/pytest/mocha. */
function goPkgs(output) {
  const n = [...output.matchAll(GO_PKG_RE)].length;
  return { total: n, n };
}
/** node:test's spec reporter: `ℹ pass 12`. Same shape as TAP `# pass 12`, different sigil. */
const NODE_SPEC_PASS_RE = /^\s*(?:ℹ|i)\s*pass\s+(\d+)\s*$/gm;

function sumAll(output, re) {
  let total = 0;
  let n = 0;
  for (const m of output.matchAll(re)) { total += Number(m[1]); n += 1; }
  return { total, n };
}

/**
 * T-2: count the checks from the runner's *last* summary block, not from the sum of every
 * matching line. A runner emits at most one summary per kind; a second `# pass 99` after a
 * genuine `# pass 2` is either a second run or a forgery, and summing both turns a silent
 * skip into a green one. Conflicting kinds (TAP and jest in one output) are a finding too:
 * the tool cannot tell which the runner actually reported, so it reports the disagreement.
 */
export function countChecksStrict(output) {
  const kinds = [
    { name: 'tap', re: TAP_PASS_RE, sums: sumAll(output, TAP_PASS_RE) },
    { name: 'jest', re: JEST_PASS_RE, sums: sumAll(output, JEST_PASS_RE) },
    { name: 'pytest', re: PYTEST_PASS_RE, sums: sumAll(output, PYTEST_PASS_RE) },
    { name: 'mocha', re: MOCHA_PASS_RE, sums: sumAll(output, MOCHA_PASS_RE) },
    { name: 'node-spec', re: NODE_SPEC_PASS_RE, sums: sumAll(output, NODE_SPEC_PASS_RE) },
    { name: 'go', re: GO_PKG_RE, sums: goPkgs(output) },
  ];
  const present = kinds.filter((k) => k.sums.n > 0);
  if (present.length === 0) return { checks: 0, kind: null, spoofed: false, conflict: false };
  /* `go test ./...` prints one `ok` line per package, so many lines of one kind are the runner's
   * normal output, not a forged second summary: that kind sums instead of being flagged spoofed.
   * Per-line counting stays for TAP/jest/mocha/node-spec, whose summary is one line per run. */
  const multi = present.filter((k) => k.sums.n > 1);
  const spoofed = multi.some((k) => k.name !== 'go');
  if (spoofed) return { checks: present[0].sums.total, kind: null, spoofed: true, conflict: false };
  if (present.length > 1) return { checks: present[0].sums.total, kind: null, spoofed: false, conflict: true };
  const only = present[0];
  if (only.name === 'go') return { checks: only.sums.total, kind: 'go', spoofed: false, conflict: false };
  const matches = [...output.matchAll(only.re)];
  return { checks: Number(matches[matches.length - 1][1]), kind: only.name, spoofed: false, conflict: false };
}

/** Sum of check counts found in a runner summary (node:test TAP, jest/vitest, mocha). */
export function countChecks(output) {
  let total = 0;
  for (const m of output.matchAll(COUNT_RE)) total += Number(m[1] ?? m[2] ?? m[3]);
  return total;
}

/**
 * Run `command` with `args` and judge its exit code against the number of checks it reported.
 * `findings` is non-empty only for the silent-skip case: exit 0 with fewer checks than `minChecks`.
 */
export function guard({ command, args = [], minChecks = 1, cwd, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: timeoutMs });
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  const timedOut = Boolean(r.error && r.error.code === 'ETIMEDOUT');
  const exit = r.status ?? (r.error ? 127 : 1);
  const strict = countChecksStrict(output);
  const checks = strict.checks;
  const findings = [];
  if (timedOut) {
    findings.push({ kind: 'timeout', path: command, detail: `no exit within ${timeoutMs} ms` });
  } else if (strict.spoofed) {
    findings.push({ kind: 'spoofed-summary', path: command, detail: 'runner printed more than one summary line for the same kind' });
  } else if (strict.conflict) {
    findings.push({ kind: 'conflicting-summary', path: command, detail: 'runner printed summaries of more than one kind' });
  } else if (exit === 0 && checks < minChecks) {
    findings.push({ kind: 'zero-checks', path: command, detail: `exited 0 after ${checks} check(s), at least ${minChecks} expected` });
  }
  return { exit, checks, findings, output, timedOut };
}
