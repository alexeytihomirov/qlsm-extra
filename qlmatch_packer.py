# qlmatch_packer.py - launches the external qlmatch-packer when a match's demos
# are ready.
#
# Recording and cutting is done elsewhere, by one of:
#   - the stock match_demos plugin on upstream minqlxtended (v1.1.1 and later,
#     sv_demoRecord 1). It raises match_demos_finalized(match_id, paths);
#   - the minqlxtended fork's engine (sv_demoRecord 1, sv_demoCut 1). It raises
#     demo_match_finalized(match_id).
#
# This plugin runs pack.mjs as a SEPARATE process: it parses the POVs, builds
# the .qlmatch zip and the .replay.json.gz that `!restore match` reads, and
# renders the filename template. The packer takes map, gametype and rosters
# from the demos themselves, so it gets only the match_id and the demo dir.
#
# When the packer or node is missing on the host, this plugin logs a
# warning and leaves the match's cut .dm_91 files as-is.
#
# CVARs:
#   qlx_qlmatchNameTemplate      ""   - output name template, no extension
#                                       (placeholders: see qlmatch-packer
#                                       README; empty = {match_id}_{map})
#   qlx_qlmatchPackerPath        "/home/ql/qlmatch-packer/pack.mjs"
#                                     - when that file does not exist,
#                                       qlmatch-packer/pack.mjs next to this
#                                       plugin is used

import os
import shutil
import subprocess
import threading
from collections import deque

try:
    import minqlxtended as minqlx
except ImportError:
    import minqlx

try:
    from qlmatch_packer_cmd import QLMATCH_PACKER_SCRIPT, packer_command
except ImportError:
    from .qlmatch_packer_cmd import QLMATCH_PACKER_SCRIPT, packer_command

# One packer run parses N POVs and zips them. The wait happens on the
# @minqlx.thread worker below, never on the game thread.
PACKER_TIMEOUT_SEC = 30 * 60
BUNDLED_PACKER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "qlmatch-packer", "pack.mjs")


class MatchDemosFinalizedDispatcher(minqlx.EventDispatcher):
    """The event of the stock match_demos plugin, which registers it only when
    it loads. Registered here first when we load earlier: match_demos keeps a
    dispatcher that is already there."""
    name = "match_demos_finalized"

    def dispatch(self, match_id, paths):
        return super().dispatch(match_id, paths)


class qlmatch_packer(minqlx.Plugin):
    def __init__(self):
        self.set_cvar_once("qlx_qlmatchNameTemplate", "")
        self.set_cvar_once("qlx_qlmatchPackerPath", QLMATCH_PACKER_SCRIPT)

        self._packed = deque(maxlen=64)  # match ids already handed to the packer
        self._packed_lock = threading.Lock()

        if MatchDemosFinalizedDispatcher.name not in minqlx.EVENT_DISPATCHERS:
            minqlx.EVENT_DISPATCHERS.add_dispatcher(MatchDemosFinalizedDispatcher)
        self.add_hook("match_demos_finalized", self.on_match_demos_finalized, priority=minqlx.Priority.LOWEST)
        # Only the fork's engine has this one.
        self._engine_event = "demo_match_finalized" in minqlx.EVENT_DISPATCHERS
        if self._engine_event:
            self.add_hook("demo_match_finalized", self.on_demo_match_finalized, priority=minqlx.Priority.LOWEST)

    def _demo_dir(self):
        # fs_homepath/sv_demoDir, as the engine builds it. Runs on the engine's
        # finalize thread, where cvars may be read but live game state may not.
        homepath = (self.get_cvar("fs_homepath") or "").strip()
        subdir = (self.get_cvar("sv_demoDir") or "").strip() or "demos"
        if not homepath:
            self.logger.warning("qlmatch_packer: fs_homepath cvar empty, cannot locate demo dir")
            return None
        return os.path.join(homepath, subdir)

    def _first_time(self, match_id):
        with self._packed_lock:
            if match_id in self._packed:
                return False
            self._packed.append(match_id)
            return True

    def on_match_demos_finalized(self, match_id, paths):
        """match_demos has published the match. Runs on the game thread."""
        if self._engine_event and (self.get_cvar("sv_demoCut") or "0").strip() not in ("", "0"):
            # The engine cuts the same match itself and raises its own event.
            return minqlx.Return.NONE
        if paths and self._first_time(match_id):
            self._build_package(os.path.dirname(paths[0]), match_id)
        return minqlx.Return.NONE

    def on_demo_match_finalized(self, match_id):
        demo_dir = self._demo_dir()
        if not demo_dir:
            self.logger.warning(
                "qlmatch_packer: match_id=%s finalized but demo dir "
                "unavailable; not building a .qlmatch for it", match_id)
        elif self._first_time(match_id):
            self._build_package(demo_dir, match_id)
        return minqlx.Return.NONE

    # Neither caller may wait: one is the game thread, the other the engine's
    # finalize thread.
    @minqlx.thread
    def _build_package(self, demo_dir, match_id):
        if not self._run_external_packer(demo_dir, match_id):
            self.logger.warning(
                "qlmatch_packer: qlmatch-packer unavailable for match %s; "
                "no .qlmatch written, cut .dm_91 files remain in %s",
                match_id, demo_dir,
            )

    def _run_external_packer(self, demo_dir, match_id):
        """Runs the external qlmatch-packer as a separate process. Returns
        True when the packer was actually launched (whatever its outcome -
        its exit code is logged here); False when it isn't runnable on this
        host at all (no packer deployed, or no node) - the caller logs that
        as a lost .qlmatch, there is no other way to build one. Only ever
        called from the @minqlx.thread worker above, never on the game
        thread."""
        packer = (self.get_cvar("qlx_qlmatchPackerPath") or "").strip()
        if not os.path.isfile(packer) and os.path.isfile(BUNDLED_PACKER):
            packer = BUNDLED_PACKER
        if not packer or not os.path.isfile(packer):
            self.logger.warning(
                "qlmatch_packer: qlmatch-packer not found at %r", packer)
            return False
        node = shutil.which("node")
        if not node:
            self.logger.warning("qlmatch_packer: node not in PATH")
            return False

        # No map name passed: the packer reads mapname out of each POV's own
        # gamestate serverinfo, which is authoritative where a plugin-side
        # guess would not be.
        cmd = packer_command(
            node, packer, demo_dir, match_id,
            name_template=(self.get_cvar("qlx_qlmatchNameTemplate") or "").strip(),
        )
        log_path = os.path.join(demo_dir, "%s.packer.log" % match_id)
        try:
            # subprocess.run waits AND reaps (kills on timeout, then reaps);
            # stdout/stderr go to a per-match log file next to the demos so
            # a bad pack is inspectable after the fact.
            with open(log_path, "ab") as log_fh:
                result = subprocess.run(cmd, stdout=log_fh, stderr=subprocess.STDOUT,
                                        timeout=PACKER_TIMEOUT_SEC)
        except subprocess.TimeoutExpired:
            self.logger.warning(
                "qlmatch_packer: qlmatch-packer timed out after %ds for match %s (log: %s)",
                PACKER_TIMEOUT_SEC, match_id, log_path)
            return True
        except OSError as exc:
            self.logger.warning(
                "qlmatch_packer: could not launch qlmatch-packer (%s)", exc)
            return False

        # Packer exit codes (see qlmatch-packer/pack.mjs header): 0 ok,
        # 2 window validation failed (no zip, BY CONTRACT), 3 no POV files,
        # 5 usage/IO error - only that one means the packer never really ran.
        if result.returncode == 0:
            self.logger.info(
                "qlmatch_packer: qlmatch-packer finished for match %s (log: %s)",
                match_id, log_path)
        elif result.returncode == 5:
            self.logger.warning(
                "qlmatch_packer: qlmatch-packer exited 5 (usage/IO) for match %s "
                "(log: %s)", match_id, log_path)
            return False
        else:
            self.logger.warning(
                "qlmatch_packer: qlmatch-packer exited %d for match %s (log: %s)",
                result.returncode, match_id, log_path)
        return True
