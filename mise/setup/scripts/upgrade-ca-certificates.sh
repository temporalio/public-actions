#!/usr/bin/env bash
if ! command -v apt-get >/dev/null; then
  echo "apt-get not found; skipping ca-certificates upgrade"
  exit 0
fi
SUDO=""
if [[ $EUID -ne 0 ]]; then
  SUDO="sudo"
fi
if ! { $SUDO apt-get -o DPkg::Lock::Timeout=60 update -qq &&
       $SUDO apt-get -o DPkg::Lock::Timeout=60 install -y -qq --only-upgrade ca-certificates; }; then
  echo "::error::Failed to upgrade ca-certificates; refusing to continue with a possibly stale trust store"
  exit 1
fi
dpkg-query -W -f='${Package} ${Version}\n' ca-certificates
