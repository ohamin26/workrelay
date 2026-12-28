'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');

const project = path.resolve(__dirname, '../..');
const source = path.join(project, 'packages/workrelay/src');
const supervisor = path.join(source, 'supervisor');
const version = fs.readFileSync(path.join(project, 'skills/workrelay/VERSION'), 'utf8').trim();

// Select a crash boundary only in the test bundle. No fault flag is exposed in the CLI.
module.exports = async function buildRecoveryRuntime(scratch) {
  const bundle = path.join(scratch, 'workrelay.cjs');
  fs.copyFileSync(path.join(project, '.candidate/common/flock.node'), path.join(scratch, 'flock.node'));
  await build({
    entryPoints: [path.join(source, 'cli/workrelay.ts')],
    bundle: true, platform: 'node', target: 'node22', format: 'cjs', outfile: bundle,
    define: { WORKRELAY_BUILD_VERSION: JSON.stringify(version) },
    plugins: [{
      name: 'supervisor-recovery-fixture',
      setup(builder) {
        builder.onResolve({ filter: /^\.\/run\.js$/ }, args => {
          if (args.importer === path.join(supervisor, 'cli.ts')) {
            return { namespace: 'supervisor-recovery-fixture', path: args.path };
          }
        });
        builder.onLoad({ filter: /.*/, namespace: 'supervisor-recovery-fixture' }, () => ({
          loader: 'ts',
          resolveDir: supervisor,
          contents: `
            import { run as productionRun, loadIntake } from './run.ts';
            // Crash between the two immutable publications without modifying the runtime.
            if (process.env.WORKRELAY_RECOVERY_FAULT === 'observation') {
              const fs = require('node:fs');
              const publish = fs.linkSync;
              fs.linkSync = (from, to) => {
                if (to.endsWith('.verification.json')) process.kill(process.pid, 'SIGKILL');
                return publish(from, to);
              };
            }
            export { loadIntake };
            export const run = (options, signal, onStart) => productionRun(options, signal, onStart, name => {
              if (name === process.env.WORKRELAY_RECOVERY_FAULT) process.kill(process.pid, 'SIGKILL');
            });
          `,
        }));
      },
    }],
  });
  return bundle;
};
