#!/usr/bin/env node
import { mergeBatchCommand } from "../../src/merge-batch/merge-batch-command.ts";

process.exit(await mergeBatchCommand(process.argv.slice(2)));
