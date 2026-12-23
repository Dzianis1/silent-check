#!/usr/bin/env node
/** CLI: `silent-check scan <dir>` and `silent-check guard -- <command...>`. Exit 0 clean, 1 findings, 2 usage. */
import { scan, DEFAULT_EXTS, DEFAULT_TEST_DIRS, DEFAULT_EXPORT, DEFAULT_CONTRACT } from '../src/scan.mjs';
import { guard, DEFAULT_TIMEOUT_MS } from '../src/guard.mjs';

const USAGE = [
  'usage:',
  '  silent-check scan [dir] [--export <name>] [--contract export|register|auto] [--ext .mjs,.ts] [--test-dir test,tests] [--ignore pattern,pattern] [--json]',
  '  silent-check guard [--min-checks N] [--timeout MS] [--json] -- <command...>',
].join('\n');

function parse(argv) {
  const opts = { json: false, exportName: DEFAULT_EXPORT, contract: DEFAULT_CONTRACT, exts: [...DEFAULT_EXTS], testDirs: [...DEFAULT_TEST_DIRS], ignore: [], minChecks: 1, timeoutMs: DEFAULT_TIMEOUT_MS };
  const pos = [];
  let cmdArgs = null;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--') { cmdArgs = argv.slice(i + 1); break; }
    if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--export') opts.exportName = argv[++i];
    else if (a === '--contract') opts.contract = argv[++i];
    else if (a === '--ext') opts.exts = argv[++i].split(',').map((s) => (s.startsWith('.') ? s : '.' + s));
    else if (a === '--test-dir') opts.testDirs = argv[++i].split(',');
    else if (a === '--ignore') opts.ignore = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--min-checks') opts.minChecks = Number(argv[++i]);
    else if (a === '--timeout') opts.timeoutMs = Number(argv[++i]);
    else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
    else pos.push(a);
  }
  if (!['export', 'register', 'auto'].includes(opts.contract)) throw new Error('--contract wants export, register or auto');
  if (!Number.isFinite(opts.minChecks) || opts.minChecks < 0) throw new Error('--min-checks wants a non-negative number');
  if (!Number.isFinite(opts.timeoutMs) || opts.timeoutMs <= 0) throw new Error('--timeout wants a positive number of milliseconds');
  return { opts, pos, cmdArgs };
}

function printFindings(findings, json) {
  for (const f of findings) console.log(`${f.kind.padEnd(11)} ${f.path}  (${f.detail})`);
  if (json) console.log(JSON.stringify(findings, null, 2));
}

async function main(argv) {
  let parsed;
  try {
    parsed = parse(argv);
  } catch (err) {
    console.error(`silent-check: ${err.message}`);
    console.error(USAGE);
    return 2;
  }
  const { opts, pos, cmdArgs } = parsed;
  const command = pos[0];
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }
  if (!command) {
    console.error('silent-check: a command is required');
    console.error(USAGE);
    return 2;
  }

  if (command === 'scan') {
    const dir = pos[1] ?? '.';
    const r = await scan({ dir, exportName: opts.exportName, contract: opts.contract, exts: opts.exts, testDirs: opts.testDirs, ignore: opts.ignore });
    if (!r.dirExists) {
      if (opts.json) console.log(JSON.stringify({ tool: 'silent-check', command: 'scan', dir, contract: opts.contract, error: 'scan directory does not exist', scanned: 0, findings: [] }, null, 2));
      console.error(`silent-check: scan directory ${dir} does not exist`);
      return 2;
    }
    if (opts.json) console.log(JSON.stringify({ tool: 'silent-check', command: 'scan', dir, contract: opts.contract, scanned: r.scanned, findings: r.findings }, null, 2));
    else {
      printFindings(r.findings, false);
      console.log(`${r.scanned} file(s) scanned, ${r.findings.length} finding(s)`);
    }
    return r.findings.length ? 1 : 0;
  }

  if (command === 'guard') {
    if (!cmdArgs || cmdArgs.length === 0) {
      console.error('silent-check: guard needs a command after --');
      console.error(USAGE);
      return 2;
    }
    const [bin, ...args] = cmdArgs;
    const r = guard({ command: bin, args, minChecks: opts.minChecks, timeoutMs: opts.timeoutMs, cwd: process.cwd() });
    const findings = r.findings;
    if (opts.json) console.log(JSON.stringify({ tool: 'silent-check', command: 'guard', exit: r.exit, checks: r.checks, findings }, null, 2));
    else {
      printFindings(findings, false);
      console.log(`runner exited ${r.exit}, ${r.checks} check(s) counted, ${findings.length} finding(s)`);
    }
    if (findings.length) return 1;
    return r.exit;
  }

  console.error(`silent-check: unknown command ${command}`);
  console.error(USAGE);
  return 2;
}

process.exitCode = await main(process.argv.slice(2));
