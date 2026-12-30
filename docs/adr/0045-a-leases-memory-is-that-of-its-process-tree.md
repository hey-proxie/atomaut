# A lease's memory is that of its process tree, by cgroup

The board read a lease's memory from the one scope `budget run` made for it, and read none for a person's shell, which gets no scope. A command that starts its work in another scope (`systemd-run --user --scope`, as a Foresay reading does) then looked idle: 11 GB of browsers was booked, shown and learnt as 0.1 GB. The board now follows the holder's descendants through `/proc` at each look, and counts every cgroup they run in, each once.

## Considered options

- **Have each command name its scopes after its lease**, as break-check does. It needs every command in every repository to know the rule, and one that does not is missed in silence, on the host this is meant to protect.
- **Add up the memory of the processes only.** It needs no rule for cgroups, but it counts shared pages twice or not at all, misses tmpfs, and misses a process whose parent has ended.

## Consequences

- The same tree gives the cores a lease uses outside its own scope. A shared cgroup has no CPU figure for one lease, so the lease's cores are then "not seen"; the holder's own shared cgroup is left out without that.
- A cgroup that also holds processes of others is not the lease's. The private memory of the lease's own processes in it is counted instead, which leaves out shared and tmpfs pages.
- A use that cannot be read is "not seen". It is never 0, and never learnt.
- Each look also lists `/proc` once while a lease with a live holder stands.
