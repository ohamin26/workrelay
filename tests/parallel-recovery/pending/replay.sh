#!/bin/sh
# Reuse the original archive, lockfile and compiler in a disposable lab.
set -eu
cd "$(git rev-parse --show-toplevel)"
here="$PWD/tests/parallel-recovery/pending"
mode=${1:-measure}
case "$mode" in build|sample|measure) ;; *) echo 'Expected build, sample or measure' >&2; exit 1 ;; esac
if [ "$mode" != build ]; then test "$(uname -sm)" = 'Darwin arm64'; fi
image='node:22.23.1-bookworm@sha256:5647be709086c696ff32edaaf1c70cd26d1da6ab2b39c32f3c7b4c4a31957e37'
log=$(mktemp "${TMPDIR:-/tmp}/wr152-build.XXXXXXXX")
sh "$here/../replay.sh" build > "$log" || { cat "$log" >&2; exit 1; }
root=$(head -n 1 "$log")
echo "$root"
cd "$root/lab"
cp "$here/pending.mts" .
node "$here/extend.cjs"
./node_modules/.bin/tsc --noEmit --strict --skipLibCheck --noUncheckedIndexedAccess \
  --module NodeNext --target ES2022 --types node pending-run.ts pending.mts
node build-three.cjs
cd out
node -e 'require("node:assert/strict").deepEqual(require("./build.json").filter(b => b.engine !== "pending"), require(process.argv[1]))' "$here/../build.json"
cp "$here/check.cjs" .
sh compile.sh
if [ "$mode" = build ]; then exit 0; fi
COPYFILE_DISABLE=1 tar --no-xattrs --exclude='*.node' -cf "$root/runtime.tar" .
linux() {
  docker run --rm --network none --user node --workdir /tmp -i "$image" \
    sh -ec 'mkdir lab; cd lab; tar -xf -; sh compile.sh; node "$1" "$2"' sh "$1" "$2" < "$root/runtime.tar"
}
node bench.cjs check
node check.cjs
linux bench.cjs check
linux check.cjs check
node bench.cjs "$mode" > "$root/darwin.jsonl"
linux bench.cjs "$mode" > "$root/linux.jsonl"
cd "$root"
if [ "$mode" = measure ]; then
  node "$here/report.cjs" darwin.jsonl linux.jsonl > results.ko.md
  node "$here/report.cjs" --json darwin.jsonl linux.jsonl > stats.json
fi
echo "Results in $root"
