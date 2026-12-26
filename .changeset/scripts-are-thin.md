---
"atomaut": patch
---

Each command is now a small script that starts it and a module that holds its code. Command names, flags and exit codes are as before. A command run by its file instead of its name has a new path under `src/commands/`.
