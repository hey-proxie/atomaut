#!/usr/bin/env node
import { main } from "./chats-program.ts";

process.exitCode = main(process.argv.slice(2));
