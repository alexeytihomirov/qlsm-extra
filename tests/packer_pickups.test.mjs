// Pickups against cuts of real two-player recordings (qlsm-extra-0037's test
// match on bloodrun, minqlxtended v1.1.1). Run: node --test tests/packer_pickups.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";

const vendor = new URL("../addons/qlmatch-packer/assets/vendor/qldemo/", import.meta.url);
const { createPlayerState } = await import(new URL("delta.js", vendor));
const { createEntityState } = await import(new URL("entity-state.js", vendor));
const { matchPovsToReplay } = await import(new URL("match-to-replay.js", vendor));

/** The fixture keeps only what differs from an empty state; put the rest back. */
function filled(empty, saved) {
  for (const [k, v] of Object.entries(saved)) {
    empty[k] = v && !Array.isArray(v) && typeof v === "object" ? filled(empty[k] || {}, v) : v;
  }
  return empty;
}

function pickupsOf(name, onlyPov) {
  const cut = JSON.parse(gunzipSync(readFileSync(new URL(`fixtures/${name}.json.gz`, import.meta.url))));
  const clients = cut.povs.map((p) => p.clientNum);
  const povs = cut.povs.map((p) => ({
    clientNum: p.clientNum,
    parser: {
      mapName: () => cut.map,
      gametype: () => "duel",
      gamestate: {
        clientNum: p.clientNum,
        players: Object.fromEntries(clients.map((cn) => [cn, { n: `player${cn}` }])),
        spectators: {},
        configstrings: { 0: `\\mapname\\${cut.map}\\g_itemHeight\\${p.itemHeight}` },
      },
      playerRows: () => clients.map((clientNum) => ({ clientNum })),
      serverCommands: [],
      snapshots: p.snapshots.map((s) => ({
        // Anything but 0: demoToReplay() takes 0 for "no server time".
        serverTime: s.serverTime + 1000,
        snapFlags: s.snapFlags,
        playerState: filled(createPlayerState(), s.playerState),
        entities: s.entities.map((e) => filled(createEntityState(), e)),
        changedEntities: [],
      })),
    },
  }));
  const replay = matchPovsToReplay(onlyPov == null ? povs : povs.filter((p) => p.clientNum === onlyPov), { mapTable: [] });
  return replay.events
    .filter((e) => e.event === "pickup")
    .map((e) => [e.action, e.item, e.x, e.y, e.z, e.clientNum]);
}

test("shards that leave the view under a player on the floor above are not taken", () => {
  assert.deepEqual(pickupsOf("pickup_other_floor"), []);
  // Nor from one recording alone, with nobody else to see them still lying there.
  assert.deepEqual(pickupsOf("pickup_other_floor", 0), []);
  assert.deepEqual(pickupsOf("pickup_other_floor", 1), []);
});

test("items the same match really took are still there", () => {
  const taken = [
    ["pickup", "weapon_shotgun", 256, -224, 528, 1],
    ["pickup", "ammo_shells", 256, -400, 528, 1],
  ];
  assert.deepEqual(pickupsOf("pickup_same_floor"), taken);
  assert.deepEqual(pickupsOf("pickup_same_floor", 1), taken);
});
