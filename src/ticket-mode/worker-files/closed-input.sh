# A SessionStart hook of a worker's settings adds this to its `CLAUDE_ENV_FILE`, which Claude Code runs in the shell of each Bash command, before the command (HEY-430).
# A command that reads input nobody gives then ends at once. The command itself, which the permission checks and the hook read, is as the worker wrote it.
exec < /dev/null
