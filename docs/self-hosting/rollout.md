# WorkRelay release workflow

[English](rollout.md) | [한국어](rollout.ko.md)

## Before a package release

1. Check the source commit and package version in `packages/workrelay/package.json`. The skill version in `skills/workrelay/VERSION` is tracked separately.
2. On macOS or Linux with Node.js 22 or later, run `npm ci --ignore-scripts`, `npm test`, then `npm run build` from the repository root. Rebuild after changing any build input or either version.
3. For a local package, run `npm run pack:workrelay -- --out-dir "$WORKRELAY_BUILD_DIR"` with an empty output directory. Test on the platform and CPU you built for. Packaging checks the build record at `.candidate/qualification/build.json` for mixed inputs or files. The record stays out of the released archive.

## Publishing one archive for macOS and Linux

1. On macOS and glibc-based Linux, build from the same commit on both arm64 and x64. On each target, set `NATIVE` to the absolute path of an empty directory and run the command below with Node.js 22 and a C compiler.

   ```sh
   node scripts/build-lock.cjs --prebuild "$NATIVE"
   ```

2. Gather the four directories (`darwin-arm64`, `darwin-x64`, `linux-arm64`, `linux-x64`) with their `flock.node` and `build.json` files. On a host where you ran `npm run build`, point `NATIVE` at their common parent and `OUTPUT` at a separate empty directory.

   ```sh
   npm run pack:workrelay -- --out-dir "$OUTPUT" --prebuilds "$NATIVE"
   ```

3. Copy the same archive to all four targets and compare SHA-512 digests. Adjust the version in the example and run the install, reinstall, and recovery checks on each target.

   ```sh
   node tests/qualification/install.test.cjs "$OUTPUT/workrelay-2.0.0.tgz"
   ```

4. Get separate approval for the verified archive and its matching Git tag and commit before publishing. Keep existing versions and tags for rollback. Record the source commit, archive and integrity, live npm version, GitHub Release tag and commit, and test results in the release issue. Confirm the published package using the [install guide](../installation/npm.md).

## Compatibility checks

The required [WorkRelay PR verification](../../.github/workflows/verify-pr.yml) checks current Node.js behavior and compatibility with the Ruby test fixtures and archived `orchestrator` output. To run the standalone tool compatibility check locally, build WorkRelay, make Ruby and the [pinned fixture commit](https://github.com/ohamin26/workrelay/tree/6e75e1d7fe92a3b34138709376ff8e40301644f3) available, and pass the executable from the `standalone-runner-v0.1.0` checkout.

```sh
RUNNER_DIR="/path/to/standalone-runner-checkout"
npm run test:runner-compat -- "$RUNNER_DIR/bin/orchestrator"
```

See the [separate compatibility guide](../standalone-runner/archive.md) for existing `orchestrator` installations. Keep the tool's state outside the skill installation.
