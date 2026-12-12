#!/usr/bin/env bash
# Builds tokizora-core for Android (phones + emulators) and generates the Kotlin bindings used by
# apps/android. Run it once after cloning and after every Rust change. Needs an installed NDK and
# `rustup target add aarch64-linux-android x86_64-linux-android`.
set -euo pipefail
cd "$(dirname "$0")/.."

SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
NDK_VERSION="$(sed -n 's/^ *ndkVersion = "\(.*\)"/\1/p' apps/android/app/build.gradle.kts)"
BIN="$(echo "${ANDROID_NDK_HOME:-$SDK/ndk/$NDK_VERSION}"/toolchains/llvm/prebuilt/*/bin)"
[ -d "$BIN" ] || { echo "NDK $NDK_VERSION not found in $SDK/ndk" >&2; exit 1; }
MAIN=apps/android/app/src/main
LIB=libtokizora_uniffi.so
MIN_SDK=28

rm -rf "$MAIN/jniLibs" "$MAIN/kotlin/uniffi"
while read -r target abi; do
  linker="$(echo "CARGO_TARGET_${target}_LINKER" | tr 'a-z-' 'A-Z_')"
  # 16 KB pages: newer phones refuse to load libraries aligned to 4 KB.
  env "$linker=$BIN/${target}${MIN_SDK}-clang" \
    RUSTFLAGS="-C link-arg=-Wl,-z,max-page-size=16384" \
    cargo build --release --lib -p tokizora-uniffi --target "$target"
  mkdir -p "$MAIN/jniLibs/$abi"
  cp "target/$target/release/$LIB" "$MAIN/jniLibs/$abi/"
done <<TARGETS
aarch64-linux-android arm64-v8a
x86_64-linux-android x86_64
TARGETS

# The same library for this computer: unit tests run the real engine without an emulator, and the
# bindings are read from it.
cargo build --release --lib -p tokizora-uniffi
HOST=target/release/libtokizora_uniffi.so
[ "$(uname)" = Darwin ] && HOST=target/release/libtokizora_uniffi.dylib
cargo run --quiet -p tokizora-uniffi --features bindgen --bin uniffi-bindgen -- \
  generate "$HOST" --language kotlin --no-format --out-dir "$MAIN/kotlin"
