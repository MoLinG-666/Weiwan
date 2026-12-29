#!/bin/sh
set -eu
unset NODE_OPTIONS NODE_PATH
cd "$(dirname "$(readlink -f "$0")")"
exec ./node ./desktop.cjs
