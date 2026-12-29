# A run takes a suite slot only with its cores in hand

[ADR 0043](0043-a-suite-starts-when-the-jobserver-leases-it-its-least-cores.md) replaces the wait for a slot: a suite now waits on its lease, and a slot only records a suite that runs.

ADR 0038 had a run that waited for a suite slot take the slot first and then wait up to 5 minutes for the cores it had given back, so it could hold one of the host's two slots and compute nothing. The order is now cores first, slot second. A run that finds every slot held still gives its cores back. When a slot looks free it books them again before it takes the slot, and gives them back once more if another run was quicker. While it waits for either, it holds neither.

A whole run that starts outside `atomaut budget run` asks for a lease before it waits for a slot, by starting itself again under one (HEY-546). One that names its test files asks for none.

This replaces the order in ADR 0038. Its parking of a lease stands.

## Considered options

- **Keep slot first, with the 5 minute limit.** No slot is lost to a quicker run, but a full host then has slots held by runs that cannot start.
- **One queue in the jobserver for both.** Fair, but a slot is a kernel lock so that it works while the board is away and ends with its holder.

## Consequences

- A free slot can stand empty while every run that wants it waits for cores. A test run that named a least number of cores comes back with what is free, so this lasts only while the host is full. A lease that must get back all it had ([ADR 0043](0043-a-suite-starts-when-the-jobserver-leases-it-its-least-cores.md) says which) can leave some cores unused while they are gathered for it.
- A run can book its cores and lose the slot to a quicker one. It gives them back at once and tries again.
- The limit of 5 minutes, after which a run went on without admission, is gone: a run that waits for cores no longer keeps a slot from anybody.
- With no board, or one of an earlier release that refuses to park, a run waits for its slot as it did before.
