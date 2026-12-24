/**
 * Static reader of a test tree. Nothing is executed and no network is used.
 *
 * A file inside a test directory is expected to export one named entry point;
 * a harness that looks for that export silently runs zero checks when it is absent.
 */
import { readdir, readFile, realpath } from 'node:fs/promises';
import { join, extname, basename, dirname, resolve } from 'node:path';

export const DEFAULT_EXTS = Object.freeze(['.mjs', '.cjs', '.js', '.ts', '.mts', '.cts']);
export const DEFAULT_TEST_DIRS = Object.freeze(['test', 'tests', '__tests__', 'spec', '__spec__']);
export const DEFAULT_EXPORT = 'run';

/**
 * Contract kinds a test file can satisfy. A directory of tests is judged by the contract its
 * runner uses, never by a single name: node:test registers checks when the file is loaded and
 * needs no export at all, while a custom harness imports one named entry point.
 * - 'export': the file must export the named entry point (the default).
 * - 'register': a check is registered by a call, so the contract is a registration, not an export.
 */
export const DEFAULT_CONTRACT = 'export';

/** Registrations that make node:test run at least one check when the file is loaded. */
// A registration call is `test(`, `describe.each(table)(` , `it.runIf(cond)(` , `Deno.test(` — a name
// followed by any chain of modifier calls (`each`, `runIf`, `skip`, …) and then the registering call.
const REGISTER_RE = /(?:^|[^\w$.])(?:test|it|describe|suite|Deno\.test)(?:\s*\.\s*[A-Za-z_$][\w$]*)?(?:\s*\([^()]*\))?\s*(?:\.\s*[A-Za-z_$][\w$]*(?:\s*\([^()]*\))?)*\s*\(/;

/** True when the source registers a node:test check by calling a registration function. */
export function hasRegistration(source) {
  return REGISTER_RE.test(source);
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function listItems(source, re) {
  const out = [];
  for (const m of source.matchAll(re)) {
    for (const part of m[1].split(',')) {
      const t = part.trim();
      if (t) out.push(t);
    }
  }
  return out;
}

/**
 * True when the source exports `name` either as an ESM named export or as a CommonJS property.
 * `export default` does not satisfy a named export: a harness looking for a name does not find it.
 */
export function exportsName(source, name = DEFAULT_EXPORT) {
  const n = escapeRe(name);
  const direct = [
    new RegExp(String.raw`\bexport\s+(?:async\s+)?(?:function|class)\s+${n}\b`),
    new RegExp(String.raw`\bexport\s+(?:const|let|var)\s+${n}\b`),
    new RegExp(String.raw`\b(?:module\.)?exports\.${n}\s*=`),
    new RegExp(String.raw`\bmodule\.exports\s*=\s*(?:async\s+)?(?:function|class)\s+${n}\b`),
  ];
  if (direct.some((re) => re.test(source))) return true;
  for (const item of listItems(source, /\bexport\s*\{([^}]*)\}/g)) {
    const as = item.match(/^(\S+)\s+as\s+(\S+)$/);
    if (as ? as[2] === name : item === name) return true;
  }
  for (const item of listItems(source, /\bmodule\.exports\s*=\s*\{([^}]*)\}/g)) {
    if (item === name || item.startsWith(name + ':')) return true;
  }
  return false;
}

/**
 * Re-export forms that may point at another module: `export { run } from './x'`,
 * `export * from './x'`, `export * as run from './x'`. Either the named export is listed,
 * or the whole module is re-exported and the target must be followed to decide.
 * Returns the list of specifiers that a caller should follow for `name`.
 */
export function reexportSources(source, name = DEFAULT_EXPORT) {
  const out = [];
  const star = /\bexport\s*\*\s*(?:as\s+([A-Za-z_$][\w$]*))?\s*from\s*['"]([^'"]+)['"]/g;
  for (const m of source.matchAll(star)) {
    if (m[1]) {
      if (m[1] === name) out.push(m[2]);
    } else {
      out.push(m[2]);
    }
  }
  // named re-exports with `from` are read below; no listItems pass is needed for them
  const named = /\bexport\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g;
  for (const m of source.matchAll(named)) {
    for (const part of m[1].split(',')) {
      const t = part.trim();
      if (!t) continue;
      const as = t.match(/^(\S+)\s+as\s+(\S+)$/);
      const exported = as ? as[2] : t;
      if (exported === name) out.push(m[2]);
    }
  }
  return out;
}

/**
 * Walk `dir` and report every JS/TS file under a test directory that exports nothing named `exportName`.
 * `detail` names the missing export so the finding is actionable without re-reading the file.
 */
/**
 * True when `name` is reachable from `file` through a re-export specifier, at most `depth` hops.
 * Resolution is static and relative-only: a bare specifier is not followed (the tool reads one tree).
 */
async function exportReached(source, file, name, depth = 3) {
  if (depth <= 0) return false;
  const dir = dirname(file);
  for (const spec of reexportSources(source, name)) {
    if (!spec.startsWith('.')) continue;
    const candidate = resolve(dir, spec);
    const candidates = [candidate, candidate + '.mjs', candidate + '.js', candidate + '.cjs', candidate + '.ts', join(candidate, 'index.mjs'), join(candidate, 'index.js')];
    for (const target of candidates) {
      let text;
      try {
        text = await readFile(target, 'utf8');
      } catch {
        continue;
      }
      if (exportsName(text, name)) return true;
      if (await exportReached(text, target, name, depth - 1)) return true;
    }
  }
  return false;
}
/** A plain extension (`.ts`) matches the last path segment; `a.b`-style values match a full
 *  filename suffix, so a tree can be judged on its `*.test.ts` files only. */
export function matchesName(name, exts) {
  if (!Array.isArray(exts) || exts.length === 0) return false;
  return exts.some((e) => (e.indexOf('.', 1) === -1 ? extname(name) === e : name.endsWith(e)));
}

const globToRe = (glob) => {
  // A glob is a path fragment; `*` matches within one segment, `**` crosses segments.
  let out = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') { out += '.*'; i += 1; } else out += '[^/]*';
    } else if (c === '?') out += '[^/]';
    else out += escapeRe(c);
  }
  return new RegExp(`(?:^|/)${out}(?:/|$)`);
};

export function isIgnored(relPath, patterns) {
  return patterns.some((re) => re.test(relPath));
}

/** Compile user-supplied ignore globs. An empty list ignores nothing. */
export function compileIgnore(globs = []) {
  return globs.filter((g) => typeof g === 'string' && g.length > 0).map(globToRe);
}

export async function scan({ dir, exportName = DEFAULT_EXPORT, contract = DEFAULT_CONTRACT, exts = DEFAULT_EXTS, testDirs = DEFAULT_TEST_DIRS, ignore = [] }) {
  const findings = [];
  let scanned = 0;
  const visited = new Set();
  const ignoreRes = compileIgnore(ignore);
  const relOf = (p) => p.replaceAll('\\', '/').replace(/^\.\//, '');
  async function walk(path, inTestDir) {
    // A symlinked directory is not descended into: following it can leave the target tree (I-2)
    // and a link back to an ancestor recurses without bound (D-2). One real directory is visited once.
    let real;
    try {
      real = await realpath(path);
    } catch {
      return;
    }
    if (visited.has(real)) return;
    visited.add(real);
    let entries;
    try {
      entries = await readdir(path, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = join(path, entry.name);
      if (ignoreRes.length && isIgnored(relOf(full), ignoreRes)) continue;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        await walk(full, inTestDir || testDirs.includes(entry.name));
        continue;
      }
      if (!inTestDir || !matchesName(entry.name, exts)) continue;
      scanned += 1;
      let source;
      try {
        source = await readFile(full, 'utf8');
      } catch {
        continue;
      }
      const fileContract = contract === 'auto'
        ? (hasRegistration(source) ? 'register' : 'export')
        : contract;
      if (fileContract === 'register') {
        // node:test loads the file and registers checks by call. A file that loads and registers
        // nothing is the silent skip here; there is no entry point to export.
        if (!hasRegistration(source)) {
          findings.push({ kind: 'no-entry', path: full, detail: 'no check registered (node:test contract)' });
        }
        continue;
      }
      if (!exportsName(source, exportName)) {
        // S-1: a barrel re-export (`export { run } from './x'`, `export * from './x'`) is not
        // a fake export — the harness does find the name after following the import. Resolve
        // each specifier relative to the file and re-test; a target that cannot be read stays
        // a finding, never a silent pass.
        const elsewhere = await exportReached(source, full, exportName);
        if (!elsewhere) {
          findings.push({ kind: 'no-entry', path: full, detail: `no export named ${exportName}` });
        }
      }

    }
  }
  let dirExists = true;
  try {
    await readdir(dir);
  } catch {
    dirExists = false;
  }
  await walk(dir, testDirs.includes(basename(dir)));
  findings.sort((a, b) => a.path.localeCompare(b.path));
  return { scanned, findings, dirExists };
}
