# A SessionStart hook of a worker's settings adds this to its `CLAUDE_ENV_FILE`, which Claude Code runs in the shell of each Bash command, before the command (HEY-612).
# The shell moves itself into its run's bare scope, `<unit>-bare-<time>.scope` beside the run's `<unit>-<time>.scope`, which weighs little against the agent's and holds all the run's bare commands to one memory limit (HEY-676).
# With no such scope it moves into the `commands` group of the run's scope, which has that limit too, so the kernel kills a command there and never the agent.
# A shell that cannot move, as in a scope with no groups, runs where it is. The two `ATOMAUT_CGROUP_*` variables name other paths for a test.
atomaut_scope=
while IFS= read -r atomaut_line; do
  case $atomaut_line in 0::*) atomaut_scope=${atomaut_line#0::} ;; esac
done 2>/dev/null < "${ATOMAUT_CGROUP_OF_SHELL:-/proc/$$/cgroup}"
atomaut_scope=${atomaut_scope%/agent}
atomaut_scope=${atomaut_scope%/commands}
case $atomaut_scope in
  */agent-org-run-*.scope)
    case $atomaut_scope in
      */agent-org-run-*-bare-*.scope) atomaut_bare=$atomaut_scope ;;
      *) atomaut_bare=${atomaut_scope%-*}-bare-${atomaut_scope##*-} ;;
    esac
    atomaut_root=${ATOMAUT_CGROUP_ROOT:-/sys/fs/cgroup}
    if { echo $$ >| "$atomaut_root$atomaut_bare/cgroup.procs"; } 2>/dev/null || { echo $$ >| "$atomaut_root$atomaut_scope/commands/cgroup.procs"; } 2>/dev/null; then
      # Under a memory limit Node takes a heap of about 2 GB, and `tsc --noEmit` aborts. A heap size the caller named is kept.
      case ${NODE_OPTIONS:-} in
        *--max?old?space?size* | *--max?heap?size*) ;;
        *) export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--max-old-space-size=5120" ;;
      esac
    fi
    ;;
esac
unset atomaut_scope atomaut_bare atomaut_root atomaut_line
