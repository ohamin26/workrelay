#!/bin/sh
# Run from a full WorkRelay checkout, with Node 22.23.1 and a C compiler.
# Only the disposable lab installs the old dependency set.
set -eu
cd "$(git rev-parse --show-toplevel)"
here=tests/parallel-recovery
base=6cef6f96fbd1cdd6e4fa7a6c850fc3acba06e1c9
prior=fcda41ff9861a2590543dfef63197af50abcb53a
study=fd91179d7916589264034bd12052fc4ff3e317d3
image='node:22.23.1-bookworm@sha256:5647be709086c696ff32edaaf1c70cd26d1da6ab2b39c32f3c7b4c4a31957e37'
test "$(node -p process.version)" = v22.23.1
for ref in "$base" "$prior" "$study"; do
  git cat-file -e "$ref^{commit}" || { echo "Missing commit $ref. See README.ko.md." >&2; exit 1; }
done
mode=${1:-measure}
case "$mode" in build|sample|measure) ;; *) echo 'Expected build, sample or measure' >&2; exit 1 ;; esac
if [ "$mode" != build ]; then
  test "$(uname -sm)" = 'Darwin arm64' || { echo 'Use an arm64 Mac for the recorded two-OS protocol.' >&2; exit 1; }
fi
root=$(mktemp -d "${TMPDIR:-/tmp}/wr146-replay.XXXXXXXX")
echo "$root"
mkdir "$root/lab"
git archive "$base" packages/workrelay/src packages/workrelay/native tests/supervision/agent.test.cjs tests/supervision/recovery.test.cjs tests/supervision/decision.test.cjs tests/supervision/consent.test.cjs tests/supervision/README.ko.md docs/architecture/roadmap.ko.md > "$root/base.tar"
git archive "$prior" package.json package-lock.json scripts/build-candidates.cjs scripts/notices \
  packages/workrelay/src/feasibility/graph-checkpointer.ts \
  packages/workrelay/src/feasibility/probe-directory.ts > "$root/prior.tar"
git archive "$study:$here/lab" > "$root/study.tar"
for file in base prior study; do tar -xf "$root/$file.tar" -C "$root/lab"; done
cp "$here/report.cjs" "$root/"
cd "$root/lab"
npm ci --ignore-scripts --no-audit --no-fund
./node_modules/.bin/tsc --noEmit --strict --skipLibCheck --noUncheckedIndexedAccess \
  --module NodeNext --target ES2022 --types node run.ts tg.ts ts.ts
node build.cjs
cp compile.sh out/
cd out
sh compile.sh
if [ "$mode" = build ]; then exit 0; fi
COPYFILE_DISABLE=1 tar --no-xattrs --exclude='*.node' -cf "$root/runtime.tar" .
linux() {
  docker run --rm --network none --user node --workdir /tmp -i "$image" \
    sh -ec 'mkdir lab; cd lab; tar -xf -; sh compile.sh; node bench.cjs "$1"' sh "$1" < "$root/runtime.tar"
}
node bench.cjs check
linux check
node bench.cjs "$mode" > "$root/darwin.jsonl"
linux "$mode" > "$root/linux.jsonl"
cd "$root"
if [ "$mode" = measure ]; then
  node report.cjs darwin.jsonl linux.jsonl > results.ko.md
  node report.cjs --json darwin.jsonl linux.jsonl > stats.json
fi
echo "Results in $root"
