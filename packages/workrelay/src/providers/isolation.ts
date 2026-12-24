import {
  accessSync, constants, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync,
  statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { delimiter, join } from 'node:path';
import { ProcessFailed as Failure, ManagedProcess } from './process.js';

const SANDBOX = '/usr/bin/sandbox-exec';
const MAC_TMP = '/private/tmp';
const SYSTEM_READ = ['/usr/lib', '/usr/share', '/System/Library'];
const SYSTEM_GIT = ['/Library/Developer/CommandLineTools/usr/bin/git', '/Applications/Xcode.app/Contents/Developer/usr/bin/git'];
const SHELL_SELECTOR = '/private/var/select/sh';
const SYSTEM_SHELLS = ['/bin/bash', '/bin/dash', '/bin/zsh'];
const ISOLATION_PROBE = String.raw`
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const net = require('node:net');
  const path = require('node:path');
  const [original, addon] = process.argv.slice(1);
  function denied(operation) {
    assert.throws(operation, error => error.code === 'EACCES' || error.code === 'EPERM');
  }
  async function verify() {
    assert.equal(process.env.WORKRELAY_ISOLATED, '1');
    assert.equal(process.env.HOME, process.env.TMPDIR);
    assert.equal(fs.readFileSync('readable', 'utf8'), 'snapshot');
    denied(() => fs.readFileSync(original));
    denied(() => fs.writeFileSync(original, 'changed'));
    denied(() => fs.writeFileSync('readable', 'changed'));
    const server = net.createServer();
    await new Promise((resolve, reject) => {
      server.once('error', error => {
        if (error.code === 'EACCES' || error.code === 'EPERM') resolve();
        else reject(error);
      });
      server.once('listening', () => {
        server.close();
        reject(Error('Unexpected loopback access.'));
      });
      server.listen(0, '127.0.0.1');
    });
    assert.equal(require(addon).processGroupCallsDenied(), true);
    fs.writeFileSync(path.join(process.env.TMPDIR, 'ok'), 'scratch');
    process.stdout.write('confined');
  }
  verify().catch(() => { process.exitCode = 1; });
`;
type Runner = Pick<ManagedProcess, 'call'>;

function executable(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function supportedPlatform(): boolean {
  return process.platform === 'darwin' && executable(SANDBOX);
}

function filter(operation: string, path: string): string {
  if (/\p{Cc}/u.test(path)) throw new Failure('Unsupported path for the isolation profile.');
  return `(${operation} ${JSON.stringify(path)})`;
}

function profile(copy: string, scratch: string, programs: string[], approved: string[], probeAddon?: string): string {
  const libraries = [...SYSTEM_READ];
  // A pre-existing external validator may depend on Homebrew Ruby. Permit
  // only its specific installed keg, never a generic PATH-derived lib tree.
  for (const path of programs) {
    if (!/^\/(opt\/homebrew|usr\/local)\/Cellar\/ruby(?:@[\d.]+)?\/\d[\d._]*\/bin\/ruby$/.test(path)) continue;
    const lib = path.slice(0, -'bin/ruby'.length) + 'lib';
    if (realpathSync.native(lib) === lib && statSync(lib).isDirectory()) libraries.push(lib);
  }
  const libs = libraries.map(path => filter('subpath', path));
  const resources = approved.map(path => filter(statSync(path).isDirectory() ? 'subpath' : 'literal', path));
  const execs = programs.map(path => filter('literal', path));
  const reads = [...libs, ...resources, ...execs, ...['/dev/null', '/dev/random', '/dev/urandom'].map(path => filter('literal', path)),
    filter('subpath', copy), filter('subpath', scratch)];
  const ancestors = [...programs, ...approved, ...libraries, copy, scratch].map(path => filter('path-ancestors', path));
  return `(version 1)
(deny default)
(import "dyld-support.sb")
(allow process-fork)
(deny syscall-unix (syscall-number SYS_setsid SYS_setpgid))
(allow process-exec ${execs.join(' ')})
(allow sysctl-read)
(allow file-read-metadata file-test-existence ${ancestors.join(' ')})
(allow file-read* file-test-existence ${reads.join(' ')})
(allow file-map-executable ${libs.join(' ')} ${execs.join(' ')} ${probeAddon ? filter('literal', probeAddon) : ''})
(allow file-write* ${filter('subpath', scratch)})
(allow file-write-data (literal "/dev/null"))
(deny network*)
`;
}

function environment(copy: string, scratch: string, bin: string): NodeJS.ProcessEnv {
  return {
    HOME: scratch, TMPDIR: scratch, TMP: scratch, TEMP: scratch, PATH: bin, PWD: copy,
    LC_ALL: 'C', TZ: 'UTC', RUBYOPT: '--disable-gems',
    GIT_OPTIONAL_LOCKS: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_ATTR_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: '',
    WORKRELAY_ISOLATED: '1',
  };
}

export function installedRuby(): string | undefined {
  return (process.env.PATH ?? '').split(delimiter).filter(dir => dir.startsWith('/'))
    .map(dir => join(dir, 'ruby')).find(executable);
}

function systemShell(): string | undefined {
  // The macOS /bin/sh executable re-execs the selected system shell.
  try {
    const selected = realpathSync.native(SHELL_SELECTOR);
    if (SYSTEM_SHELLS.includes(selected) && executable(selected)) return selected;
  } catch { /* macOS uses a built-in default without a selector. */ }
  return SYSTEM_SHELLS.find(executable);
}

export async function runIsolated(
  runner: Runner, argv: string[], input: string, snapshot: string, resources: string[] = [],
) {
  return runSandbox(runner, argv, input, snapshot, resources);
}

async function runSandbox(
  runner: Runner, argv: string[], input: string, snapshot: string, resources: string[], probeAddon?: string,
) {
  if (!supportedPlatform()) throw new Failure('OS-level validator isolation is unavailable.');
  if (!argv[0]?.startsWith('/')) throw new Failure('Expected an absolute validator executable.');
  let scratch: string | undefined;
  try {
    const copy = realpathSync.native(snapshot);
    if (!statSync(copy).isDirectory()) throw new Failure('Expected a validator snapshot directory.');
    const command = realpathSync.native(argv[0]);
    const approved = resources.map(path => realpathSync.native(path));
    scratch = realpathSync.native(mkdtempSync(join(MAC_TMP, 'workrelay-validator-')));
    if (scratch.startsWith(copy + '/')) throw new Failure('The validator scratch directory overlaps its snapshot.');
    const bin = join(scratch, 'bin');
    mkdirSync(bin, { mode: 0o700 });
    const git = SYSTEM_GIT.find(executable);
    if (git) symlinkSync(git, join(bin, 'git'));

    // Some existing external validators select Ruby. They can use a locally
    // installed interpreter, but the supervisor never starts Ruby itself.
    const ruby = installedRuby();
    const rubyPath = ruby && realpathSync.native(ruby);
    if (rubyPath) symlinkSync(rubyPath, join(bin, 'ruby'));
    if (executable(SHELL_SELECTOR)) approved.push(SHELL_SELECTOR);
    const programs = [...new Set([command, '/usr/bin/env', '/bin/sh', systemShell(), rubyPath,
      executable('/usr/bin/ruby') ? '/usr/bin/ruby' : undefined, git].filter((program): program is string => !!program))];
    const policy = profile(copy, scratch, programs, approved, probeAddon);
    return await runner.call([SANDBOX, '-p', policy, command, ...argv.slice(1)], input, {
      cwd: copy, env: environment(copy, scratch, bin),
    });
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError || (error as NodeJS.ErrnoException).code?.startsWith('E')) {
      throw new Failure('Could not prepare the isolated validator.');
    }
    throw error;
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
}

export async function isolationAvailable(validator: string): Promise<boolean> {
  if (!supportedPlatform() || !executable(validator)) return false;
  let root: string | undefined;
  try {
    root = realpathSync.native(mkdtempSync(join(MAC_TMP, 'workrelay-isolation-probe-')));
    const copy = join(root, 'copy');
    const original = join(root, 'protected');
    mkdirSync(copy, { mode: 0o700 });
    writeFileSync(join(copy, 'readable'), 'snapshot');
    writeFileSync(original, 'original');
    const runner = new ManagedProcess(copy, 6);
    const addon = realpathSync.native(join(__dirname, 'flock.node'));
    const result = await runSandbox(runner, [process.execPath, '-e', ISOLATION_PROBE, original, addon], '', copy, [addon], addon);
    return result.code === 0 && result.signal === null && result.stdout === 'confined' &&
      readFileSync(original, 'utf8') === 'original';
  } catch {
    return false;
  } finally {
    if (root) rmSync(root, { recursive: true, force: true });
  }
}
