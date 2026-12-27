#!/bin/sh
set -eu
case $(uname -s) in
  Darwin) set -- -bundle -undefined dynamic_lookup ;;
  Linux) set -- -shared ;;
  *) exit 1 ;;
esac
include=${WORKRELAY_NODE_INCLUDE:-$(dirname "$(dirname "$(command -v node)")")/include/node}
if [ ! -f "$include/node_api.h" ]; then include=/usr/local/include/node; fi
cc -O2 -Wall -Wextra -Werror -fPIC "$@" -I "$include" -o flock.node flock.c
for dir in ts0 ts1 ts2 tg0 tg1 tg2; do cp flock.node "$dir/flock.node"; done
