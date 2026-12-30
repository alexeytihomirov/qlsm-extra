# Restore from server recordings

The server records every player during a match. When the match ends, the
recordings are packed, and `!restore match` can put the match back to any second
of it: positions, speed, view, health, armor, weapons, ammo, score, items with
their respawn times and the match clock.

This part is optional. [match_restore](match-restore.md) works without it.

## What you need

- minqlxtended **v1.1.1** and the `match_restore` plugin from this repository.
- `match_demos.py` from the **v1.1.1 tag** of
  [minqlxtended-plugins](https://github.com/tjone270/minqlxtended-plugins/tree/v1.1.1).
  The version in its `master` branch is for a newer minqlxtended and refuses to
  load on v1.1.1.
- [Node.js](https://nodejs.org) 22 or newer. `node --version` must work for the
  user the server runs under.

## Install

1. Download `ql-server-plugins-recordings.zip` from the
   [latest release](https://github.com/alexeytihomirov/ql-server-plugins/releases/latest)
   and unpack it into the `minqlxtended-plugins` folder. `qlmatch_packer.py` now
   lies next to `essentials.py`, with a `qlmatch-packer` folder beside it.
2. In `server.cfg` (or the start command) switch recording on and add both
   plugins, in any order. `qlmatch_packer_cmd` is a helper, do not list it.

   ```
   set sv_demoRecord 1
   set qlx_plugins "plugin_manager, essentials, match_restore, match_demos, qlmatch_packer"
   ```
3. Restart the server.

After a match, `<fs_homepath>/demos` contains, a few seconds later:

| File | What it is |
|------|------------|
| `<match>_<map>_p<slot>_<name>_....dm_91` | One recording per player, playable in Quake Live. |
| `<match>_<map>.qlmatch` | All of them in one file. |
| `<match>_<map>.replay.json.gz` | What `!restore match` reads. |
| `<match>.packer.log` | What the packer did. Look here when a file is missing. |

Nothing is deleted automatically: watch the free disk space.

## Restore

Start a match on the same map with the same players, then:

```
!restore match list
!restore match 1 5:30
!unpause
```

`1` is the number from the list (newest first), `5:30` the time on the match
clock; `2:34.5` works too. The match is paused, so you can try another time
before `!unpause`. Permission level 5 is needed, as for every `!restore` command.

Players are matched by their Steam account. If somebody plays from another
account, name the pairs first: `!restore players 0:3 1:0` puts recorded slot 0
into slot 3 of the server and recorded slot 1 into slot 0. `!restore players
clear` removes the pairs.

## Settings

| Cvar | Default | Meaning |
|------|---------|---------|
| `sv_demoRecord` | `0` | `1` records matches (minqlxtended itself). |
| `sv_demoDir` | `demos` | Folder of the recordings inside `fs_homepath`. |
| `qlx_qlmatchNameTemplate` | empty | Another name for the `.qlmatch` file, for example `{date}_{map}_{players}`. |
| `qlx_qlmatchPackerPath` | `/home/ql/qlmatch-packer/pack.mjs` | Another place for the packer. When that file does not exist, the packer from the zip is used. |

## Limits

- **Bots are not recorded.** A bot, or a player whose recording is missing, is
  only known from what the others saw: position and weapon in hand, but 100
  health, no armor and a default set of weapons. Items such a player took out of
  sight are restored as available.
- A powerup that has not appeared yet since the match start is not known.
- A time with no recorded data (the server stalled, for example) is refused with
  the nearest usable times.
- The time shown by `!restore match list` includes pauses.
- A match in which something was restored is recorded, but do not restore from
  that recording: its clock jumps.
- Rockets, grenades and other shots in the air are not restored.
- **Demos recorded by players on their own computers do not work.** Only the
  recordings made by the server are used.
- Tested only in duel and free for all. Team modes were not tested.
