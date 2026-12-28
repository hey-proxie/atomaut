#!/usr/bin/env node
// @ts-check
import { main } from "../../worker-state/command.ts";

try {
  process.exit(await main());
} catch (error: any) {
  process.stderr.write(`worker:state failed: ${String(error?.message ?? error)}\n`);
  process.exit(2);
}
