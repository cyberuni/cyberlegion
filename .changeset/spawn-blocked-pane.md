---
'cyberlegion': patch
---

`unit spawn` no longer types its first message into a trust dialog it does not recognize, or into the shell of a harness that exited. It rings nothing, exits non-zero, and says what a person must do. The launch line now ends with an echo that marks the exit.
