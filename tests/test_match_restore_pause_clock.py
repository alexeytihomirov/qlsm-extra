"""match_restore pause/unpause leaves the engine match clock alone: QL shifts
level.start_time over a pause itself, so only a restore may rewrite it. The
pause snapshot reads the engine clock while a match is live.

Regression for 2026-10-24 (Frankfurt #2, k1llsen vs radist): a pause at 3:15
was snapped as frozen_ms=0 and the unpause wrote level.start_time = level.time,
restarting the 10 minute timelimit from 0:00."""
import logging
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _minqlx_stub import import_plugin, bare_instance

pytestmark = pytest.mark.standalone

mr = import_plugin("match_restore")

MATCH_START = 84_431_600


@pytest.fixture
def level(monkeypatch):
    lvl = SimpleNamespace(time=MATCH_START + 195_561, start_time=MATCH_START)
    monkeypatch.setattr(mr.minqlx, "level", lvl, raising=False)
    return lvl


def _plugin(paused=True, **attrs):
    state = dict(
        _restore_clock_latch_ms=None,
        _pause_frozen_ms=None,
        _level_time_ms=0,
        _match_start_map_time=None,
        _last_game_state="in_progress",
        _clock_source="none",
        _engine_clock_synced=False,
        _awaiting_unfreeze_after_unpause=False,
        _unfreeze_hold_ms=None,
        _unfreeze_thaw_token=0,
        _unfreeze_thaw_at_wall=None,
        _unfreeze_from_restore=False,
        _restore_session_active=False,
        _pickup_lock_py=False,
        _sv_paused_active=lambda: paused,
        _game_state_label=lambda: "in_progress",
        get_cvar=lambda name, *a: None,
        _flush_restore_velocities=lambda: None,
        _flush_restore_views=lambda: None,
        _end_restore_session=lambda: None,
        logger=logging.getLogger("test"),
    )
    state.update(attrs)
    return bare_instance(mr.match_restore, **state)


def test_pause_snap_reads_the_engine_clock(level):
    p = _plugin()
    assert p._refresh_pause_frozen_ms() == 195_561


def test_stale_zero_snap_does_not_reset_the_engine_clock_on_unpause(level):
    p = _plugin(_pause_frozen_ms=0)
    p._begin_unpause_clock_hold()
    level.time += 4_000
    p._finish_unpause_clock_thaw()
    assert level.start_time == MATCH_START


def test_unpause_after_restore_still_sets_the_engine_clock(level):
    p = _plugin(_restore_clock_latch_ms=120_000, _pause_frozen_ms=120_000)
    p._begin_unpause_clock_hold()
    p._finish_unpause_clock_thaw()
    assert level.time - level.start_time == 120_000


def test_countdown_does_not_read_the_engine_clock(level):
    p = _plugin(paused=False, _game_state_label=lambda: "countdown", _last_game_state="countdown")
    assert p._native_elapsed_ms() is None


def _poll_plugin(notes, **attrs):
    state = dict(
        _enabled=lambda: True,
        _awaiting_unfreeze_after_unpause=False,
        _sv_paused_active=lambda: False,
        _was_paused=False,
        _restore_hold_until_unpause=True,
        _restore_pause_pending=True,
        _restore_apply_active=False,
        _pickup_lock_py=True,
        _note_unpause_command=lambda: notes.append("unpause"),
        _end_restore_session=lambda: notes.append("session end"),
        _track_match_clock=lambda: None,
        _frame_poll_error_count=0,
        logger=logging.getLogger("test"),
    )
    state.update(attrs)
    return bare_instance(mr.match_restore, **state)


def test_live_frames_before_the_restore_pause_are_not_an_unpause():
    # Reported by the v1.1.1 live check: the thaw timer started right at the
    # restore and, 4 s into the pause, spent the velocities and views that
    # belong to the real unpause.
    notes = []
    p = _poll_plugin(notes)
    p._frame_poll_pause()
    assert notes == []
    p._restore_pause_pending = False
    p._frame_poll_pause()
    assert notes == ["unpause", "session end"]


class _EnginePause:
    """A plugin on a runtime with Game.paused, driven frame by frame."""

    def __init__(self, monkeypatch, **attrs):
        self.notes = notes = []
        self.level = SimpleNamespace(time=10_000)
        self.match_state = SimpleNamespace(unpause_time=0)
        monkeypatch.setattr(mr.minqlx, "level", self.level, raising=False)
        monkeypatch.setattr(mr.minqlx, "match_state", self.match_state, raising=False)
        monkeypatch.setattr(
            mr.minqlx, "console_command", lambda cmd: notes.append(cmd), raising=False
        )
        self.game = SimpleNamespace(paused=False)
        self.p = _poll_plugin(
            notes,
            game=self.game,
            _restore_hold_until_unpause=False,
            _restore_pause_pending=False,
            _pickup_lock_py=False,
            _unfreeze_thawed=False,
            _note_pause_command=lambda: notes.append("pause"),
            _note_unpause_command=lambda schedule=True: notes.append("unpause"),
            _finish_unpause_clock_thaw=lambda: notes.append("thaw"),
            **attrs,
        )
        del self.p._sv_paused_active

    def frame(self, paused, ms=25):
        self.level.time += ms
        self.game.paused = paused
        self.p._frame_poll_pause()


def test_engine_pause_thaws_once_just_before_the_match_resumes(monkeypatch):
    e = _EnginePause(monkeypatch)
    e.frame(True)
    e.frame(True, ms=60_000)  # a long pause spends nothing
    assert e.notes == ["pause"]
    e.match_state.unpause_time = e.level.time + 5000
    e.frame(True, ms=4700)
    assert e.notes == ["pause"]
    e.frame(True, ms=100)
    assert e.notes == ["pause", "unpause", "thaw"]
    e.frame(True)
    e.frame(False, ms=600)
    e.frame(False)
    assert e.notes == ["pause", "unpause", "thaw"]
    # stale unpause_time of the first pause: the next one starts clean
    e.match_state.unpause_time = 0
    e.frame(True)
    assert e.notes[3:] == ["pause"]


def test_restore_into_a_paused_match_does_not_unpause_it(monkeypatch):
    e = _EnginePause(monkeypatch)
    e.frame(True)
    assert e.p._restore_ensure_live_for_hud() is False
    assert e.p._ensure_restore_paused(None) == (True, None)
    assert "unpause" not in e.notes


def test_pause_text_is_ignored_when_the_engine_reports_the_pause(monkeypatch):
    e = _EnginePause(monkeypatch)
    e.p._note_pause_text(None, "!unpause")
    assert e.notes == []


def test_pause_latch_does_not_outlive_the_engine_pause(monkeypatch):
    e = _EnginePause(monkeypatch)
    e.game.paused = True
    assert e.p._sv_paused_active() is True
    e.game.paused = False
    assert e.p._sv_paused_active() is False
