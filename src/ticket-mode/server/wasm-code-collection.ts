/**
 * module: the board's process runs without V8's collection of WebAssembly code (HEY-650)
 */
import { setFlagsFromString } from "node:v8";

/**
 * Turns V8's collection of WebAssembly code off for the whole process, every thread of it included.
 *
 * The collection can free one import wrapper twice when several threads use WebAssembly, and the process then dies of SIGTRAP (nodejs/node#66366). Node strips the types of a `.ts` file with WebAssembly, so each
 * thread that loads one is exposed. It costs about 45 MB that does not grow. Once the Node in use has V8's fix 9b8ca54d5a, remove this call, its test and the same flag in `scripts/rstest/rstest.config.ts` together.
 */
export function stopWasmCodeCollection(): void {
  setFlagsFromString("--no-wasm-code-gc");
}
