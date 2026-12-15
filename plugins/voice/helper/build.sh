#!/bin/sh
# Builds, signs and installs VoiceHelper.app, the voice plugin's one native piece (HEY-72).
#
#   sh plugins/voice/helper/build.sh
#
# Run it on the Mac that will use voice on its speakers. It needs `swiftc` (the Xcode command line tools: xcode-select --install).
#
# SIGNING. The app is signed ad hoc (`-`) with the hardened runtime and the audio-input entitlement, which needs no certificate. To sign with an Apple Development identity instead, name it:
#   VOICE_HELPER_SIGN_IDENTITY="Apple Development: Your Name (TEAMID)" sh plugins/voice/helper/build.sh
# Under ad-hoc signing, a change to the source asks for the microphone grant again, because macOS ties the grant to the signature. So this script does nothing when the source, the Info.plist,
# the entitlements and the identity are the same as the installed app's, and an `agent-org update` never re-signs it: the grant stays.
#
# WHERE. $HOME/Library/Application Support/agent-org/VoiceHelper.app, a path that does not change with an agent-org update (the tool's own folder changes with each version).
# VOICE_HELPER_INSTALL_DIR names another folder, which is what CI uses.
set -eu

if [ "$(uname -s)" != "Darwin" ]; then
  echo "build.sh: VoiceHelper.app is a macOS app, and this machine is $(uname -s)" >&2
  exit 1
fi
if ! command -v swiftc >/dev/null 2>&1; then
  echo "build.sh: swiftc is not installed: install the Xcode command line tools with 'xcode-select --install', then run this again" >&2
  exit 1
fi

here=$(cd "$(dirname "$0")" && pwd)
install_dir=${VOICE_HELPER_INSTALL_DIR:-"$HOME/Library/Application Support/agent-org"}
identity=${VOICE_HELPER_SIGN_IDENTITY:--}
app="$install_dir/VoiceHelper.app"
stamp="$app/Contents/Resources/source.sha256"

wanted=$({ printf 'identity=%s\n' "$identity"; cat "$here/VoiceHelper.swift" "$here/Info.plist" "$here/VoiceHelper.entitlements"; } | shasum -a 256 | cut -d' ' -f1)

if [ -f "$stamp" ] && [ "$(cat "$stamp")" = "$wanted" ] && codesign --verify --strict "$app" >/dev/null 2>&1; then
  echo "VoiceHelper.app is up to date at $app (nothing changed, so the microphone grant stays)"
  exit 0
fi

work=$(mktemp -d "${TMPDIR:-/tmp}/voice-helper.XXXXXX")
trap 'rm -rf "${work:?}"' EXIT
bundle="$work/VoiceHelper.app"
mkdir -p "$bundle/Contents/MacOS" "$bundle/Contents/Resources"

swiftc -O -swift-version 5 -o "$bundle/Contents/MacOS/VoiceHelper" "$here/VoiceHelper.swift"
cp "$here/Info.plist" "$bundle/Contents/Info.plist"
printf '%s\n' "$wanted" > "$bundle/Contents/Resources/source.sha256"
codesign --force --options runtime --entitlements "$here/VoiceHelper.entitlements" --identifier io.github.agent-org.voice-helper --sign "$identity" "$bundle"
codesign --verify --strict "$bundle"

mkdir -p "$install_dir"
rm -rf "${app:?}"
mv "$bundle" "$app"
echo "VoiceHelper.app is built and signed at $app"
if pgrep -x VoiceHelper >/dev/null 2>&1; then
  echo "A VoiceHelper of the old build is still running. It quits 60 s after the listener stops: run 'agent-org stop listener', wait a minute, then 'agent-org start listener'."
fi
echo "Turn it on once: set \"capture\": \"helper\" in the project's messaging, start the listener, and allow VoiceHelper under System Settings > Privacy & Security > Microphone."
