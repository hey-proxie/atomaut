#!/usr/bin/env node
import { main } from "./crash-recover/crash-recover-program.ts";

try {
  process.exit(await main());
} catch (error) {
  process.stderr.write(`crash-recover: ${String((error as Error)?.stack ?? error)}\n`);
  process.exit(70);
}
