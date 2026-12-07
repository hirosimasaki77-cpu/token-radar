// Token Radar — the entry program (Node 22, standard library only).
//
// It reads the sealed snapshot from /input/snapshot.json (or --input
// <file|dir>), scores every pre-token protocol with the radar-2 engine in
// lib/model.ts, and writes the whole entry to /output: the ranked board as
// board.json, the dashboard's dataset as data.js, the dashboard/ and
// screenshots/ folders copied from this repository, and dossier.json built
// with the vendored make.fun library — the summary the judge reads.
//
// Same snapshot in, same bytes out: no network, no clock, no randomness.
// The grader runs it twice and both runs must write identical bytes.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own limits: the text cap shapes the dossier bytes, the rest refuse bad input. */
const DOSSIER_TEXT_CAP = 65_536;
const SHOT_LIMITS = { max: 4, max_bytes: 524_288 };
const DASH_LIMITS = { max_files: 400, max_bytes: 4_194_304 };
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** The value after `--name <value>` or `--name=<value>`, else `fallback`. */
function flag(name: string, fallback: string): string {
  const argv = process.argv;
  const spot = argv.indexOf('--' + name);
  if (spot >= 0 && spot + 1 < argv.length) return argv[spot + 1]!;
  const joined = argv.find((a) => a.startsWith('--' + name + '='));
  if (joined === undefined) return fallback;
  return joined.slice(name.length + 3);
}

/** Complain on stderr and stop, with exit code 2 unless told otherwise. */
function abort(message: string, code = 1): never {
  process.stderr.write('token radar: ' + message + '\n');
  process.exit(code);
}

/**
 * Copy one directory's regular files into `to`, skipping dotfiles, and
 * return the names copied.
 */
function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    names.push(name);
  }
  return names;
}

function main(): void {
  const inputArg = flag('input', '/input');
  const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
  if (!existsSync(inputFile)) {
    abort(
      'no snapshot at ' + inputFile + ': pass --input <snapshot.json|directory> or mount the sealed /input',
      2,
    );
  }
  const outDir = flag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

  const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
  const built = buildRadar(snapshot);
  const board = built.board;
  const radar = built.radar;
  const problem = boardIssue(board, snapshot);
  if (problem !== null) abort('the engine wrote a board the gate refuses: ' + problem);

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'board.json'), JSON.stringify({ rows: board }) + '\n');
  writeFileSync(join(outDir, 'data.js'), dataScript(radar));

  // Round-trip: the board the gate reads must be the board the engine wrote.
  const reread = JSON.parse(readFileSync(join(outDir, 'board.json'), 'utf8')) as { rows: unknown[] };
  if (!Array.isArray(reread.rows) || reread.rows.length !== board.length) {
    abort('board.json did not round-trip: the written board is not the scored board');
  }

  const dashNames = copyDir(join(repoRoot, 'dashboard'), join(outDir, 'dashboard'));
  if (dashNames.length === 0) abort('dashboard/ is empty: the page is what the judge reads');
  const shotNames = copyDir(join(repoRoot, 'screenshots'), join(outDir, 'screenshots'));
  if (shotNames.length < 3) {
    abort(
      'screenshots/ holds ' + shotNames.length + ' image' + (shotNames.length === 1 ? '' : 's') +
        ': hand in 3, the board, a detail view and a filtered view',
    );
  }
  for (const name of shotNames) {
    if (!SHOT_NAME.test(name)) {
      abort('screenshots/' + name + ': a name is letters, digits and . _ -, 1 to 128 characters');
    }
  }

  // The dossier goes last: the scorer rebuilds it from this /output and compares bytes.
  writeFileSync(
    join(outDir, 'dossier.json'),
    buildDossier(outDir, { text_max_bytes: DOSSIER_TEXT_CAP, screenshots: SHOT_LIMITS, dashboard: DASH_LIMITS }),
  );

  process.stdout.write(
    'token radar: ' + snapshot.protocols.length + ' protocols, ' + snapshot.watchlist.length +
      ' on the watchlist, ' + board.length + ' rows scored (' + radar.early_size + ' early, ' +
      radar.live_size + ' live set aside)\n' +
      'token radar: wrote ' + join(outDir, 'board.json') + ', ' + join(outDir, 'data.js') + ', ' +
      join(outDir, 'dashboard') + ' (' + dashNames.length + ' files), ' + join(outDir, 'screenshots') +
      ' (' + shotNames.length + ' images) and ' + join(outDir, 'dossier.json') + '\n',
  );
}

main();
