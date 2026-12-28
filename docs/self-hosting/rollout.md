# WorkRelay release workflow

[English](rollout.md) | [한국어](rollout.ko.md)

This guide describes the current skill/package release checks. The old self-hosting rollout for the standalone runner is not part of WorkRelay's current release process. The runner is maintained separately; see the [pinned archive guide](../standalone-runner/archive.md) only when preserving an existing runner installation.

## Before a package release

1. Confirm the intended source commit and that `packages/workrelay/package.json` carries the intended npm version. The skill's `skills/workrelay/VERSION` is independent of the npm package version.
2. On macOS or Linux with Node.js 22 or later, run `npm ci --ignore-scripts` and then `npm test` from the repository root. This builds the runtime and runs the current Node-based checks.
3. When checking interoperability with the archived validation producer, check out the pinned `standalone-runner-v0.1.0` source, then run the compatibility test with its executable path:

   ```sh
   RUNNER_DIR="/path/to/standalone-runner-checkout"
   npm run test:runner-compat -- "$RUNNER_DIR/bin/orchestrator"
   ```

   This optional check uses Ruby and fixtures from the [pinned compatibility checkout](https://github.com/ohamin26/workrelay/tree/6e75e1d7fe92a3b34138709376ff8e40301644f3), whose commit must be available locally. Run it after building the current Node runtime. Ordinary WorkRelay use requires Node.js 22 or later.
4. Run `npm run build` in this checkout. Rebuild after changing build inputs or either the skill or npm version. The packer checks the platform, CPU and staged runtime files against the local build record (`.candidate/qualification/build.json`). This record detects mixed artifacts and stays out of the archive. Run `npm run pack:workrelay -- --out-dir "$WORKRELAY_BUILD_DIR"` with an empty output directory. Test the archive on the operating system and CPU architecture that built it.
5. Publish only the exact reviewed package artifact and matching Git tag/commit when separately authorized. Never overwrite an existing npm version or tag. Preserve prior versions for rollback; do not copy runner state into the skill installation.

## Publishing one archive for macOS and Linux

The archive from step 4 is local to the build platform. For npm, use the same commit on arm64 and x64 for both macOS and glibc-based Linux. On each target, set `NATIVE` to the absolute path of an empty directory and run this command with Node.js 22 and a C compiler.

```sh
node scripts/build-lock.cjs --prebuild "$NATIVE"
```

Collect the four directories (`darwin-arm64`, `darwin-x64`, `linux-arm64`, `linux-x64`) with their `flock.node` and `build.json` files. On a host where you ran `npm run build`, point `NATIVE` at their common parent and `OUTPUT` at a separate empty directory.

```sh
npm run pack:workrelay -- --out-dir "$OUTPUT" --prebuilds "$NATIVE"
```

Copy the archive to each target and compare SHA-512 digests. Adjust the example version and run the install, reinstall and recovery checks on each target. Publish the exact archive that passed on all four.

```sh
node tests/qualification/install.test.cjs "$OUTPUT/workrelay-2.0.0.tgz"
```

The required **WorkRelay PR verification** check combines the current Node tests and separate compatibility checks against pinned Ruby-era fixtures and the archived evidence producer. See the [GitHub Actions workflow](../../.github/workflows/verify-pr.yml) and the [v1.0.0 release record](stable/release.md).

Release evidence for this source change is maintained with the release issue: preserve the reviewed source commit, package tarball/integrity, live npm version, Git tag/Release target, and verification results together. The v1.0.0 record above is historical and does not substantiate this release. Use the [installation guide](../installation/npm.md) to smoke-test an installed package and the [standalone runner archive](../standalone-runner/archive.md) for the separate compatibility boundary.
