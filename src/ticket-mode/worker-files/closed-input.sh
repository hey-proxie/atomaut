# Claude Code runs this in the shell of each Bash command of a worker, before the command (`CLAUDE_ENV_FILE`, HEY-430).
# A command that reads input nobody gives then ends at once. The command itself, which the permission checks and the hook read, is as the worker wrote it.
exec < /dev/null
# The command is not told where this file is: one that appended to it would change what every later worker runs.
unset CLAUDE_ENV_FILE
