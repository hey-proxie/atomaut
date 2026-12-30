#!/usr/bin/env node
import { main } from "./changeset-sweep-gone/changeset-sweep-gone-program.ts";

process.exit(main(process.argv.slice(2)));
