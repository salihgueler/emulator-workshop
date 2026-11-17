#!/usr/bin/env bash
# Build the emulator module for the browser.
#
# usage: scripts/build-wasm.sh [cargo build args...]
#
# Needs WASI_SDK_PATH: an unpacked wasi-sdk (https://github.com/WebAssembly/wasi-sdk/releases).
# Its clang and C library compile the C code in the build (ring, QuickJS, aws-lc); the
# compiler macOS ships has no WebAssembly C library.
set -euo pipefail

: "${WASI_SDK_PATH:?set WASI_SDK_PATH to an unpacked wasi-sdk, see the README}"
TARGET="${EMULATOR_WASM_TARGET:-wasm32-wasip1}"
var="$(echo "$TARGET" | tr '-' '_')"

export "CC_${var}=${WASI_SDK_PATH}/bin/clang"
export "CXX_${var}=${WASI_SDK_PATH}/bin/clang++"
export "AR_${var}=${WASI_SDK_PATH}/bin/llvm-ar"
export "CFLAGS_${var}=--sysroot=${WASI_SDK_PATH}/share/wasi-sysroot -ffile-prefix-map=${HOME}=/build"
export "CXXFLAGS_${var}=--sysroot=${WASI_SDK_PATH}/share/wasi-sysroot -ffile-prefix-map=${HOME}=/build"
export RUSTFLAGS="${RUSTFLAGS:-} --remap-path-prefix=${HOME}=/build"

cd "$(dirname "$0")/../.."
cargo build -p emulator-wasm --target "$TARGET" --release "$@"
