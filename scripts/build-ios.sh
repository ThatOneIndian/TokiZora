#!/usr/bin/env bash
# Builds tokizora-core for iPhone + simulator and generates the Swift bindings used by
# apps/ios/TokizoraCoreKit. Run it once after cloning and after every Rust change.
set -euo pipefail
cd "$(dirname "$0")/.."

PKG=apps/ios/TokizoraCoreKit
LIB=libtokizora_uniffi.a
GEN=target/uniffi-swift
export IPHONEOS_DEPLOYMENT_TARGET=18.0

for target in aarch64-apple-ios aarch64-apple-ios-sim; do
  cargo build --release --lib -p tokizora-uniffi --target "$target"
done

rm -rf "$GEN" "$PKG/TokizoraCoreFFI.xcframework"
mkdir -p "$GEN/headers" "$PKG/Sources/TokizoraCoreKit/Generated"
cargo run --quiet -p tokizora-uniffi --features bindgen --bin uniffi-bindgen -- \
  generate "target/aarch64-apple-ios-sim/release/$LIB" --language swift --out-dir "$GEN"
cp "$GEN/tokizora_uniffi.swift" "$PKG/Sources/TokizoraCoreKit/Generated/"
cp "$GEN/tokizora_uniffiFFI.h" "$GEN/headers/"
cp "$GEN/tokizora_uniffiFFI.modulemap" "$GEN/headers/module.modulemap"

xcodebuild -create-xcframework \
  -library "target/aarch64-apple-ios/release/$LIB" -headers "$GEN/headers" \
  -library "target/aarch64-apple-ios-sim/release/$LIB" -headers "$GEN/headers" \
  -output "$PKG/TokizoraCoreFFI.xcframework"
