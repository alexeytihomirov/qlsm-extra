"""!restore match against a sidecar of packer generator 14 (clock_pauses): the
length without pauses, a clean floor when no drop was recorded, and map items
that are hidden on the server but available in the recording."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from restore import qlmatch  # noqa: E402
from _minqlx_stub import import_plugin, bare_instance

pytestmark = pytest.mark.standalone

mr = import_plugin("match_restore")

PAUSES = [{"serverTime": 230100, "clockMs": 33725, "resumedStartMs": 209500}]
WINDOW = {"start_server_time": 186425, "end_server_time": 467275, "game_start_server_time": 196800}


def _sidecar(**meta):
    return {
        "meta": meta,
        "events": [
            {"event": "positions", "game_time_ms": t,
             "players": [{"clientNum": 0, "x": 1, "y": 2, "z": 3, "health": 100, "alive": True}]}
            for t in (20000, 257775)
        ],
    }


def _doc(sidecar, t=20000):
    return qlmatch.build_checkpoint_doc(sidecar, t, {}, "bloodrun", 0.0, window=WINDOW)[0]


def test_length_of_a_paused_match_comes_from_the_recording_not_the_window():
    paused = _sidecar(clock_pauses=PAUSES)
    assert qlmatch.demo_duration_ms(window=WINDOW, sidecar=paused) == 257775
    with pytest.raises(ValueError):
        _doc(paused, 262000)  # inside the window, which counts the pause
    assert qlmatch.demo_duration_ms(window=WINDOW, sidecar=_sidecar(clock_pauses=[])) == 467275 - 196800


def test_no_recorded_drop_means_a_clean_floor_from_generator_14_on():
    assert _doc(_sidecar(clock_pauses=[]))["drops"] == []
    assert "drops" not in _doc(_sidecar(generator_version=13))


def _plugin(monkeypatch, hidden):
    spawns = {
        "mega": {"entity_id": 1, "classname": "item_health_mega", "x": 100, "y": 0, "z": 0},
        "mh": {"entity_id": 1, "classname": "item_health_mega", "x": 100, "y": 0, "z": 0},
        "ra": {"entity_id": 2, "classname": "item_armor_body", "x": 200, "y": 0, "z": 0},
        "e3": {"entity_id": 3, "classname": "item_armor_combat", "x": 300, "y": 0, "z": 0},
        "e4": {"entity_id": 4, "classname": "item_armor_combat", "x": 400, "y": 0, "z": 0},
        "broken": {"entity_id": 5},
    }
    plug = bare_instance(mr.match_restore)
    monkeypatch.setattr(plug, "_map_spawns_table", lambda: spawns, raising=False)
    # e4 has no entity in this gametype
    monkeypatch.setattr(plug, "_call_find_map_item_entity",
                        lambda x, *a, **k: {100: 91, 200: 92, 300: 93}.get(int(x), 0), raising=False)
    monkeypatch.setattr(plug, "_bg_index_for", lambda cn: 1, raising=False)
    monkeypatch.setattr(plug, "_get_item_state",
                        lambda eid: (1, 2, 0x80 if eid in hidden else 0, 0, 0, 0, 0, ""), raising=False)
    return plug


def test_items_hidden_here_but_available_in_the_recording_are_shown(monkeypatch):
    plug = _plugin(monkeypatch, hidden={91, 92})
    rows = plug._hidden_items_to_show([{"k": "ra", "eid": 2, "s": 2, "in": 5}])
    assert rows == [{"k": "mega", "s": 1, "eid": 1}]


def test_visible_items_are_left_alone(monkeypatch):
    assert _plugin(monkeypatch, hidden=set())._hidden_items_to_show([]) == []
