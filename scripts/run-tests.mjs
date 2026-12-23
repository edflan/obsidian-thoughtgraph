import esbuild from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const testsDir = path.resolve('tests');
const testFiles = fs
  .readdirSync(testsDir)
  .filter((f) => f.endsWith('.test.ts'))
  .map((f) => path.join(testsDir, f));

if (!testFiles.length) {
  console.log('No test files found.');
  process.exit(0);
}

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'thoughtgraph-tests-'));

try {
  await esbuild.build({
    entryPoints: testFiles,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    outdir: outDir,
    outExtension: { '.js': '.mjs' },
  });

  const builtFiles = fs
    .readdirSync(outDir)
    .filter((f) => f.endsWith('.mjs'))
    .map((f) => path.join(outDir, f));

  execFileSync(process.execPath, ['--test', ...builtFiles], { stdio: 'inherit' });
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
