/**
 * The project's own gate: every fixture declares the exit code and the finding kinds the CLI must return.
 * A fixture without an expectation is a failure, so a new case cannot enter unjudged.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin', 'silent-check.mjs');

const fixtures = (await readdir(join(root, 'fixtures'), { withFileTypes: true }))
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();

let failures = 0;
for (const name of fixtures) {
  const dir = join(root, 'fixtures', name);
  let expect;
  try {
    expect = JSON.parse(await readFile(join(dir, 'expect.json'), 'utf8'));
  } catch {
    console.log(`FAIL ${name}: expect.json is missing or unreadable`);
    failures += 1;
    continue;
  }
  const args = [...expect.args];
  const sep = args.indexOf('--');
  if (sep === -1) args.push('--json');
  else args.splice(sep, 0, '--json');
  const r = spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
  let out;
  try {
    out = JSON.parse(r.stdout);
  } catch {
    console.log(`FAIL ${name}: output is not JSON (exit ${r.status}): ${r.stdout.trim()} ${r.stderr.trim()}`);
    failures += 1;
    continue;
  }
  const kinds = out.findings.map((f) => f.kind).sort();
  const wantKinds = [...expect.kinds].sort();
  const good = r.status === expect.exit && JSON.stringify(kinds) === JSON.stringify(wantKinds);
  if (good) console.log(`ok   ${name}: exit ${r.status}, kinds [${kinds.join(', ')}]`);
  else {
    console.log(`FAIL ${name}: exit ${r.status} (want ${expect.exit}), kinds [${kinds.join(', ')}] (want [${wantKinds.join(', ')}])`);
    failures += 1;
  }
}

const own = spawnSync(process.execPath, [cli, 'scan', join(root, 'test'), '--export', 'run', '--json'], { cwd: root, encoding: 'utf8' });
let ownOut = null;
try {
  ownOut = JSON.parse(own.stdout);
} catch {
  ownOut = null;
}
if (own.status === 0 && ownOut && ownOut.findings.length === 0 && ownOut.scanned > 0) {
  console.log(`ok   own: ${ownOut.scanned} file(s) under test/ export run`);
} else {
  console.log(`FAIL own: exit ${own.status}, ${own.stdout.trim()} ${own.stderr.trim()}`);
  failures += 1;
}

console.log(`self-gate: ${fixtures.length + 1} case(s), ${failures} failure(s)`);
process.exitCode = failures ? 1 : 0;
