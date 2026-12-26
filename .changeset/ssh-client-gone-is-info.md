---
"atomaut": patch
---

sshd's `Read error from remote host ... No route to host` and `... Connection timed out`, from a login session or `ssh.service`, are no longer counted as errors: a laptop that went to sleep causes them. The same line ending `Connection reset by peer` stays an error.
