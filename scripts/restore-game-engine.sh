#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

fail() { printf 'game-engine Outdoor: %s\n' "$*" >&2; exit 1; }

{
  IFS= read -r revision && IFS= read -r archive_sha256 && IFS= read -r module_sha256 && IFS= read -r three ||
    fail 'incomplete game-engine-outdoor.lock'
  if IFS= read -r extra || [[ -n "$extra" ]]; then fail 'unexpected fields in game-engine-outdoor.lock'; fi
} < game-engine-outdoor.lock
[[ "$revision" =~ ^revision=[0-9a-f]{40}$ &&
   "$archive_sha256" =~ ^archive_sha256=[0-9a-f]{64}$ &&
   "$module_sha256" =~ ^module_sha256=[0-9a-f]{64}$ &&
   "$three" =~ ^three=[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail 'invalid game-engine-outdoor.lock'
revision=${revision#revision=}
archive_sha256=${archive_sha256#archive_sha256=}
module_sha256=${module_sha256#module_sha256=}
three=${three#three=}

umask 077
mkdir -p artifacts/game-engine
work="artifacts/game-engine/restore-$$-$RANDOM"
mkdir -- "$work"
trap 'rm -rf -- "$work"' EXIT
archive="$work/outdoor.tar.gz"
override=${GAME_ENGINE_OUTDOOR_ARCHIVE:-}
archive_limit=3145728
if [[ -n "$override" ]]; then
  [[ -f "$override" ]] || fail "local archive does not exist: $override"
  (( $(wc -c < "$override") <= archive_limit )) || fail 'local archive exceeds 3 MiB'
  cp -- "$override" "$archive"
else
  url="https://github.com/long2know/game-engine/releases/download/outdoor-$revision/outdoor-$revision.tar.gz"
  curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    --connect-timeout 15 --max-time 120 --max-filesize "$archive_limit" --retry 2 \
    --output "$archive" "$url" ||
    fail "release archive unavailable: $url (or set GAME_ENGINE_OUTDOOR_ARCHIVE to the locked local archive)"
fi
(( $(wc -c < "$archive") <= archive_limit )) || fail 'archive exceeds 3 MiB'

digest() {
  local sum
  sum=$(sha256sum < "$1")
  printf '%s' "${sum%% *}"
}
[[ "$(digest "$archive")" == "$archive_sha256" ]] || fail 'archive SHA-256 mismatch'
members=$(tar -tzf "$archive") || fail 'invalid Outdoor archive'
[[ "$members" == $'outdoor.js\noutdoor.json\nCREDITS.txt' ]] || fail 'unexpected Outdoor archive inventory'

payload="$work/payload"
mkdir -- "$payload"
for file in outdoor.js outdoor.json CREDITS.txt; do
  tar -xOzf "$archive" -- "$file" > "$payload/$file" || fail "could not extract $file"
  [[ -s "$payload/$file" ]] || fail "missing or empty $file"
done
[[ "$(digest "$payload/outdoor.js")" == "$module_sha256" ]] || fail 'outdoor.js SHA-256 mismatch'
printf '{"schemaVersion":1,"engineRevision":"%s","entry":"outdoor.js","entrySha256":"%s","dependencies":{"three":"%s"},"credits":"CREDITS.txt"}\n' \
  "$revision" "$module_sha256" "$three" > "$work/expected.json"
cmp -s "$work/expected.json" "$payload/outdoor.json" || fail 'outdoor.json does not match the locked revision and metadata'

parent=src/StuntRacer.Browser/wwwroot/engine
destination="$parent/game-engine"
chmod 755 "$payload"
chmod 644 "$payload/"*
mkdir -p -m 755 "$parent"
if [[ ! -L "$destination" && -d "$destination" &&
      -f "$destination/outdoor.js" && ! -L "$destination/outdoor.js" &&
      -f "$destination/outdoor.json" && ! -L "$destination/outdoor.json" &&
      -f "$destination/CREDITS.txt" && ! -L "$destination/CREDITS.txt" ]] &&
    [[ "$(find "$destination" -mindepth 1 -maxdepth 1 | wc -l)" == 3 ]] &&
    cmp -s "$payload/outdoor.js" "$destination/outdoor.js" &&
    cmp -s "$payload/outdoor.json" "$destination/outdoor.json" &&
    cmp -s "$payload/CREDITS.txt" "$destination/CREDITS.txt"; then
  printf 'Verified game-engine Outdoor %s\n' "$revision"
  exit
fi
if [[ -e "$destination" || -L "$destination" ]]; then
  mv -T -- "$destination" "$work/previous"
fi
if ! mv -T -- "$payload" "$destination"; then
  if [[ -e "$work/previous" || -L "$work/previous" ]]; then mv -T -- "$work/previous" "$destination"; fi
  fail 'could not replace the Outdoor staging directory'
fi
printf 'Staged game-engine Outdoor %s\n' "$revision"
