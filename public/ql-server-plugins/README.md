# Quake Live server plugins

Plugins for running Quake Live tournaments on your own dedicated server.

| Plugin | What it does |
|--------|--------------|
| [match_restore](docs/match-restore.md) | Saves a running match (players, weapons, items, match clock) and puts it back later, after a crash, a lost connection or a wrong map change. |
| [chat_rcon](docs/chat-rcon.md) | `!rcon <command>` from chat with two levels: referees get a short list of match commands, admins get everything except a list of dangerous ones. |

Optional, in a zip of its own: [restore from server recordings](docs/recordings.md).
The server records the match, and `!restore match` puts it back to any second of
it. Tested only in duel and free for all; bots are not recorded; demos recorded
by players on their own computers do not work.

## Requirements

- A Quake Live dedicated server on 64-bit Linux with
  [minqlxtended](https://github.com/tjone270/minqlxtended). Tested with
  **v1.1.1**. Earlier versions were not tested. No patched build is needed.
- minqlxtended already running with its own
  [plugins](https://github.com/tjone270/minqlxtended-plugins) and Redis, and
  your SteamID64 in `qlx_owner`. Its README explains how to set that up.

The plugins do not run on the original minqlx.

## Install

1. Download `ql-server-plugins.zip` from the
   [latest release](https://github.com/alexeytihomirov/ql-server-plugins/releases/latest).
2. Unpack it into the `minqlxtended-plugins` folder in your server's
   installation directory, as the user the server runs under:

   ```
   cd /path/to/qlds/minqlxtended-plugins
   unzip -o /path/to/ql-server-plugins.zip
   ```

   The plugin files now lie next to `essentials.py`, with a `restore` folder
   beside them. The `ql-server-plugins` folder only holds this documentation and
   the licence.
3. Add the plugins you want to `qlx_plugins`, where you set it now (`server.cfg`
   or the start command). Keep `essentials` in the list: it provides `!pause`
   and `!unpause`. For example:

   ```
   set qlx_plugins "plugin_manager, essentials, match_restore, chat_rcon"
   ```

   Do not list `match_restore_util`: it is a helper file, not a plugin.
4. Restart the server. The console and `minqlxtended.log` must show this, with
   no error after it:

   ```
   Loading plugin 'match_restore'...
   Loading plugin 'chat_rcon'...
   ```

## Permission levels

minqlxtended gives each player a level from 0 to 5. The owner (`qlx_owner`) can
do everything. `!setperm <player id> <level>` sets the level of somebody else;
it needs the stock `permission` plugin.

| Command | Level |
|---------|-------|
| `!restore` | 5 |
| `!rcon` | 3 for the referee list, 5 for the rest |

Commands also work in the server console, without a player: `qlx !restore export`.

## Updating

Unpack the new zip over the old files the same way, including the `restore`
folder, and restart the server. If you use the recordings part, update both zips
together. Your saved matches in `data/checkpoints` are not
touched.

## Source and licence

This repository is generated. Fixes are made in
[qlsm-extra](https://github.com/alexeytihomirov/qlsm-extra) and copied here, so
please open issues and pull requests there.

Licensed under the [GNU General Public License v3.0](LICENSE).
