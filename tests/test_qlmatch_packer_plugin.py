"""qlmatch_packer: argv builder, cvar defaults and the launch path, without a server."""
import os
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _minqlx_stub import bare_instance, import_plugin  # noqa: E402

pytestmark = pytest.mark.standalone


@pytest.fixture(scope="module")
def mod():
    return import_plugin("qlmatch_packer")


@pytest.fixture(scope="module")
def cmd():
    return import_plugin("qlmatch_packer_cmd")


def test_packer_command_minimal(cmd):
    assert cmd.packer_command("node", "/p/pack.mjs", "/d", "m1") == [
        "node", "/p/pack.mjs", "--dir", "/d", "--match-id", "m1"]


def test_packer_command_optional_values_only_when_set(cmd):
    out = cmd.packer_command("node", "/p/pack.mjs", "/d", "m1", map_name="campgrounds", name_template="{map}")
    assert out[-4:] == ["--map", "campgrounds", "--name-template", "{map}"]


def test_packer_command_has_no_delivery_argument(cmd):
    out = cmd.packer_command("node", "/p/pack.mjs", "/d", "m1", name_template="x")
    assert not any("rclone" in a for a in out)


def test_plugin_class_matches_module_name(mod):
    assert hasattr(mod, "qlmatch_packer")


class _Logger:
    def __init__(self):
        self.lines = []

    def warning(self, *a):
        self.lines.append(("warning", a))

    def info(self, *a):
        self.lines.append(("info", a))


def _plugin(mod, cvars):
    return bare_instance(mod.qlmatch_packer, logger=_Logger(), get_cvar=lambda k: cvars.get(k, ""))


def test_missing_packer_returns_false(mod, tmp_path):
    p = _plugin(mod, {"qlx_qlmatchPackerPath": str(tmp_path / "nope.mjs")})
    assert p._run_external_packer(str(tmp_path), "m1") is False


def test_packer_run_logs_into_match_log_and_reports_success(mod, tmp_path, monkeypatch):
    packer = tmp_path / "pack.mjs"
    packer.write_text("")
    seen = {}

    def fake_run(cmd, stdout, stderr, timeout):
        seen["cmd"] = cmd
        return SimpleNamespace(returncode=0)

    monkeypatch.setattr(mod.shutil, "which", lambda n: "/usr/bin/node")
    monkeypatch.setattr(mod.subprocess, "run", fake_run)
    p = _plugin(mod, {"qlx_qlmatchPackerPath": str(packer), "qlx_qlmatchNameTemplate": " {map} "})
    assert p._run_external_packer(str(tmp_path), "m1") is True
    assert seen["cmd"] == ["/usr/bin/node", str(packer), "--dir", str(tmp_path), "--match-id", "m1",
                           "--name-template", "{map}"]
    assert os.path.exists(tmp_path / "m1.packer.log")


def test_exit_5_means_packer_never_ran(mod, tmp_path, monkeypatch):
    packer = tmp_path / "pack.mjs"
    packer.write_text("")
    monkeypatch.setattr(mod.shutil, "which", lambda n: "/usr/bin/node")
    monkeypatch.setattr(mod.subprocess, "run", lambda *a, **k: SimpleNamespace(returncode=5))
    p = _plugin(mod, {"qlx_qlmatchPackerPath": str(packer)})
    assert p._run_external_packer(str(tmp_path), "m1") is False


# --- which event packs a match ---

class _Dispatchers(dict):
    def add_dispatcher(self, cls):
        assert cls.name not in self
        self[cls.name] = cls


def _loaded(mod, monkeypatch, *engine_events, **cvars):
    """The plugin after __init__, on a server whose core has engine_events."""
    dispatchers = _Dispatchers((e, object()) for e in engine_events)
    monkeypatch.setattr(mod.minqlx, "EVENT_DISPATCHERS", dispatchers)
    hooks, packed = {}, []

    def add_hook(event, handler, priority=None):
        dispatchers[event]  # KeyError for an event nobody registered, as in minqlxtended
        hooks[event] = handler

    p = bare_instance(mod.qlmatch_packer, logger=_Logger(), get_cvar=lambda k: cvars.get(k),
                      set_cvar_once=lambda *a: None, add_hook=add_hook,
                      _build_package=lambda *a: packed.append(a))
    p.__init__()
    return p, hooks, packed


def test_upstream_without_match_demos_loaded_yet(mod, monkeypatch):
    _, hooks, packed = _loaded(mod, monkeypatch)
    assert list(hooks) == ["match_demos_finalized"]
    hooks["match_demos_finalized"]("m1", ["/srv/demos/m1_bloodrun_p0_a_1_1.dm_91"])
    assert packed == [("/srv/demos", "m1")]


def test_upstream_with_match_demos_loaded_first(mod, monkeypatch):
    _, hooks, _ = _loaded(mod, monkeypatch, "match_demos_finalized")
    assert list(hooks) == ["match_demos_finalized"]


def test_fork_event_still_packs(mod, monkeypatch, tmp_path):
    _, hooks, packed = _loaded(mod, monkeypatch, "demo_match_finalized", fs_homepath=str(tmp_path), sv_demoCut="1")
    hooks["demo_match_finalized"]("m1")
    assert packed == [(os.path.join(str(tmp_path), "demos"), "m1")]


def test_a_match_is_packed_once(mod, monkeypatch, tmp_path):
    _, hooks, packed = _loaded(mod, monkeypatch, "demo_match_finalized", fs_homepath=str(tmp_path), sv_demoCut="1")
    hooks["demo_match_finalized"]("m1")
    hooks["demo_match_finalized"]("m1")
    # match_demos beside the fork's own cutter: same match, another id.
    hooks["match_demos_finalized"]("m2", ["/srv/demos/m2_x.dm_91"])
    assert len(packed) == 1


def test_match_demos_on_the_fork_without_engine_cutting(mod, monkeypatch):
    _, hooks, packed = _loaded(mod, monkeypatch, "demo_match_finalized", sv_demoCut="0")
    for _ in range(2):
        hooks["match_demos_finalized"]("m1", ["/srv/demos/m1_x.dm_91"])
    assert packed == [("/srv/demos", "m1")]


def test_no_published_demos_means_no_pack(mod, monkeypatch):
    _, hooks, packed = _loaded(mod, monkeypatch)
    hooks["match_demos_finalized"]("m1", [])
    assert packed == []


def test_packer_next_to_the_plugin_is_the_fallback(mod, tmp_path, monkeypatch):
    bundled = tmp_path / "pack.mjs"
    bundled.write_text("")
    seen = []
    monkeypatch.setattr(mod, "BUNDLED_PACKER", str(bundled))
    monkeypatch.setattr(mod.shutil, "which", lambda n: "/usr/bin/node")
    monkeypatch.setattr(mod.subprocess, "run", lambda cmd, **k: seen.append(cmd) or SimpleNamespace(returncode=0))
    p = _plugin(mod, {"qlx_qlmatchPackerPath": "/home/ql/qlmatch-packer/pack.mjs.absent"})
    assert p._run_external_packer(str(tmp_path), "m1") is True
    assert seen[0][1] == str(bundled)
