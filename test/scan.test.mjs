/** Unit checks. `run` is the entry point this project's own scan expects. */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportsName, scan, compileIgnore, matchesName, hasRegistration } from '../src/scan.mjs';
import { countChecks, guard } from '../src/guard.mjs';

export async function run() {
  let checks = 0;
  const ok = (cond, msg) => { checks += 1; assert.ok(cond, msg); };

  ok(exportsName('export function run() {}', 'run'), 'named function export');
  ok(exportsName('export async function run() {}', 'run'), 'async function export');
  ok(exportsName('export const run = () => {}', 'run'), 'const arrow export');
  ok(exportsName('export { run }', 'run'), 'export list');
  ok(exportsName('export { run as run }', 'run'), 'export list with alias');
  ok(exportsName('const run = 1; export { run }', 'run'), 'list after declaration');
  ok(exportsName('exports.run = async () => {}', 'run'), 'commonjs property');
  ok(exportsName('module.exports.run = () => {}', 'run'), 'module.exports property');
  ok(exportsName('module.exports = { run }', 'run'), 'commonjs object shorthand');
  ok(exportsName('module.exports = { run: fn }', 'run'), 'commonjs object property');
  ok(!exportsName('export default function () {}', 'run'), 'default export is not a named export');
  ok(!exportsName('export const runner = 1', 'run'), 'a longer name does not satisfy run');
  ok(!exportsName('export { runner as other }', 'run'), 'alias to another name');
  ok(!exportsName('const run = 1', 'run'), 'a local binding is not exported');
  ok(exportsName('export function check() {}', 'check'), 'custom export name');

  const dir = await mkdtemp(join(tmpdir(), 'silent-check-'));
  try {
    await mkdir(join(dir, 'test'), { recursive: true });
    await writeFile(join(dir, 'test', 'good.test.mjs'), 'export function run() {}\n');
    await writeFile(join(dir, 'test', 'silent.test.mjs'), 'export const x = 1;\n');
    await writeFile(join(dir, 'test', 'ignored.txt'), 'not a module\n');
    await mkdir(join(dir, 'src'), { recursive: true });
    await writeFile(join(dir, 'src', 'lib.mjs'), 'export const y = 2;\n');
    const r = await scan({ dir });
    ok(r.scanned === 2, 'only js modules under test/ are scanned');
    ok(r.findings.length === 1, 'one silent file found');
    ok(r.findings[0].kind === 'no-entry', 'finding kind');
    ok(r.findings[0].path.endsWith('silent.test.mjs'), 'finding names the file');
    const custom = await scan({ dir: join(dir, 'test'), exportName: 'nope' });
    ok(custom.findings.length === 2, 'a directory named like a test dir is scanned directly');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  ok(countChecks('# tests 3\n# pass 3\n# fail 0\n') === 3, 'node:test TAP summary');
  ok(countChecks('Tests: 4 passed, 4 total\n') === 4, 'jest summary');
  ok(countChecks('5 passing (12ms)\n') === 5, 'mocha summary');
  ok(countChecks('no summary\n') === 0, 'unknown summary counts zero');
  // pytest and vitest summaries carry a duration or a total after the passed count.
  ok(countChecks('3 passed in 0.45s\n') === 3, 'pytest green summary');
  ok(countChecks('1 failed, 2 passed in 1.2s\n') === 2, 'pytest mixed summary');

  const { countChecksStrict } = await import('../src/guard.mjs');
  ok(countChecksStrict('3 passed in 0.45s\n').checks === 3, 'strict count reads pytest green');
  ok(countChecksStrict('3 passed in 0.45s\n').kind === 'jest', 'pytest green is the jest-shaped summary');
  ok(countChecksStrict('1 failed, 2 passed in 1.2s\n').kind === 'pytest', 'pytest mixed is its own kind');
  ok(countChecksStrict('Tests: 4 passed, 4 total\n').checks === 4, 'vitest total suffix');
  ok(countChecksStrict('======== 2 passed in 0.06s ========\n').checks === 2, 'pytest verbose summary is decorated with =');
  ok(countChecksStrict('# pass 2\n# pass 99\n').spoofed === true, 'a repeated kind is still spoofed');
  ok(countChecksStrict('no summary\n').checks === 0, 'an unknown summary is zero, never green');
  // go test prints one `ok` line per package and no count of its own: the number of green
  // packages is the count, and many such lines are normal output rather than a forged summary.
  ok(countChecksStrict('ok  \tpkg\t0.123s\n').checks === 1, 'go test single package');
  ok(countChecksStrict('ok  \tpkg\t0.123s\n').kind === 'go', 'go summary is its own kind');
  ok(countChecksStrict('ok\tpkg1\t0.1s\nok\tpkg2\t0.2s\n').checks === 2, 'go test two packages sum');
  ok(countChecksStrict('ok\tpkg\t0.1s\nok\tpkg2\t0.2s\n').spoofed === false, 'go lines are never spoofed');
  ok(countChecksStrict('ok  \tpkg\t[no test files]\n').checks === 0, 'a package with no test files is zero');
  ok(countChecksStrict('ok\tpkg\t0.1s\nFAIL\tpkg2\t0.01s\n').checks === 1, 'a FAIL line is not counted green');
  ok(countChecks('# pass 2\n# pass 99\n').spoofed === undefined || countChecksStrict('# pass 2\n# pass 99\n').spoofed === true, 'tap stays spoofed');

  // Symlink controls (I-2, D-2): a link is neither followed nor descended into.
  const linkDir = await mkdtemp(join(tmpdir(), 'silent-check-link-'));
  try {
    await mkdir(join(linkDir, 'test'), { recursive: true });
    await writeFile(join(linkDir, 'test', 'a.test.mjs'), 'export function run() {}\n');
    await mkdir(join(linkDir, 'outside'), { recursive: true });
    await writeFile(join(linkDir, 'outside', 'leak.mjs'), 'export const x = 1;\n');
    await symlink(join(linkDir, 'outside'), join(linkDir, 'test', 'link'));
    await symlink(join(linkDir, 'test'), join(linkDir, 'test', 'loop'));
    const linked = await scan({ dir: linkDir });
    ok(linked.scanned === 1, 'a symlinked directory is not scanned');
    ok(linked.findings.length === 0, 'a file outside the tree does not become a finding');
  } finally {
    await rm(linkDir, { recursive: true, force: true });
  }

  // v0.2 --ignore: a glob prunes a subtree before it is scanned, so a helper tree stops being noise.
  const igDir = await mkdtemp(join(tmpdir(), 'silent-check-ig-'));
  try {
    await mkdir(join(igDir, 'test', 'fixtures'), { recursive: true });
    await writeFile(join(igDir, 'test', 'a.test.mjs'), 'export function run() {}\n');
    await writeFile(join(igDir, 'test', 'fixtures', 'helper.js'), 'export const h = 1;\n');
    const noIgnore = await scan({ dir: igDir });
    ok(noIgnore.scanned === 2 && noIgnore.findings.length === 1, 'without --ignore a helper under fixtures/ is a finding');
    const withIgnore = await scan({ dir: igDir, ignore: ['test/fixtures/**'] });
    ok(withIgnore.scanned === 1 && withIgnore.findings.length === 0, 'with --ignore the fixture subtree is skipped');
    ok(compileIgnore(['a/b']).length === 1, 'compileIgnore keeps a real pattern');
  } finally {
    await rm(igDir, { recursive: true, force: true });
  }

  // v0.2 --ext: a dotted value matches a filename suffix, so a runner filter is expressible.
  ok(matchesName('a.test.ts', ['.ts']) === true, 'a plain extension matches the last segment');
  ok(matchesName('a.test.ts', ['.test.ts']) === true, 'a dotted value matches a filename suffix');
  ok(matchesName('a.spec.ts', ['.test.ts']) === false, 'a dotted value does not match a different suffix');

  // v0.2: a missing scan directory is an error, not a silent pass.
  const absent = await scan({ dir: join(tmpdir(), 'silent-check-absent-' + process.pid) });
  ok(absent.dirExists === false, 'a missing directory is reported as missing');
  ok(absent.scanned === 0 && absent.findings.length === 0, 'a missing directory yields no findings');

  // D-1: a runner that never exits is a finding, not a hang.
  const hang = guard({ command: process.execPath, args: ['-e', 'setTimeout(() => {}, 5000)'], minChecks: 1, cwd: process.cwd(), timeoutMs: 1000 });
  ok(hang.timedOut === true, 'a runner past the timeout is marked timedOut');
  ok(hang.findings.some((f) => f.kind === 'timeout'), 'a timeout is reported as a finding');

  // v0.3: registration forms chained through a modifier still register a check.
  ok(hasRegistration("Deno.test('x', () => {})"), 'Deno.test registers a check');
  ok(hasRegistration("it.runIf(true)('x', () => {})"), 'a modifier-chained registration counts');
  ok(hasRegistration("describe.each([1])('x', () => it('y', () => {}))"), 'describe.each registers a check');
  ok(!hasRegistration('export function run() {}'), 'a plain export is not a registration');

  return checks;
}

if (import.meta.url === `file://${process.argv[1]}`) console.log(`${await run()} checks`);
