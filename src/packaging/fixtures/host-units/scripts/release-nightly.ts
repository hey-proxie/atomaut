/**
 * This script reaches `gh` only through the script it spawns, so a walk that follows imports alone would call this unit clean.
 */
import { spawnSync } from "node:child_process";

spawnSync("npm", ["run", "corpus:release"], { stdio: "inherit" });
