#!/usr/bin/env node
// Build + deploy one ARC-1 instance for one SAP system from btp/systems.json.
//
// `mbt build` only reads a file named `mta.yaml`, so the rendered descriptor is
// staged AS mta.yaml for the duration of the build and always restored
// afterwards. If a hard crash interrupts the build: `git checkout mta.yaml`.
//
// Before deploying, the current `cf target` must match the system's org/space.
//
// Usage:
//   node scripts/btp/deploy-system.mjs --sys dev-hbt080            # render + build + deploy
//   node scripts/btp/deploy-system.mjs --sys dev-hbt080 --no-deploy
//   node scripts/btp/deploy-system.mjs --sys dev-hbt080 --no-build # deploy the existing mtar

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generatedPath, render } from './render-mta.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const known = new Set(['--sys', '--no-build', '--no-deploy']);
const sys = args.includes('--sys') ? args[args.indexOf('--sys') + 1] : undefined;
const unknown = args.filter((a, i) => !known.has(a) && args[i - 1] !== '--sys');
if (!sys || unknown.length) {
  console.error('Usage: deploy-system.mjs --sys <system-id> [--no-build] [--no-deploy]');
  process.exit(2);
}

function run(cmd, cmdArgs) {
  console.error(`\n$ ${cmd} ${cmdArgs.join(' ')}\n`);
  execFileSync(cmd, cmdArgs, { stdio: 'inherit', cwd: root });
}

const { base, sysCfg, text } = render(sys);
const mtar = `${base}.mtar`;
mkdirSync(dirname(generatedPath(sys)), { recursive: true });
writeFileSync(generatedPath(sys), text);
console.error(`deploy-system: rendered ${generatedPath(sys)}`);

if (!args.includes('--no-build')) {
  const mtaPath = join(root, 'mta.yaml');
  const original = readFileSync(mtaPath, 'utf8');
  try {
    writeFileSync(mtaPath, text);
    run('npx', ['mbt', 'build', '--mtar', mtar]);
  } finally {
    writeFileSync(mtaPath, original);
    console.error('deploy-system: restored original mta.yaml');
  }
}

if (!args.includes('--no-deploy')) {
  const target = execFileSync('cf', ['target'], { cwd: root, encoding: 'utf8' });
  const field = (name) => target.match(new RegExp(`^${name}:\\s*(.+)$`, 'm'))?.[1].trim();
  if (field('org') !== sysCfg.org || field('space') !== sysCfg.space) {
    console.error(
      `deploy-system: cf is targeted at ${field('org')}/${field('space')}, but "${sys}" belongs in ${sysCfg.org}/${sysCfg.space}.\n` +
        `Run: cf target -o ${sysCfg.org} -s ${sysCfg.space}`,
    );
    process.exit(1);
  }
  run('cf', ['deploy', `mta_archives/${mtar}`]);
}
