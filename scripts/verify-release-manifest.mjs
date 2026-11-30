import assert from 'node:assert/strict';
import { existsSync, lstatSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256FileSync } from './lib/hash-file.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const releaseRoot = join(root, 'release');
const manifestOutput = join(releaseRoot, 'release-manifest.json');
const requiredArtifacts = [
  'AutomatePlus.exe',
  'AutomatePlusBootstrap.exe',
  'WebView2RuntimeInstallerX64.exe',
];

function verifyPortable(extractedPath, candidatePath) {
  const extracted = resolve(extractedPath);
  const manifest = JSON.parse(readFileSync(join(extracted, 'release-manifest.json'), 'utf8'));
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.product, 'AutomatePlus');
  assert.equal(manifest.architecture, 'win-x64');
  assert.equal(manifest.distribution, 'portable-preview');
  assert.match(manifest.sourceRevision, /^[a-f0-9]{40}$/u);
  const expected = new Map(manifest.files.map((file) => [file.path, file]));
  assert.equal(expected.size, manifest.files.length, 'Manifest contains duplicate paths');
  for (const file of [
    'release/AutomatePlus.exe', 'Run-AutomatePlus.bat', 'LICENSE', 'SETUP.txt',
    'runtime-packs/catalog.json', 'runtime-packs/manifest.json', 'scripts/mcp-server.mjs',
  ]) assert.ok(expected.has(file), 'Missing required portable file ' + file);
  const archiveName = 'AutomatePlus-v' + manifest.version + '-windows-x64.zip';
  const checks = new Set([archiveName, 'AutomatePlus.exe', 'Run-AutomatePlus.bat', 'release-manifest.json']);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/u);

  function audit(directory) {
    for (const entry of readdirSync(directory)) {
      const path = join(directory, entry);
      const info = lstatSync(path);
      const name = relative(extracted, path).replaceAll('\\', '/');
      assert.ok(!info.isSymbolicLink(), 'Unexpected symbolic link ' + name);
      if (info.isDirectory()) {
        audit(path);
        continue;
      }
      if (name === 'release-manifest.json') continue;
      const file = expected.get(name);
      assert.ok(info.isFile() && file, 'Unexpected portable file ' + name);
      assert.equal(info.size, file.sizeBytes, name);
      assert.equal(digest(path), file.sha256, name);
      expected.delete(name);
    }
  }
  audit(extracted);
  assert.equal(expected.size, 0, 'Portable files missing from the extracted tree');

  const sums = readFileSync(join(candidatePath, 'SHA256SUMS.txt'), 'utf8').trim().split(/\r?\n/u);
  for (const line of sums) {
    const match = /^([a-f0-9]{64})  ([^\\/]+)$/u.exec(line);
    assert.ok(match && checks.delete(match[2]), 'Unexpected checksum entry');
    assert.equal(digest(join(candidatePath, match[2])), match[1], match[2]);
  }
  assert.equal(checks.size, 0, 'One or more release hashes are missing');
  assert.equal(digest(join(extracted, 'release-manifest.json')), digest(join(candidatePath, 'release-manifest.json')));
  assert.equal(digest(join(extracted, 'release', 'AutomatePlus.exe')), manifest.buildReceipt.executableSha256);
  if (manifest.buildReceipt.workbenchWorkerSha256) {
    assert.equal(digest(join(extracted, 'release', 'resources', 'sidecar', 'workbench.cjs')), manifest.buildReceipt.workbenchWorkerSha256);
  }
  assert.equal(digest(join(candidatePath, 'AutomatePlus.exe')), manifest.buildReceipt.executableSha256);
  assert.equal(digest(join(extracted, 'Run-AutomatePlus.bat')), digest(join(candidatePath, 'Run-AutomatePlus.bat')));
  console.log(JSON.stringify({ status: 'Verified', version: manifest.version, sourceRevision: manifest.sourceRevision, files: manifest.files.length, archive: archiveName }));
}

if (process.argv[2] === '--portable') {
  assert.ok(process.argv[3] && process.argv[4], 'Usage: --portable <extracted app root> <candidate directory>');
  verifyPortable(process.argv[3], process.argv[4]);
  process.exit(0);
}

function digest(path) {
  return sha256FileSync(path);
}

function artifact(path) {
  return {
    path: relative(root, path).replaceAll('\\', '/'),
    sizeBytes: statSync(path).size,
    sha256: digest(path),
  };
}

function buildReport() {
  const missing = requiredArtifacts
    .map((name) => join(releaseRoot, name))
    .filter((path) => !existsSync(path))
    .map((path) => relative(root, path).replaceAll('\\', '/'));
  const catalogPath = join(root, 'runtime-packs', 'catalog.json');
  if (!existsSync(catalogPath)) missing.push('runtime-packs/catalog.json');

  const files = existsSync(catalogPath)
    ? [catalogPath, ...requiredArtifacts.map((name) => join(releaseRoot, name))]
      .filter((path) => existsSync(path))
      .map(artifact)
    : [];
  return {
    schemaVersion: 1,
    product: 'AutomatePlus',
    architecture: 'win-x64',
    status: missing.length === 0 ? 'Verified' : 'Blocked',
    files,
    missing,
    policy: 'A release manifest is written only after every bootstrap artifact exists and is hashed from disk.',
  };
}

const report = buildReport();
const writeRequested = process.argv.includes('--write');
if (writeRequested && report.status === 'Verified') {
  writeFileSync(manifestOutput, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}
process.stdout.write(`${JSON.stringify({ ...report, manifestOutput: relative(root, manifestOutput).replaceAll('\\', '/') }, null, 2)}\n`);
process.exitCode = report.status === 'Verified' ? 0 : 2;
