# chat_rcon

Runs server console commands from chat:

```
!rcon timelimit 15
```

Install it as described in the [README](../README.md).

- Level 3 and 4 (referee) may run only the commands in `qlx_chatRconRefCommands`.
- Level 5 (admin) may run everything except the commands in
  `qlx_chatRconAdminDeny`. The owner has level 5.
- Everybody else gets "permission denied".

One command per message: a line with `;` is refused. Every use, allowed or not,
is written to the server console with the player's name and SteamID.

The stock `essentials` plugin has its own `!rcon` without these limits. While
`chat_rcon` is loaded it answers instead of that one.

## Settings

| Cvar | Default |
|------|---------|
| `qlx_chatRconEnabled` | `1` (`0` refuses every `!rcon`) |
| `qlx_chatRconRefPerm` | `3` |
| `qlx_chatRconAdminPerm` | `5` |
| `qlx_chatRconRefCommands` | `pause,unpause,abort,map,teamsize,timelimit,fraglimit,g_password,lock,unlock,allready,forceteam,putteam` |
| `qlx_chatRconAdminDeny` | `quit,rconpassword,exec,vstr,alias,bind,system,devmap` |

An empty list means the default list, not "nothing".
