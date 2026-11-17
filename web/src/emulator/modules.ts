// The two emulator builds the site ships. Both are static files; a page downloads only the
// one it runs on.
import fullUrl from "../generated/emulator_wasm_full.wasm.gz?url";
import smallUrl from "../generated/emulator_wasm.wasm.gz?url";

export type EmulatorBuild = "small" | "full";

export const MODULE_URLS: Record<EmulatorBuild, string> = {
  small: smallUrl,
  full: fullUrl,
};

/** Whether this page can run the full build, which needs shared memory. */
export function canRunFull(): boolean {
  return typeof SharedArrayBuffer !== "undefined" && globalThis.crossOriginIsolated === true;
}
