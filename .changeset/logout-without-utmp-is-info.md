---
"atomaut": patch
---

The monitoring no longer counts sshd's `syslogin_perform_logout: logout() returned an error` as an error. A host with no `/run/utmp` logs it at the end of every login with a terminal. Run `atomaut update` on a host for its monitoring to take the change.
