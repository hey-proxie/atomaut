# A SessionStart hook of a worker's settings adds this to its `CLAUDE_ENV_FILE`, which Claude Code runs in the shell of each Bash command, before the command (HEY-612).
# The shell moves itself into the `commands` group of its run's scope, whose memory limit is that of all the run's bare commands, so the kernel kills a command there and never the agent.
# A shell that cannot move, as in a scope with no groups, runs where it is. The two `ATOMAUT_CGROUP_*` variables name other paths for a test.
atomaut_scope=
while IFS= read -r atomaut_line; do
  case $atomaut_line in 0::*) atomaut_scope=${atomaut_line#0::} ;; esac
done 2>/dev/null < "${ATOMAUT_CGROUP_OF_SHELL:-/proc/$$/cgroup}"
atomaut_scope=${atomaut_scope%/agent}
atomaut_scope=${atomaut_scope%/commands}
case $atomaut_scope in
  */agent-org-run-*.scope)
    if { echo $$ >| "${ATOMAUT_CGROUP_ROOT:-/sys/fs/cgroup}$atomaut_scope/commands/cgroup.procs"; } 2>/dev/null; then
      # Under a memory limit Node takes a heap of about 2 GB, and `tsc --noEmit` aborts. A heap size the caller named is kept.
      case ${NODE_OPTIONS:-} in
        *--max?old?space?size* | *--max?heap?size*) ;;
        *) export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--max-old-space-size=5120" ;;
      esac
    fi
    ;;
esac
unset atomaut_scope atomaut_line
