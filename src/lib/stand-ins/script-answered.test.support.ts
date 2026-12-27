/**
 * Test support: what a stand-in says for a `node <script> <words>` that the code under test starts and waits for, by running the script's own synchronous entry here (`stand-in-programs.test.support.ts`).
 */
import type { Restore, Streams } from "./script-answered.test.support.types.ts";

/** What `process.exit` throws while the script's entry runs here. */
class Exited {
  readonly code: number;
  constructor(code: number) {
    this.code = code;
  }
}
