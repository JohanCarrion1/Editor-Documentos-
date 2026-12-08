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
trap 'rm -rf "$tmp"' EXIT
signed="$tmp/Editor-Documentos-Android.apk"

"$signer" sign --ks "$key" --ks-key-alias editor --ks-pass "file:$password_file" \
  --v4-signing-enabled false --out "$signed" "$unsigned"
scripts/verify-android-cert.sh "$signer" "$signed"
gh release create "$tag" "$signed" --draft --target "$commit" \
  --title "APK Android $version" --notes "APK firmado para el flujo de publicación de GitHub Actions."
git tag "$tag" "$commit"
git push origin "refs/tags/$tag"
