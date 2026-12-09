# WorkRelay release workflow

[English](rollout.md) | [한국어](rollout.ko.md)

This guide describes the current skill/package release checks. The old self-hosting rollout for the standalone runner is not part of WorkRelay's current release process. The runner is maintained separately; see the [pinned archive guide](../standalone-runner/archive.md) only when preserving an existing runner installation.

## Before a package release

1. Confirm the intended source commit and that `packages/workrelay/package.json` carries the intended npm version. The skill's `skills/workrelay/VERSION` is independent of the npm package version.
2. Run `npm test` from the repository root. It runs `test:docs`, `test:workrelay`, and `test:workrelay-package`.
3. When checking interoperability with the archived validation producer, check out the pinned `standalone-runner-v0.1.0` source, then run the compatibility test with its executable path:

   ```sh
   RUNNER_DIR="/path/to/standalone-runner-checkout"
   npm run test:runner-compat -- "$RUNNER_DIR/bin/orchestrator"
   ```

   This optional source-compatibility check is not required for ordinary WorkRelay use and does not restore or publish the standalone runner.
4. Inspect the package tarball with `npm run pack:workrelay -- --out-dir <temporary-directory>` and test the generated archive. Packing is not publishing.
5. Publish only the exact reviewed package artifact and matching Git tag/commit when separately authorized. Never overwrite an existing npm version or tag. Preserve prior versions for rollback; do not copy runner state into the skill installation.

The GitHub Actions workflow is `.github/workflows/verify-pr.yml`; its check name remains **WorkRelay PR verification**. It runs `npm test` and separately verifies archived-runner interoperability. For historical `v1.0.0` evidence, see [the archived release record](stable/release.md); current source/package/release verification is recorded with this release issue, not inferred from that history.

Release evidence for this source change is maintained with the release issue: preserve the reviewed source commit, package tarball/integrity, live npm version, Git tag/Release target, and verification results together. The v1.0.0 record above is historical and does not substantiate this release. Use the [installation guide](../installation/npm.md) to smoke-test an installed package and the [standalone runner archive](../standalone-runner/archive.md) for the separate compatibility boundary.
