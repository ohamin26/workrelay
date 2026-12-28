#!/bin/sh
# Run both systems serially on the same arm64 Mac. No authenticated clients required.
set -eu
cd "$(git rev-parse --show-toplevel)"
here="$PWD/tests/dispatch-recovery"
image='node:22.23.1-bookworm@sha256:5647be709086c696ff32edaaf1c70cd26d1da6ab2b39c32f3c7b4c4a31957e37'
test "$(node -p process.version)" = v22.23.1
test "$(uname -sm)" = 'Darwin arm64'
dest=$(mktemp -d "${TMPDIR:-/tmp}/wr154.XXXXXXXX")
echo "$dest"
node "$here/build.cjs" "$dest/runtime"
cd "$dest/runtime"
COPYFILE_DISABLE=1 tar --no-xattrs -cf "$dest/runtime.tar" .
linux() {
  docker run --rm --init --network none --user node --workdir /tmp -i "$image" \
    sh -ec 'mkdir bench; cd bench; tar -xf -; sh compile.sh; node bench.cjs "$1"' sh "$1" < "$dest/runtime.tar"
}
sh compile.sh
node bench.cjs cross > "$dest/darwin-cross.log"
linux cross > "$dest/linux-cross.log"
node bench.cjs 12 > "$dest/darwin.jsonl"
linux 12 > "$dest/linux.jsonl"
cd "$dest"
node "$here/report.cjs" darwin.jsonl linux.jsonl > results.ko.md
node "$here/report.cjs" --json darwin.jsonl linux.jsonl > stats.json
echo "Results in $dest"
