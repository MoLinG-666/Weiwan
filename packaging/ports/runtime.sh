#!/usr/bin/env bash
set -euo pipefail
cd "${1:?temporary directory}"
get() {
  if [[ ! -f "$1" ]]; then
    curl --fail --location --retry 3 --silent --show-error "$2" -o "$1.part"
    mv "$1.part" "$1"
  fi
  printf '%s  %s\n' "$3" "$1" | sha256sum -c -
  tar xf "$1"
}
runtime(){
  local archive=node-v24.24.0-$1
  get "$archive" "https://nodejs.org/dist/v24.24.0/$archive" "$2"
}
runtime linux-x64.tar.xz e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17
runtime darwin-arm64.tar.gz a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14
runtime darwin-x64.tar.gz 584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272
get ios.tgz https://github.com/lakutata/libnode/releases/download/v24.20.0/libnode_ios_arm64.tar.gz 983607573d7b97c850a0849eb3f35047722ce350c821d562c85e0bf6e747f77a
