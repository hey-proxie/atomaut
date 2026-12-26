#!/usr/bin/env node
import { printChangedFiles } from "../../lib/git/print-changed-files.ts";

printChangedFiles(process.argv.slice(2));
