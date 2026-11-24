#!/usr/bin/env bash
# Build an emulator module for the browser.
#
# usage: scripts/build-wasm.sh          the small build: the site's services, wasm32-wasip1
#        scripts/build-wasm.sh --full   the full build: every service, threads, wasm32-wasip1-threads
#
# Needs WASI_SDK_PATH: an unpacked wasi-sdk (https://github.com/WebAssembly/wasi-sdk/releases).
# Its clang and C library compile the C code in the build (ring, QuickJS, aws-lc); the
# compiler macOS ships has no WebAssembly C library.
set -euo pipefail

: "${WASI_SDK_PATH:?set WASI_SDK_PATH to an unpacked wasi-sdk, see the README}"

TARGET=wasm32-wasip1
FLAGS="--remap-path-prefix=${HOME}=/build"
TARGET_DIR=target
if [[ "${1:-}" == "--full" ]]; then
  TARGET=wasm32-wasip1-threads
  # Shared memory needs a maximum; 4 GiB is all a 32-bit module can address.
  FLAGS="${FLAGS} --cfg emulator_full -C link-arg=--max-memory=4294967296"
  # Its own target folder, so switching builds does not rebuild everything.
  TARGET_DIR=target/full
fi
var="$(echo "$TARGET" | tr '-' '_')"

export "CC_${var}=${WASI_SDK_PATH}/bin/clang"
export "CXX_${var}=${WASI_SDK_PATH}/bin/clang++"
export "AR_${var}=${WASI_SDK_PATH}/bin/llvm-ar"
export "CFLAGS_${var}=--sysroot=${WASI_SDK_PATH}/share/wasi-sysroot -ffile-prefix-map=${HOME}=/build"
export "CXXFLAGS_${var}=--sysroot=${WASI_SDK_PATH}/share/wasi-sysroot -ffile-prefix-map=${HOME}=/build"
export WASI_SDK="${WASI_SDK_PATH}"  # rquickjs-sys reads this name
export RUSTFLAGS="${RUSTFLAGS:-} ${FLAGS}"
export CARGO_TARGET_DIR="${TARGET_DIR}"

cd "$(dirname "$0")/../.."
cargo build -p emulator-wasm --target "$TARGET" --release
echo "built ${TARGET_DIR}/${TARGET}/release/emulator_wasm.wasm"
