# rquickjs-sys for wasm32-wasip1-threads

This is rquickjs-sys 0.14.0 from crates.io (MIT), unchanged except for one added file:
`src/bindings/wasm32-wasip1-threads.rs`, a copy of `src/bindings/wasm32-wasip1.rs`.

The crate selects its pre-generated bindings by target name and ships none for
`wasm32-wasip1-threads`. Both targets are 32-bit WASI preview 1 with the same C ABI, so the
same bindings apply. The full browser build (`web/scripts/build-wasm.sh --full`) uses this
copy through `[patch.crates-io]` in the root `Cargo.toml`.
