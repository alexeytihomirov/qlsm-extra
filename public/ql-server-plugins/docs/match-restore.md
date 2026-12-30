# match_restore

Saves the state of a running match and puts it back later. It restores:

- each player's position, speed, view direction, health, armor, weapons, ammo,
  powerups and score;
- which items are taken and when they come back;
- weapons and powerups lying on the floor after a death;
- the match clock.

Install it as described in the [README](../README.md). All commands need
permission level 5.

## Quick start

### 1. Save the match

While the match is running or paused, type in chat:

```
!restore export
```

You get a short summary. The state itself is written to the server log
as one line of JSON. **Nothing is saved anywhere else**, so copy that line into a
file. In a shell on the server, from the `minqlxtended-plugins` folder:

```
mkdir -p data/checkpoints
grep -a 'export json=' /path/to/homepath/minqlxtended.log | tail -1 | sed 's/.*export json=//' > data/checkpoints/final.json
```

`/path/to/homepath` is the server's `fs_homepath`. The file name without `.json`
is the name of the saved match, here `final`. The file survives a server restart.

### 2. Restore it

1. Load the same map with the same factory.
2. Get the same players into the game. They are matched by SteamID; if one is
   missing, nothing is restored and you are told who.
3. Ready up and let the match start. Restoring does not work in warmup, because
   the game cannot be paused there. Restore right after the start, before
   players pick up items (see [Limits](#limits)).
4. Type in chat:

   ```
   !restore test final
   ```

   The match is restored and **stays paused**.
5. When everyone is ready:

   ```
   !unpause
   ```

   The game counts down five seconds and goes on from the saved moment.

If the match is already paused when you restore, that is fine: it stays paused.
You can restore again as many times as you like before `!unpause`.

## Building a state by hand

If you have no saved state, you can type one in. This moves player 0 and gives
them a rocket launcher at 2:05 of the match:

```
!restore clear
!restore map bloodrun
!restore time 2:05
!restore player 0 sid 76561190000000001
!restore player 0 pos 974 -707.9 440.1
!restore player 0 view -35 66.7
!restore player 0 hp 100
!restore player 0 armor 50
!restore player 0 score 3
!restore player 0 weapon g
!restore player 0 weapon rl
!restore player 0 active weapon rl
!restore player 0 ammo rl 10
!restore item mega pending in 20
!restore show
!restore apply
```

`apply` pauses the match like `test` does; `!unpause` resumes it. Use a second
block with `player 1` for the second player. `sid` is the player's SteamID64.
`!restore export` and the log show you the numbers of the current state, which is
the easiest way to find a position. A state typed in by hand has no weapons on
the floor.

## Commands

| Command | What it does |
|---------|--------------|
| `!restore export` | Writes the current state to the server log as JSON. Does not change the state you are typing in. |
| `!restore test <name>` | Restores `data/checkpoints/<name>.json`. |
| `!restore clear` | Starts a new state by hand. |
| `!restore map <map>`, `time <mm:ss>` | Map and match time of that state. |
| `!restore player <slot> <field> ...` | `sid`, `nick`, `pos x y z`, `vel x y z`, `view pitch yaw`, `hp`, `armor`, `score`, `weapon <key>`, `active weapon <key>`, `ammo <key> <count>`, `powerup <key> <seconds>`, `dead`. |
| `!restore item <key> pending in <seconds>` | The item is taken and comes back after that many seconds. |
| `!restore show` | Short summary of the state typed in so far. |
| `!restore apply` | Restores the state typed in. |

Weapon keys: `g mg sg gl rl lg rg pg bfg gh ng pl cg hmg`.

`!restore match` also exists in the plugin. It restores from server recordings
and does nothing without them; recordings are not part of this package.

## Settings

| Cvar | Default | Meaning |
|------|---------|---------|
| `qlx_matchRestoreLabEnabled` | `1` | `0` switches the plugin off. |
| `qlx_matchRestoreNativeClock` | `0` | Leave it at `0`. |
| `qlx_matchRestoreUnfreezeDelaySec` | `4` | Not used on minqlxtended v1.1.1. |

## Limits

- An item that is **taken at the moment you restore**, but was not taken in the
  saved state, is not put back: it returns at its own time. That is why it is best
  to restore right after a match start.
- When the match was running, players can move by a few units between the restore
  and the pause (two server frames). Pause first if you need the exact position.
- Players see and hear a teleport effect when they are moved.
- Rockets, grenades and other shots in the air are not saved.
- Tested in duel. Team modes, their round and flag state were not tested.
