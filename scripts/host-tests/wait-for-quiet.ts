#!/usr/bin/env node
/**
 * Waits until a runner's disk is quiet enough for the memory host tests (HEY-474): `node scripts/host-tests/wait-for-quiet.ts <pressure file> <looks>`, 5 s apart. The work is in {@link main}.
 */
import { main } from "./wait-for-quiet-program.ts";

await main(process.argv.slice(2));
