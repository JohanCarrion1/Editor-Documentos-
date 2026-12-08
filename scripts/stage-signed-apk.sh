#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 6 ]]; then
  echo "Usage: $0 VERSION COMMIT UNSIGNED_APK APKSIGNER KEYSTORE PASSWORD_FILE" >&2
  exit 2
fi

version=$1
commit=$2
unsigned=$3
signer=$4
key=$5
password_file=$6
tag="apk-$version"
tmp=$(mktemp -d)
cleanup() {
  if [[ -d "$tmp/source" ]]; then git worktree remove --force "$tmp/source"; fi
  rm -rf "$tmp"
}
trap cleanup EXIT
signed="$tmp/Editor-Documentos-Android.apk"

"$signer" sign --ks "$key" --ks-key-alias editor --ks-pass "file:$password_file" \
  --v4-signing-enabled false --out "$signed" "$unsigned"
scripts/verify-android-cert.sh "$signer" "$signed"
git worktree add --detach "$tmp/source" "$commit"
cp "$signed" "$tmp/source/Editor-Documentos-Android.apk"
git -C "$tmp/source" add Editor-Documentos-Android.apk
git -C "$tmp/source" commit -m "Stage signed Android APK $version"
git tag "$tag" "$(git -C "$tmp/source" rev-parse HEAD)"
git push origin "refs/tags/$tag"
