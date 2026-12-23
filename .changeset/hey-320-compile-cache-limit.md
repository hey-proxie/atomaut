---
"atomaut": minor
---

New command `atomaut prune-compile-cache` limits Node's shared compile cache (`~/.cache/node-compile-cache`): the folder of a Node version no installed or running program uses goes whole, and in a used one the entries neither written nor read for 7 days. It only lists unless it is started with `--timer`, and the entries already there when it first ran wait for `--allow-clearing`. No unit runs it yet.

Every run and session the board starts now has its own compile cache inside its private `TMPDIR`. If your `~/.zshenv` exports `NODE_COMPILE_CACHE`, write it as `export NODE_COMPILE_CACHE="${NODE_COMPILE_CACHE:-$HOME/.cache/node-compile-cache}"`, or runs keep using the shared cache; `host:check` notes it.
