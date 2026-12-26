#!/usr/bin/env node
import { main } from "./app-token-program.ts";

void main(process.argv.slice(2), process.env).then((code) => { process.exitCode = code; });
