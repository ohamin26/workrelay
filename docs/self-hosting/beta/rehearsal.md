# WorkRelay self-hosting: beta candidate verification and resume rehearsal

[English](rehearsal.md) | [한국어](rehearsal.ko.md)

<a id="workrelay-자체-적용-베타-후보-검증과-재개"></a>


For beta verification of the **WorkRelay repository itself**. Users of the portable skill do not need GitHub issues, a board, or a release. For historical [issue #8](https://github.com/ohamin26/workrelay/issues/8), baseline was [merge `93c6043` from #7](https://github.com/ohamin26/workrelay/commit/93c6043193733a23db9e1b1b15c0cf988c62993c), skill `0.5.0`. This was the preceding **verified build**, not published tag `v1.0.0-alpha.1`.

<a id="준비"></a>

## Prepare

| Path | Purpose |
|---|---|
| `baseline/` | Clean checkout pinned to baseline. Run intake, verification, PR handoff, and approved merge helpers only here. |
| `candidate/` | Separate baseline worktree; edit docs/examples and run candidate tests here. |
| `private/` | `profile.json`, `criteria.json`, original request, `records/`. Keep outside both checkouts; directory mode `0700`. |

Review/copy the [profile](profile.json) and [task criteria](criteria.json). Profile paths `../candidate` and `records` resolve relative to the **copied profile**, not shell cwd. Public examples contain no destination, approval, or private receipt.

<a id="실행과-관찰"></a>

## Execute and observe

1. At intake explicitly select destination `ohamin26/workrelay:main`. Follow the [intake, verification, and routing procedure](../../../skills/workrelay/SKILL.md); freeze one task ID with source fingerprint, skill/profile versions, criteria, and owner. Integrator authority is separate from implementer.
2. Commit the candidate. From a clean state run both checks below. Identify the **40-character HEAD** tested before `verify.rb record`. Do not claim to verify a PR that does not exist yet.

   ~~~sh
   (cd "$CANDIDATE" && npm run test:orchestrator && npm run test:orchestration-config)
   git -C "$CANDIDATE" status --porcelain
   git -C "$CANDIDATE" rev-parse HEAD
   ~~~

3. Authorized publisher ordinarily pushes that SHA and performs [PR handoff](../../../skills/workrelay/SKILL.md). Compare returned URL/branch/HEAD with GitHub; end first process. **Resume without creating a task or verification record.** In a new shell specify original paths, task ID, and run ID only; no PR number.

   ~~~sh
   ruby "$BASELINE/skills/workrelay/scripts/route.rb" --intake "$INTAKE"
   ruby "$BASELINE/skills/workrelay/scripts/handoff.rb" --intake "$INTAKE" \
  --run "$RUN" --checkout "$CANDIDATE" --branch "$BRANCH"
   ~~~

   Confirm same owner/workspace/PR URL/HEAD and exactly one total PR (open or closed) for that branch. Local records alone are insufficient. A new commit requires a new verification run and re-handoff to the same PR.
4. Apply [self-development merge conditions](../../github-project/workflow.md) and [separate merge approval](../../../skills/workrelay/references/merge.md). Squash merge SHA may differ from task HEAD; compare **Git trees** and record actual merge SHA.
5. Only after separate release authorization create a tag and GitHub **Pre-release** at verified merge SHA. In clean clone verify tag commit and rerun tests. Do not move an old tag or publish stable release/package.

<a id="결과와-한계"></a>

## Result and limitations

Record candidate SHA, final merge SHA, and PR URL in remote evidence on [issue #8](https://github.com/ohamin26/workrelay/issues/8) and [GitHub Releases](https://github.com/ohamin26/workrelay/releases), not inside its own commit. Keep detailed local records and original requests private.

This tests **resumption from existing private records after process exit**, not recovery after record loss/on another device. Merge helper handles supported protection rules and squash on the same GitHub.com repository only. GitHub atomically compares HEAD at merge time; if concurrent target-branch/policy changes cannot be coordinated, stop at read-only inspection. Beta begins external adoption; it does not complete the Git-free document-review and existing-development-project validations tracked at [#9](https://github.com/ohamin26/workrelay/issues/9) and [#10](https://github.com/ohamin26/workrelay/issues/10).
