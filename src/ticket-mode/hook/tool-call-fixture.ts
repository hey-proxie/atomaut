/**
 * The verdict of a Bash command and the connectors that allow reads, shared by the hook's tool-call test files.
 */
import { toolVerdict } from "../hook.ts";

export const bash = (command: string) => toolVerdict("Bash", { command }).code;
export const FAKE_READS = [/^mcp__fake__(get|list|search|extract)_/];
