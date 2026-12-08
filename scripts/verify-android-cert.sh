#!/usr/bin/env bash
set -euo pipefail
certificate=$( "$1" verify --print-certs "$2" | awk '/certificate SHA-256 digest:/ {print $NF}' )
expected=$(cat scripts/android-cert.sha256)
if [[ "$certificate" != "$expected" ]]; then
  echo 'The APK certificate differs from the configured signing certificate.' >&2
  exit 1
fi
