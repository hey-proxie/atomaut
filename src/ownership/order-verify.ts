#!/usr/bin/env node
import { main } from "./order-verify-program.ts";

try {
  process.exit(main());
} catch (error) {
  process.stderr.write(`order:verify failed: ${String((error as Error)?.message ?? error)}\n`);
  process.exit(2);
}
