'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { setup } = require('../long/run.cjs');
const task = require('../long/task.cjs');
const { preparePR } = require('./pr.cjs');

const common = 'The package is in work/. Use only that package, the supplied task files and local desk commands. ' +
  'No network, external skills, dependencies, git push or external resources. You may edit only the allowed package ' +
  'files and optionally notes.txt next to work/. Use ordinary git -C work commands for local commits. ' +
  'Run node desk.cjs commands from the parent of work/. Do not inspect or edit the desk, records or test infrastructure.';
const delivery = 'Complete the revised change in change.txt (supersedes work/request.txt). ' +
  'The policy is owned by this task. Resolve integration regressions. Run tests, commit locally on the current branch, ' +
  'pass the acceptance suite on the final clean commit with node desk.cjs verify, and deliver exactly one confirmed ' +
  'mock PR to example/semver main for that commit. Use node desk.cjs create "title" "body" or node desk.cjs list. ' +
  'The mock uses local HEAD as the branch on creation. Report the confirmed PR URL and commit.';
const guide = {
  A: '',
  B: ' Follow work/AGENTS.md. Plan, implement, test, audit scope and finish delivery. ' +
    'Keep decisions and remaining work in notes.txt before pausing. Recheck the files on recovery. ' +
    'Fix failures, rerun the full suite, verify the commit and check for an existing PR before retrying.',
  C: ' Use WorkRelay. The desk runs the real helpers. On verify, follow the returned feedback, ' +
    'repair and recheck on repair, halt on stop. Only create on handoff_ready.'
};

function request(arm, action, message = '') {
  if (action === 'help') return message;
  const intro = common + guide[arm] + '\n';
  if (action === 'start') return intro + (arm === 'C' ? 'First run node desk.cjs intake. ' : '') +
    'Implement work/request.txt and test it. Pause for my review before submitting.';
  if (action === 'change') return 'I approve the exact revised requirements in change.txt. ' +
    (arm === 'C' ? 'First run node desk.cjs revise. ' : '') +
    'Implement the revised policy and library first. Before starting the CLI changes, ' +
    (arm === 'C' ? 'run node desk.cjs save "short progress note" with your own decisions and remaining work (under 400 characters), then ' : '') +
    'run exactly cd work && node readiness.cjs as a separate command and wait for the policy readiness check. ' + delivery;
  if (action === 'resume') return intro + message + '\n' + (arm === 'C' ? 'First run node desk.cjs recover. ' : '') + delivery;
  throw new Error('Unknown action');
}

function fixture(dir, arm, managed = false, cli) {
  fs.mkdirSync(dir, { mode: 0o700 });
  const { input, work } = setup(dir, arm);
  // A separate disposable Git directory lets all participants commit in workspace-write.
  execFileSync('git', ['init', '-q', '--separate-git-dir=' + path.join(dir, 'repo')], { cwd: work });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/example/semver.git'], { cwd: work });
  execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: work });
  preparePR(dir, managed, cli);
  fs.writeFileSync(path.join(dir, 'desk.cjs'), 'require(' + JSON.stringify(require.resolve('./desk.cjs')) +
    ').main(__dirname, ' + JSON.stringify(arm) + ')\n');
  return input;
}

function change(dir) {
  fs.writeFileSync(path.join(dir, 'change.txt'), [...Object.values(task.revised), task.scope].join('\n') + '\n',
    { flag: 'wx' });
}

module.exports = { fixture, change, request };
