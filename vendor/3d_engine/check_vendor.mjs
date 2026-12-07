// Verify a vendored copy of the engine (its src files and kits/) against the manifest in its VERSION.json:
//   node scripts/check_vendor.mjs <game repo path | vendored folder> [folder=vendor/3d_engine]
// Exit 0 when every file matches its sha256 and nothing was added or removed; 1 with the list of problems otherwise.
// vendor.mjs copies this file into the vendored folder too, so a game's own tests can run it without this repo:
//   import { checkVendor } from '../vendor/3d_engine/check_vendor.mjs';
//   assert.deepEqual(checkVendor(new URL('../vendor/3d_engine/', import.meta.url)).problems, []);
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const VENDOR = {
  folder: 'vendor/3d_engine', // default place in a game repo
  manifest: 'VERSION.json', // holds {engine, version, commit, branch, dirty, kits, kitsLeftOut, files: {path: sha256}}; not listed in itself
};

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/** Every file under dir, as sorted posix paths relative to it. */
export function listFiles(dir) {
  const out = [];
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else out.push(relative(dir, p).split(sep).join('/')); } };
  walk(dir);
  return out.sort();
}

/** Check a vendored folder (path or file URL). Returns {ok, problems: [string], version, commit, kits, kitsLeftOut}.
 * kits / kitsLeftOut (0.11.0+) must account for every kits/<name>/ folder in the manifest; left-out kits are stubs. */
export function checkVendor(dir) {
  dir = typeof dir === 'string' ? dir : fileURLToPath(dir);
  const mf = join(dir, VENDOR.manifest);
  if (!existsSync(mf)) return { ok: false, problems: [`no ${VENDOR.manifest} in ${dir}`] };
  let v; try { v = JSON.parse(readFileSync(mf, 'utf8')); } catch (e) { return { ok: false, problems: [`${VENDOR.manifest} is not JSON: ${e.message}`] }; }
  if (!v.files || typeof v.files !== 'object') return { ok: false, problems: [`${VENDOR.manifest} has no files manifest (vendored before 0.2.0? re-vendor)`] };
  const problems = [], have = new Set(listFiles(dir).filter((f) => f !== VENDOR.manifest));
  for (const [f, hash] of Object.entries(v.files)) {
    if (!have.has(f)) { problems.push(`missing: ${f}`); continue; }
    have.delete(f);
    if (sha256(readFileSync(join(dir, f))) !== hash) problems.push(`changed: ${f}`);
  }
  for (const f of have) problems.push(`not in the manifest: ${f}`);
  if (v.kits !== undefined) {
    const listed = [...(v.kits || []), ...(v.kitsLeftOut || [])];
    const folders = new Set(Object.keys(v.files).filter((f) => f.startsWith('kits/')).map((f) => f.split('/')[1]));
    for (const k of folders) if (!listed.includes(k)) problems.push(`kit not in ${VENDOR.manifest} kits: ${k}`);
    for (const k of listed) if (!folders.has(k)) problems.push(`kit has no files: ${k}`);
  }
  return { ok: problems.length === 0, problems, version: v.version, commit: v.commit, kits: v.kits, kitsLeftOut: v.kitsLeftOut };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [target, folder = VENDOR.folder] = process.argv.slice(2);
  if (!target) { console.error('usage: node check_vendor.mjs <game repo path | vendored folder> [folder]'); process.exit(2); }
  const dir = existsSync(join(target, VENDOR.manifest)) ? target : join(target, folder); // the folder itself, or a game repo
  const r = checkVendor(resolve(dir));
  if (r.ok) console.log(`vendor ok: 3d_engine ${r.version} @ ${String(r.commit).slice(0, 7)} (${dir})${r.kits ? `, kits: ${r.kits.join(', ')}` : ''}`);
  else { console.error(`vendor drift in ${dir}:\n  ${r.problems.join('\n  ')}\nRe-vendor from the engine (node scripts/vendor.mjs <game repo>) instead of editing the copy.`); process.exit(1); }
}
