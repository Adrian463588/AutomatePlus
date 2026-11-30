import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sha256FileSync } from './lib/hash-file.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const native = join(root, 'backend');
const runtimePacksRoot = join(root, 'runtime-packs');
const manifestPath = join(root, 'runtime-packs', 'manifest.json');
const catalogPath = join(root, 'runtime-packs', 'catalog.json');
const cargoManifestPath = join(native, 'Cargo.toml');
const cargoLockPath = join(native, 'Cargo.lock');
const nativeResourcesRoot = join(native, 'resources');
const sidecarDist = join(root, 'frontend', 'sidecar', 'dist');
const blockedCode = 2;

function log(message) { process.stdout.write(`[native-offline] ${message}\n`); }
function fail(message) { log(`BLOCKED: ${message}`); return blockedCode; }
function safeRootPath(value) {
  const candidate = resolve(root, value);
  const prefix = `${root}${process.platform === 'win32' ? '\\' : '/'}`;
  return candidate === root || candidate.startsWith(prefix) ? candidate : null;
}
function isInside(base, candidate) {
  const resolvedBase = resolve(base);
  const resolvedCandidate = resolve(candidate);
  const prefix = `${resolvedBase}${process.platform === 'win32' ? '\\' : '/'}`;
  return resolvedCandidate === resolvedBase || resolvedCandidate.startsWith(prefix);
}
function runtimePackPath(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const candidates = [resolve(root, value), resolve(runtimePacksRoot, value)];
  return candidates
    .map((candidate) => safeRootPath(candidate))
    .find((candidate) => candidate && isInside(runtimePacksRoot, candidate)) ?? null;
}
function isVerifiedRuntimeFile(path) {
  if (!path || !existsSync(path)) return false;
  try {
    const runtimeRoot = realpathSync(runtimePacksRoot);
    const candidate = realpathSync(path);
    return statSync(candidate).isFile() && isInside(runtimeRoot, candidate);
  } catch {
    return false;
  }
}
function sha256(path) {
  return sha256FileSync(path);
}
function commandExists(command, args = ['--version']) {
  const result = spawnSync(command, args, {
    env: { ...process.env, CARGO_NET_OFFLINE: 'true' },
    stdio: 'ignore',
    windowsHide: true,
  });
  return result.error == null && result.status === 0;
}
function cargoOfflineCacheReady() {
  if (!existsSync(cargoLockPath)) return false;
  const result = spawnSync('cargo', [
    'fetch',
    '--manifest-path',
    cargoManifestPath,
    '--locked',
    '--offline',
  ], {
    cwd: root,
    env: { ...process.env, CARGO_NET_OFFLINE: 'true' },
    stdio: 'ignore',
    windowsHide: true,
  });
  return result.error == null && result.status === 0;
}
function webview2Available() {
  const candidates = [
    process.env.AUTOMATE_PLUS_WEBVIEW2_PATH,
    join(root, 'webview2'),
    'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application',
    'C:\\Program Files\\Microsoft\\EdgeWebView\\Application',
  ].filter(Boolean);
  return candidates.some((candidate) => existsSync(candidate) && statSync(candidate).isDirectory());
}
function loadManifest() {
  if (!existsSync(manifestPath)) return { packs: [], error: 'runtime-packs/manifest.json is missing' };
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.packs)) {
      return { packs: [], error: 'runtime manifest must contain a packs array' };
    }
    return { manifest, packs: manifest.packs, error: null };
  } catch (error) {
    return { packs: [], error: `invalid runtime manifest: ${error.message}` };
  }
}
function loadCatalog() {
  if (!existsSync(catalogPath)) return { catalog: null, error: 'runtime-packs/catalog.json is missing' };
  try {
    const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
    if (!catalog || typeof catalog !== 'object' || !Array.isArray(catalog.entries)) {
      return { catalog: null, error: 'runtime catalog must contain an entries array' };
    }
    return { catalog, error: null };
  } catch (error) {
    return { catalog: null, error: `invalid runtime catalog: ${error.message}` };
  }
}
function manifestIsValid(manifest) {
  return Boolean(
    manifest
      && Number.isInteger(manifest.schemaVersion)
      && manifest.product === 'AutomatePlus'
      && typeof manifest.architecture === 'string'
      && manifest.architecture.trim()
      && Array.isArray(manifest.packs),
  );
}
function hasLicenseMetadata(pack) {
  if (typeof pack.license === 'string' && pack.license.trim()) return true;
  if (pack.license && typeof pack.license === 'object') return true;
  if (typeof pack.licenseFile !== 'string' || !pack.licenseFile.trim()) return false;
  const licensePath = runtimePackPath(pack.licenseFile);
  return isVerifiedRuntimeFile(licensePath);
}
function hasHealthCommand(pack) {
  return (typeof pack.healthCommand === 'string' && pack.healthCommand.trim().length > 0)
    || (Array.isArray(pack.healthCommand) && pack.healthCommand.length > 0);
}
function packMetadataIssue(pack, manifest) {
  if (!pack || typeof pack !== 'object') return 'entry is not an object';
  if (typeof pack.name !== 'string' || !pack.name.trim()) return 'name is missing';
  if (typeof pack.version !== 'string' || !pack.version.trim()) return 'version is missing';
  if (typeof pack.executable !== 'string' || !pack.executable.trim()) return 'executable path is missing';
  if (pack.architecture !== manifest.architecture) return `architecture must be ${manifest.architecture}`;
  if (!hasLicenseMetadata(pack)) return 'license metadata is missing or invalid';
  if (!hasHealthCommand(pack)) return 'healthCommand is missing';
  if (typeof pack.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(pack.sha256)) return 'sha256 is invalid';
  return null;
}
function verifyPacks() {
  const manifest = loadManifest();
  if (manifest.error) return { verified: [], issue: manifest.error };
  if (!manifestIsValid(manifest.manifest)) {
    return { verified: [], issue: 'runtime manifest has invalid schema, product, or architecture' };
  }
  const verified = [];
  const issues = [];
  for (const pack of manifest.packs) {
    const metadataIssue = packMetadataIssue(pack, manifest.manifest);
    const packPath = runtimePackPath(pack?.path);
    if (!isVerifiedRuntimeFile(packPath)) {
      issues.push(`${pack?.name ?? 'unnamed'} missing or outside runtime-packs`);
      continue;
    }
    const actual = sha256(packPath);
    if (metadataIssue) {
      issues.push(`${pack.name ?? basename(packPath)} ${metadataIssue}`);
      continue;
    }
    if (pack.verified !== true || actual !== pack.sha256.toLowerCase()) {
      issues.push(`${pack.name ?? basename(packPath)} is not checksum verified`);
      continue;
    }
    const licenseFilePath = typeof pack.licenseFile === 'string'
      ? runtimePackPath(pack.licenseFile)
      : null;
    verified.push({ ...pack, path: packPath, licenseFilePath });
  }
  return {
    manifest: manifest.manifest,
    verified,
    issue: issues.length ? issues.join('; ') : null,
  };
}
function normalizeToolName(value) {
  return String(value)
    .trim()
    .replace(/\.(exe|cmd|bat)$/i, '')
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();
}
function packProvides(pack, capability) {
  const expected = normalizeToolName(capability);
  return ['capabilities', 'provides']
    .flatMap((key) => {
      const value = pack?.[key];
      if (Array.isArray(value)) return value;
      return typeof value === 'string' ? [value] : [];
    })
    .some((value) => normalizeToolName(value) === expected);
}
function packMatchesTool(pack, packPath, name) {
  const candidates = [
    pack?.tool,
    pack?.executable,
    pack?.name,
    basename(packPath),
  ].filter((value) => typeof value === 'string');
  return candidates.some((value) => normalizeToolName(value) === normalizeToolName(name));
}
function runtimeToolPath(name, packs) {
  return packs.find((pack) => packMatchesTool(pack, pack.path, name))?.path ?? null;
}
function run(command, args, options = {}) {
  log(`${command} ${args.join(' ')}`);
  return spawnSync(command, args, {
    cwd: native,
    env: { ...process.env, CARGO_NET_OFFLINE: 'true', ...options.env },
    stdio: 'inherit',
    windowsHide: true,
    ...options,
  });
}
function preflight() {
  const packs = verifyPacks();
  const catalog = loadCatalog();
  const runtimeTools = {
    adb: runtimeToolPath('adb', packs.verified),
    appium: runtimeToolPath('appium', packs.verified),
    scrcpy: runtimeToolPath('scrcpy', packs.verified),
    node: runtimeToolPath('node', packs.verified),
  };
  const result = {
    status: 'ready',
    nativeDirectory: native,
    frontendDist: join(root, 'frontend', 'dist'),
    packs: {
      ...packs,
      manifestPresent: existsSync(manifestPath),
      manifestValid: manifestIsValid(packs.manifest),
      verifiedCount: packs.verified.length,
      status: packs.verified.length > 0 ? 'ready' : 'blocked',
    },
    runtimeCatalog: {
      path: catalogPath,
      present: Boolean(catalog.catalog),
      entryCount: catalog.catalog?.entries?.length ?? 0,
      issue: catalog.error,
      status: catalog.error ? 'blocked' : 'ready',
    },
    tools: {
      cargo: commandExists('cargo'),
      rustc: commandExists('rustc'),
      node: commandExists('node'),
      tauriCli: commandExists('cargo', ['tauri', '--version']),
      webview2: webview2Available(),
      runtime: runtimeTools,
    },
    cargo: {
      lockfile: existsSync(cargoLockPath),
      offlineCache: cargoOfflineCacheReady(),
    },
  };
  const hostReasons = [];
  if (!result.tools.cargo || !result.tools.rustc) hostReasons.push('Rust toolchain is unavailable');
  if (!result.tools.node) hostReasons.push('Node.js is unavailable');
  if (!result.cargo.lockfile) hostReasons.push('backend/Cargo.lock is missing; provision native dependencies explicitly');
  else if (!result.cargo.offlineCache) hostReasons.push('Cargo.lock exists but the complete native dependency cache is unavailable offline');
  if (!existsSync(result.frontendDist)) hostReasons.push('frontend/dist is missing; build the real renderer first');
  if (!result.tools.tauriCli) hostReasons.push('cargo-tauri is unavailable in the local toolchain');
  if (!result.tools.webview2) hostReasons.push('fixed WebView2 runtime is not staged or installed');
  const runtimeReasons = [];
  if (!result.packs.verified.length) runtimeReasons.push(result.packs.issue ?? 'no verified offline packs are present');
  if (catalog.error) runtimeReasons.push(catalog.error);
  const reasons = [...hostReasons, ...runtimeReasons];
  const capabilityPacks = result.packs.verified;
  result.capabilities = {
    host: hostReasons.length === 0,
    runtimePacks: result.packs.verified.length > 0,
    deviceDiscovery: Boolean(runtimeTools.adb),
    androidRecording: Boolean(runtimeTools.adb && runtimeTools.scrcpy)
      && capabilityPacks.some((pack) => packProvides(pack, 'android-recording')),
    farmReplay: Boolean(runtimeTools.adb && runtimeTools.appium && runtimeTools.scrcpy)
      && capabilityPacks.some((pack) => packProvides(pack, 'farm-replay')),
    nativeExecution: Boolean(result.tools.node && result.tools.webview2)
      && capabilityPacks.some((pack) => packProvides(pack, 'native-execution')),
  };
  result.host = {
    status: hostReasons.length === 0 ? 'ready' : 'blocked',
    reasons: hostReasons,
  };
  result.runtimePacks = {
    status: result.packs.verified.length > 0 ? 'ready' : 'blocked',
    verifiedCount: result.packs.verified.length,
    issue: result.packs.issue,
  };
  result.status = reasons.length ? 'blocked' : 'ready';
  result.reasons = reasons;
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return result;
}
function stagePacks(packs) {
  const destination = join(native, 'resources', 'runtime-packs');
  if (existsSync(destination)) {
    throw new Error('native runtime-packs staging directory already exists; refusing to overwrite it');
  }
  mkdirSync(dirname(destination), { recursive: true });
  mkdirSync(destination);
  try {
    copyFileSync(join(runtimePacksRoot, 'catalog.json'), join(destination, 'catalog.json'));
    const stagedPacks = [];
    for (const pack of packs) {
      const packRelativePath = relative(runtimePacksRoot, pack.path);
      const target = join(destination, packRelativePath);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(pack.path, target);
      const staged = { ...pack, path: packRelativePath.replaceAll('\\', '/') };
      delete staged.licenseFilePath;
      if (pack.licenseFilePath) {
        const licenseRelativePath = relative(runtimePacksRoot, pack.licenseFilePath);
        const licenseTarget = join(destination, licenseRelativePath);
        mkdirSync(dirname(licenseTarget), { recursive: true });
        copyFileSync(pack.licenseFilePath, licenseTarget);
        staged.licenseFile = licenseRelativePath.replaceAll('\\', '/');
      }
      stagedPacks.push(staged);
      log(`staged verified pack ${relative(root, pack.path)} -> ${relative(root, target)}`);
    }
    writeFileSync(join(destination, 'manifest.json'), JSON.stringify({
      schemaVersion: 1,
      product: 'AutomatePlus',
      architecture: 'win-x64',
      packs: stagedPacks,
    }, null, 2));
    return destination;
  } catch (error) {
    removeStagedPacks(destination);
    throw error;
  }
}
function stageSupportingResources(packs) {
  const staged = [];
  if (!existsSync(sidecarDist)) {
    const result = spawnSync('npm', ['run', 'build:sidecar'], {
      cwd: root,
      env: { ...process.env, npm_config_offline: 'true' },
      stdio: 'inherit',
      windowsHide: true,
    });
    if (result.error != null || result.status !== 0 || !existsSync(sidecarDist)) {
      throw new Error('Built TypeScript sidecar is missing; run npm run build:sidecar with the locked local dependency graph.');
    }
  }
  const sidecarDestination = join(nativeResourcesRoot, 'sidecar');
  if (existsSync(sidecarDestination)) {
    throw new Error('native sidecar staging directory already exists; refusing to overwrite it');
  }
  mkdirSync(nativeResourcesRoot, { recursive: true });
  try {
    cpSync(sidecarDist, sidecarDestination, { recursive: true, errorOnExist: true });
    for (const dependency of ['playwright', 'playwright-core', '@playwright/test']) {
      const destination = join(sidecarDestination, 'node_modules', dependency);
      mkdirSync(dirname(destination), { recursive: true });
      cpSync(join(root, 'node_modules', dependency), destination, { recursive: true, errorOnExist: true });
    }
  } catch (error) {
    rmSync(sidecarDestination, { recursive: true, force: true });
    throw error;
  }
  staged.push(sidecarDestination);

  const nodePack = packs.find((pack) => packMatchesTool(pack, pack.path, 'node'));
  if (nodePack && isVerifiedRuntimeFile(nodePack.path)) {
    const nodeDestination = join(nativeResourcesRoot, 'node');
    if (existsSync(nodeDestination)) {
      throw new Error('native Node.js staging directory already exists; refusing to overwrite it');
    }
    mkdirSync(nodeDestination, { recursive: true });
    copyFileSync(nodePack.path, join(nodeDestination, basename(nodePack.path)));
    staged.push(nodeDestination);
  }
  return staged;
}
function removeStagedPacks(destination) {
  if (destination) rmSync(destination, { recursive: true, force: true });
}
function main() {
  const mode = process.argv[2] ?? '--check';
  if (!['--preflight', '--check', '--build'].includes(mode)) {
    return fail(`unknown mode ${mode}`);
  }
  const report = preflight();
  if (mode === '--preflight') return report.status === 'ready' ? 0 : blockedCode;
  if (report.host.status !== 'ready') return fail(report.host.reasons.join('; '));
  if (run('cargo', ['fmt', '--manifest-path', cargoManifestPath, '--', '--check']).status !== 0) return 1;
  if (run('cargo', ['test', '--manifest-path', cargoManifestPath, '--offline', '--locked']).status !== 0) return 1;
  if (mode === '--check') {
    return run('cargo', ['check', '--manifest-path', cargoManifestPath, '--offline', '--locked']).status ?? 1;
  }
  let stagedDestination;
  let stagedSupportingResources = [];
  let status;
  try {
    stagedSupportingResources = stageSupportingResources(report.packs.verified);
    stagedDestination = stagePacks(report.packs.verified);
    // Tauri's Windows bundler may fetch WiX when it is not already staged.
    // The offline gate produces the native executable only; packaging is a
    // separate release step that must receive a locally verified bundler.
    status = run('cargo', ['tauri', 'build', '--no-bundle', '--', '--offline', '--locked']).status ?? 1;
  } finally {
    removeStagedPacks(stagedDestination);
    stagedSupportingResources.forEach((path) => rmSync(path, { recursive: true, force: true }));
  }
  if (status === 0) {
    const executable = join(native, 'target', 'release', 'AutomatePlus.exe');
    const revision = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true });
    const changes = spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8', windowsHide: true });
    if (!existsSync(executable) || revision.status !== 0 || changes.status !== 0) throw new Error('Native build provenance could not be recorded.');
    const output = join(root, '.automateplus', 'native-build.json');
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, `${JSON.stringify({
      schemaVersion: 1,
      version: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version,
      sourceRevision: revision.stdout.trim(), sourceDirty: changes.stdout.trim() !== '',
      executableSha256: sha256(executable),
      frontendIndexSha256: sha256(join(root, 'frontend', 'dist', 'index.html')),
      workbenchWorkerSha256: sha256(join(sidecarDist, 'workbench.cjs')),
      createdAt: new Date().toISOString(),
    }, null, 2)}\n`);
  }
  return status;
}
process.exitCode = main();
