"""match_restore moves players through upstream minqlxtended's teleport() when it
exists, set_position() on our fork, a direct write otherwise.

FakeEngine.teleport mirrors qagame's TeleportPlayer (build 1069): z + 1, 400 ups
forward, 160 ms knockback, one EF_TELEPORT_BIT toggle, delta_angles with a masked
pitch, a telefrag for every linked client at the destination."""
import logging
import math
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _minqlx_stub import import_plugin, bare_instance

pytestmark = pytest.mark.standalone

mr = import_plugin("match_restore")

EF_TELEPORT_BIT = 0x4
KNOCKBACK, DUCKED = 0x40, 0x1
CMD = [65776, 65600, 0]


def _short(angle):
    return int(angle * 65536 / 360) & 65535


class FakeEngine:
    def __init__(self, count):
        self.calls = []
        self.killed = []
        self.fail = None
        self.ents = {}
        for cid in range(count):
            ps = SimpleNamespace(
                origin=(cid * 200.0, 0.0, 24.0), velocity=(5.0, 6.0, 7.0),
                viewangles=(-20.0, 90.0, 0.0), delta_angles=[-3640 - CMD[0], 16384 - CMD[1], 0],
                e_flags=0, pm_time=0, pm_flags=DUCKED,
            )
            self.ents[cid] = SimpleNamespace(
                inuse=True, r=SimpleNamespace(linked=True), ps=ps, s=SimpleNamespace(e_flags=0),
                pers=SimpleNamespace(cmd_angles=list(CMD)),
            )

    def entity(self, cid):
        empty = SimpleNamespace(inuse=False, r=SimpleNamespace(linked=False))
        return self.ents.get(cid, empty)

    def teleport(self, cid, origin, angles):
        self.calls.append((cid, tuple(origin), tuple(angles)))
        if self.fail:
            raise self.fail
        ps = self.ents[cid].ps
        ps.origin = (origin[0], origin[1], origin[2] + 1.0)
        yaw = math.radians(angles[1])
        ps.velocity = (400 * math.cos(yaw), 400 * math.sin(yaw), 0.0)
        ps.pm_time = 160
        ps.pm_flags |= KNOCKBACK
        ps.e_flags ^= EF_TELEPORT_BIT
        self.ents[cid].s.e_flags = ps.e_flags
        ps.delta_angles = [_short(a) - c for a, c in zip(angles, CMD)]
        ps.viewangles = tuple(angles)
        for other, ent in self.ents.items():
            if other != cid and ent.r.linked and math.dist(ent.ps.origin, ps.origin) < 30:
                self.killed.append(other)
        self.ents[cid].r.linked = True


def _set_linked(engine, cid, value):
    engine.ents[cid].r.linked = value


@pytest.fixture
def engine(monkeypatch):
    eng = FakeEngine(3)
    for name, value in {
        "teleport": eng.teleport,
        "GameClient": eng.entity,
        "Entity": eng.entity,
        "MAX_CLIENTS": 64,
        "unlink_entity": lambda cid: _set_linked(eng, cid, False),
        "link_entity": lambda cid: _set_linked(eng, cid, True),
        "get_logger": lambda *_a: logging.getLogger("test"),
        "Vector3": tuple,
    }.items():
        monkeypatch.setattr(mr.minqlx, name, value, raising=False)
    return eng


def _plugin(**attrs):
    state = dict(
        _position_apply_queue=[], _velocity_apply_queue=[], _view_apply_queue=[],
        _restore_pending_views={}, _restore_pending_velocities={},
        _apply_player_vitals=lambda target, payload: True,
        _is_bot_player=lambda target: False,
        logger=logging.getLogger("test"),
    )
    state.update(attrs)
    return bare_instance(mr.match_restore, **state)


def _state(p, cid, **row):
    ok, detail = p._apply_player_snapshot(SimpleNamespace(id=cid), row, state_only=True)
    assert ok, detail


def test_exact_origin_no_push_one_bit_toggle(engine):
    p = _plugin()
    _state(p, 0, x=500.0, y=-60.0, z=88.5)
    ps = engine.ents[0].ps
    assert ps.origin == (500.0, -60.0, 88.5)
    assert ps.velocity == (0.0, 0.0, 0.0)
    assert (ps.pm_time, ps.pm_flags) == (0, DUCKED)
    assert ps.e_flags == EF_TELEPORT_BIT
    assert len(engine.calls) == 1 and p._position_apply_queue == []


def test_without_angles_the_current_view_stays(engine):
    before = list(engine.ents[0].ps.delta_angles)
    _state(_plugin(), 0, x=1.0, y=2.0, z=3.0)
    ps = engine.ents[0].ps
    assert ps.delta_angles == before and ps.viewangles == (-20.0, 90.0, 0.0)


def test_negative_pitch_is_not_masked(engine):
    p = _plugin()
    _state(p, 0, x=1.0, y=2.0, z=3.0, pa=-45.0, ya=270.0)
    delta = engine.ents[0].ps.delta_angles
    assert CMD[0] + delta[0] == -8192
    assert (CMD[1] + delta[1]) & 65535 == _short(270.0)


def test_swapped_players_do_not_telefrag_each_other(engine):
    p = _plugin()
    a, b = engine.ents[0].ps.origin, engine.ents[1].ps.origin
    _state(p, 0, x=b[0], y=b[1], z=b[2])
    _state(p, 1, x=a[0], y=a[1], z=a[2])
    assert engine.killed == []
    assert (engine.ents[0].ps.origin, engine.ents[1].ps.origin) == (b, a)
    assert all(ent.r.linked for ent in engine.ents.values())


def test_unlinked_clients_stay_unlinked(engine):
    engine.ents[2].r.linked = False
    _state(_plugin(), 0, x=1.0, y=2.0, z=3.0)
    assert engine.ents[1].r.linked and not engine.ents[2].r.linked


def test_engine_error_relinks_and_falls_back_to_the_queue(engine):
    engine.fail = mr._ENGINE_ERR("the entity array is full")
    moved = []

    class Pos(tuple):
        def _replace(self, **kw):
            moved.append(kw)
            return self

    p = _plugin()
    target = SimpleNamespace(id=0, position=Pos((0, 0, 0)), velocity=None)
    assert p._teleport_player(target, 1.0, 2.0, 3.0, frames=3) is False
    assert moved == [{"x": 1.0, "y": 2.0, "z": 3.0}]
    assert [j["frames"] for j in p._position_apply_queue] == [3]
    assert engine.ents[1].r.linked and engine.ents[2].r.linked


def test_fork_set_position_is_used_without_teleport(engine, monkeypatch):
    monkeypatch.delattr(mr.minqlx, "teleport")
    calls = []
    monkeypatch.setattr(
        mr.minqlx, "set_position", lambda cid, pos: calls.append((cid, pos)) or True, raising=False
    )
    p = _plugin()
    assert p._teleport_player(SimpleNamespace(id=1), 1, 2, 3) is True
    assert calls == [(1, (1.0, 2.0, 3.0))] and p._position_apply_queue == []


@pytest.mark.parametrize("native", ["teleport", "set_position"])
def test_bot_is_teleported_once(engine, monkeypatch, native):
    calls = engine.calls
    if native == "set_position":
        monkeypatch.delattr(mr.minqlx, "teleport")
        calls = []
        monkeypatch.setattr(
            mr.minqlx, "set_position", lambda cid, pos: calls.append(cid) or True, raising=False
        )
    p = _plugin(_is_bot_player=lambda target: True, _write_player_velocity=lambda *a: None)
    target = SimpleNamespace(id=1, is_alive=True)
    ok, _ = p._apply_player_snapshot(target, {"x": 1.0, "y": 2.0, "z": 3.0})
    assert ok and len(calls) == 1
    assert p._position_apply_queue == []


def test_reviving_a_dead_player_still_leaves_one_visible_toggle(engine):
    def revive(target, payload):  # ClientSpawn toggles the bit as well
        engine.ents[target.id].ps.e_flags ^= EF_TELEPORT_BIT
        return True

    _state(_plugin(_apply_player_vitals=revive), 0, x=1.0, y=2.0, z=3.0)
    ent = engine.ents[0]
    assert ent.ps.e_flags == EF_TELEPORT_BIT and ent.s.e_flags == EF_TELEPORT_BIT
