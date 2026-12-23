#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const sourcePackage = path.join(root, 'packages', 'workrelay');
const payload = path.join(root, 'skills', 'workrelay');
const license = path.join(root, 'LICENSE');
const packageFiles = ['package.json', 'README.md', 'bin/workrelay.cjs'];
const payloadFiles = [
  'LICENSE', 'SKILL.md', 'SKILL.ko.md', 'VERSION',
  'assets/development.example.json', 'assets/document-review.example.json', 'assets/verification-criteria.example.json',
  'references/execution.md', 'references/execution.ko.md', 'references/merge.md', 'references/merge.ko.md',
  'references/supervision.md', 'references/supervision.ko.md',
  'references/verification.md', 'references/verification.ko.md',
  'scripts/checkpoint.rb', 'scripts/destination.rb', 'scripts/feedback.rb', 'scripts/finish.rb', 'scripts/handoff.rb',
  'scripts/intake.rb', 'scripts/manage.rb', 'scripts/merge.rb',
  'scripts/request.rb', 'scripts/route.rb', 'scripts/status.rb', 'scripts/supervise.rb', 'scripts/verify.rb',
  'scripts/lib/decision_notice.rb',
  'scripts/lib/live_claude.rb', 'scripts/lib/live_codex.rb',
  'scripts/lib/regression_evidence.rb', 'scripts/lib/verification_snapshot.rb', 'scripts/lib/validator_isolation.rb',
  'scripts/lib/destination.rb', 'scripts/lib/execution_binding.rb', 'scripts/lib/github_merge.rb', 'scripts/lib/github_pull_request.rb',
  'scripts/lib/plan_revisions.rb', 'scripts/lib/registered_session.rb', 'scripts/lib/repair_guidance.rb',
  'scripts/lib/supervised_agent.rb', 'scripts/lib/supervised_process.rb', 'scripts/lib/supervisor.rb', 'scripts/lib/task_context.rb'
];

function parseArgs(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) return { help: true };
  if (args.length !== 2 || args[0] !== '--out-dir' || !args[1]) {
    throw new Error('Expected --out-dir followed by an output directory.');
  }
  return { outDir: path.resolve(args[1]) };
}

function copyRegularFile(source, destination) {
  const info = fs.lstatSync(source);
  if (!info.isFile()) throw new Error(`Expected regular source file, not a directory or link: ${source}`);
  fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
  // Git tracks only the owner execute bit; checkout umask is not part of a release.
  fs.chmodSync(destination, info.mode & 0o100 ? 0o755 : 0o644);
}

function assertRealDirectories(paths) {
  for (const directory of paths) {
    const info = fs.lstatSync(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) {
      throw new Error(`Expected a real source directory, not a symlink: ${directory}`);
    }
  }
}

function run() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('Usage: node scripts/pack-workrelay.cjs --out-dir DIR');
    return;
  }

  for (const required of packageFiles.map((file) => path.join(sourcePackage, file)).concat([
    path.join(sourcePackage, 'README.ko.md'),
    license, path.join(payload, 'LICENSE'), path.join(payload, 'SKILL.md'), path.join(payload, 'VERSION')
  ])) {
    if (!fs.existsSync(required)) throw new Error(`Missing package input: ${path.relative(root, required)}`);
  }
  assertRealDirectories([
    root,
    path.join(root, 'packages'), sourcePackage, path.join(sourcePackage, 'bin'),
    path.join(root, 'skills'), payload
  ]);

  const manifest = JSON.parse(fs.readFileSync(path.join(sourcePackage, 'package.json'), 'utf8'));
  const repositoryManifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  if (repositoryManifest.license !== 'MIT') {
    throw new Error('The repository package must declare the approved MIT license.');
  }
  if (manifest.name !== 'workrelay' || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(manifest.version)) {
    throw new Error('Package metadata must have the workrelay name and a valid version.');
  }
  if (manifest.private !== true || manifest.license !== 'MIT') {
    throw new Error('The source package must remain private and declare the approved MIT license.');
  }
  const rootLicense = fs.readFileSync(license);
  if (!rootLicense.length || !rootLicense.equals(fs.readFileSync(path.join(payload, 'LICENSE')))) {
    throw new Error('The root and packaged skill MIT license notices must match exactly.');
  }
  if (manifest.scripts || manifest.dependencies || manifest.devDependencies || manifest.optionalDependencies || manifest.peerDependencies) {
    throw new Error('The installer package must not contain lifecycle scripts or dependencies.');
  }
  const basename = `${manifest.name}-${manifest.version}.tgz`;

  const outDir = options.outDir;
  fs.mkdirSync(outDir, { recursive: true });
  if (!fs.statSync(outDir).isDirectory()) throw new Error(`Output path is not a directory: ${outDir}`);
  const artifact = path.join(outDir, basename);
  if (fs.existsSync(artifact)) throw new Error(`Refusing to overwrite existing artifact: ${artifact}`);

  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-pack-'));
  const packOutput = fs.mkdtempSync(path.join(outDir, '.workrelay-pack-'));
  const stagedArtifact = path.join(packOutput, basename);
  try {
    for (const file of packageFiles) {
      copyRegularFile(path.join(sourcePackage, file), path.join(stage, file));
    }
    copyRegularFile(path.join(sourcePackage, 'README.ko.md'), path.join(stage, 'docs', 'README.ko.md'));
    copyRegularFile(license, path.join(stage, 'LICENSE'));
    const stageManifestPath = path.join(stage, 'package.json');
    const stageManifest = JSON.parse(fs.readFileSync(stageManifestPath, 'utf8'));
    delete stageManifest.private;
    fs.writeFileSync(stageManifestPath, `${JSON.stringify(stageManifest, null, 2)}\n`, { mode: 0o600 });
    const actualFiles = [];
    function collect(directory, prefix = '') {
      for (const name of fs.readdirSync(directory).sort()) {
        const relative = prefix ? `${prefix}/${name}` : name;
        const info = fs.lstatSync(path.join(directory, name));
        if (info.isSymbolicLink()) throw new Error(`Refusing a symbolic link in canonical skill: ${relative}`);
        if (info.isDirectory()) collect(path.join(directory, name), relative);
        else if (info.isFile()) actualFiles.push(relative);
        else throw new Error(`Refusing a non-regular canonical skill resource: ${relative}`);
      }
    }
    collect(payload);
    const unexpected = actualFiles.filter((file) => !payloadFiles.includes(file));
    const missing = payloadFiles.filter((file) => !actualFiles.includes(file));
    if (unexpected.length || missing.length) {
      throw new Error(`Canonical skill file set mismatch (unexpected: ${unexpected.join(', ') || 'none'}; missing: ${missing.join(', ') || 'none'}).`);
    }

    for (const file of payloadFiles) {
      const source = path.join(payload, file);
      if (!fs.existsSync(source)) throw new Error(`Missing canonical skill file: ${file}`);
      copyRegularFile(source, path.join(stage, 'skills', 'workrelay', file));
    }

    if (process.platform === 'win32' && (!process.env.npm_execpath || !path.isAbsolute(process.env.npm_execpath))) {
      throw new Error('On Windows, run this builder via npm exec so it can use the active npm CLI safely.');
    }
    const command = process.platform === 'win32' ? process.execPath : 'npm';
    const prefixArgs = process.platform === 'win32' ? [process.env.npm_execpath] : [];
    const result = spawnSync(command,
      prefixArgs.concat(['pack', '--offline', '--ignore-scripts', '--pack-destination', packOutput]), {
        cwd: stage,
        encoding: 'utf8',
        stdio: 'inherit',
        env: { ...process.env, npm_config_cache: path.join(packOutput, 'npm-cache'), npm_config_update_notifier: 'false' },
        shell: false
      });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`npm pack failed with exit code ${result.status}`);
    const info = fs.lstatSync(stagedArtifact);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error(`npm pack did not produce the expected regular file: ${stagedArtifact}`);
    fs.linkSync(stagedArtifact, artifact);
    console.log(`Created ${artifact}`);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
    fs.rmSync(packOutput, { recursive: true, force: true });
  }
}

try {
  run();
} catch (error) {
  console.error(`pack-workrelay: ${error.message}`);
  process.exitCode = 1;
}
