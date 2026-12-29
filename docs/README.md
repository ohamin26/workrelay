# WorkRelay documentation

**English** | [한국어](README.ko.md)

**WorkRelay 2.0.0** · [Install and start](../README.md#1-install) · [Troubleshoot](installation/quickstart.md) · [Update and restore](installation/npm.md#upgrade-a-prior-npm-installation) · [Previous versions](#previous-versions)

## Install and use the skill

| Task | Guide |
|---|---|
| Start from chat or a file | [Profiles and completion criteria](portable-intake/usage.md) · [Choose a tool](execution-routing/usage.md) |
| Resume an interrupted task | [Recovery steps](task-resume/usage.md) · [Automatic recovery](../skills/workrelay/references/supervision.md) |
| Verify and submit changes | [Verification plan and results](verification-evidence/usage.md) · [Open a PR](pr-handoff/usage.md) · [Approve and verify a merge](verified-merge/usage.md) |

## Project and contributor references

- [Architecture review](architecture/review.md) · [Refactoring plan](architecture/roadmap.md) · [PR workflow](pr-workflow/design.md)
- [Issues and PRs](github-project/workflow.md) · [Branch names](github-project/branch-naming.md)
- [Build from source](installation/npm.md#build-and-install-from-source) · [Release checks](self-hosting/rollout.md)

## Benchmarks and reproduction

Each report covers the version and settings used in that experiment.

- **Quality** · [Short tasks](benchmark/comparison.md) · [Real npm projects](benchmark/projects.md) · [Long tasks](benchmark/long.md) · [User interventions](benchmark/operator.md)
- **Verification and recovery** · [Automatic recovery](benchmark/supervised.md) · [Verification reliability](benchmark/efficient.md) · [Repair guidance](benchmark/repair.md) · [Live feedback](benchmark/live.md) · [Reusing tests and commits](benchmark/recovery.md)
- **Time and cost** · [Timing by stage](benchmark/segments.md) · [Run order and caching](benchmark/balanced.md)

<a id="previous-versions"></a>

## Previous versions and compatibility

| Version or tool | Reference |
|---|---|
| WorkRelay 1.2.0 (Ruby) | [Installation](https://github.com/ohamin26/workrelay/blob/v1.2.0/docs/installation/npm.md) · [Troubleshooting](https://github.com/ohamin26/workrelay/blob/v1.2.0/docs/installation/quickstart.md) · [Checkpoints](https://github.com/ohamin26/workrelay/blob/v1.2.0/skills/workrelay/references/execution.md#task-checkpoints) |
| Separate `orchestrator` installation | [Existing sessions and verification records](standalone-runner/archive.md) |
| Early release records | [Beta tests](self-hosting/beta/rehearsal.md) · [Original checklist](self-hosting/checklist.md) · [1.0.0 release](self-hosting/stable/release.md) |

## Adding documentation

Keep English (`.md`) and Korean (`.ko.md`) guides under `docs/<feature>/`. Use lowercase names with hyphens. Link the editions to each other and from this index. Keep design notes, instructions and evidence separate. Omit private prompts, credentials, raw logs and local paths.
