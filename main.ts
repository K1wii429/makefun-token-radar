// Token Launch Radar entrypoint (Node 22, standard library only).
//
// Reads the sealed DefiLlama snapshot (--input <file|dir>, default /input), scores every rankable
// pre-token protocol via lib/model.ts (radar-2), validates all gate invariants, writes board.json
// and data.js to the output directory (--output or MAKEFUN_OUTPUT_DIR, default /output), copies
// dashboard/ and screenshots/ from this repository into the output directory, and writes
// dossier.json LAST via vendor/makefun-board.ts.
//
// Local run:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const REPO_DIR = fileURLToPath(new URL('.', import.meta.url));

/** Gate dossier caps matching reference/gate.json and starter/main.ts. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const PLAIN_IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

const compareCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Extract --flag <value> or --flag=<value> from process.argv, or return fallback. */
function readFlag(name: string, fallback: string): string {
  const flag = `--${name}`;
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1]!;
  }
  const prefix = `${flag}=`;
  const inline = process.argv.find((a) => a.startsWith(prefix));
  return inline !== undefined ? inline.slice(prefix.length) : fallback;
}

/** Recursively copy regular files (skipping dot-files and dot-directories) in deterministic order. */
function copyTree(srcDir: string, destDir: string): string[] {
  if (!existsSync(srcDir) || !statSync(srcDir).isDirectory()) return [];
  mkdirSync(destDir, { recursive: true });
  const copied: string[] = [];

  function walk(rel: string): void {
    const absSrc = rel === '' ? srcDir : join(srcDir, rel);
    const absDest = rel === '' ? destDir : join(destDir, rel);
    const entries = readdirSync(absSrc).sort(compareCodeUnit);
    for (const name of entries) {
      if (name.startsWith('.')) continue;
      const srcPath = join(absSrc, name);
      const destPath = join(absDest, name);
      const st = statSync(srcPath);
      const relPath = rel === '' ? name : `${rel}/${name}`;
      if (st.isDirectory()) {
        mkdirSync(destPath, { recursive: true });
        walk(relPath);
      } else if (st.isFile()) {
        copyFileSync(srcPath, destPath);
        copied.push(relPath);
      }
    }
  }

  walk('');
  return copied;
}

/** Copy top-level regular files from screenshots/ (skipping dot-files) in deterministic order. */
function copyFlatFiles(srcDir: string, destDir: string): string[] {
  if (!existsSync(srcDir) || !statSync(srcDir).isDirectory()) return [];
  mkdirSync(destDir, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(srcDir).sort(compareCodeUnit)) {
    if (name.startsWith('.')) continue;
    const srcPath = join(srcDir, name);
    if (!statSync(srcPath).isFile()) continue;
    copyFileSync(srcPath, join(destDir, name));
    copied.push(name);
  }
  return copied;
}

function main(): void {
  const inputArg = readFlag('input', '/input');
  const snapshotPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
  if (!existsSync(snapshotPath)) {
    process.stderr.write(
      `token-radar: snapshot not found at ${snapshotPath}; pass --input <snapshot.json|dir> or mount /input\n`,
    );
    process.exit(2);
  }

  const outDir = readFlag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

  const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
  const { board, radar } = buildRadar(snapshot);

  // Enforce every board gate invariant before writing artifacts.
  const issue = boardIssue(board, snapshot);
  if (issue !== null) {
    process.stderr.write(`token-radar: board gate check failed: ${issue}\n`);
    process.exit(1);
  }

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  writeFileSync(join(outDir, 'data.js'), dataScript(radar));

  const dashFiles = copyTree(join(REPO_DIR, 'dashboard'), join(outDir, 'dashboard'));
  const shotFiles = copyFlatFiles(join(REPO_DIR, 'screenshots'), join(outDir, 'screenshots'));

  if (dashFiles.length === 0) {
    process.stderr.write('token-radar: dashboard/ holds no files (gate requires index.html, .css, .js)\n');
    process.exit(1);
  }

  for (const name of shotFiles) {
    if (!PLAIN_IMAGE_NAME.test(name)) {
      process.stderr.write(
        `token-radar: invalid screenshot filename "${name}" (must match letters, digits, ., _, -, 1..128 chars)\n`,
      );
      process.exit(1);
    }
  }

  if (shotFiles.length < 3 || shotFiles.length > SCREENSHOT_CAPS.max) {
    process.stderr.write(
      `token-radar: screenshots/ contains ${shotFiles.length} image(s) (gate requires 3..${SCREENSHOT_CAPS.max})\n`,
    );
    process.exit(1);
  }

  // Write dossier.json LAST so it hashes the exact dashboard/ and screenshots/ emitted into outDir.
  const dossierBytes = buildDossier(outDir, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: DASHBOARD_CAPS,
  });
  writeFileSync(join(outDir, 'dossier.json'), dossierBytes);
  process.stdout.write(
    `token-radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} watchlist, ${board.length} ranked (${radar.early_size} outside watchlist, ${radar.live_size} live set aside)\n` +
      `token-radar: wrote board.json, data.js, dashboard/ (${dashFiles.length} files), screenshots/ (${shotFiles.length} images), dossier.json (${dossierBytes.length} bytes) -> ${outDir}\n`,
  );
}

main();
