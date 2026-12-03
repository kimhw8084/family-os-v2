# Private startup and recovery slice — 2026-12-02

Reviewed the private launcher and found that the active development script validated the bind address and port after taking its service lock but before registering cleanup. An invalid configuration could exit while leaving a stale lock. The launcher now validates bind and port before creating the lock and registers cleanup immediately after acquiring it.

The new regression tests reject a public bind address and an invalid port, and assert that neither leaves a lock directory. The focused synthetic suite also exercises PL092 encrypted backup and recovery plus Tailscale route configuration boundaries. Result: 8 passed, 0 failed, 0 skipped. Bash syntax checks pass for install, start, backup, restore and Tailscale serve scripts. Exact output: evidence/logs/private-launcher-recovery-20261202.log (SHA-256 7c4d9771c62f930d597cae746322621e4d256f7b8a1fd9323d022364794640ca).

The Tailscale tests use a fake CLI and local HTTP fixture. No Tailscale executable is installed, and no actual private HTTPS route, household host, phone, push notification or recovery event was observed. The public-source run temporarily used the active checkout's installed development dependencies for the SQLite backup test; the dependency symlink was removed afterward. No R1 requirement or gate is promoted by this slice.
