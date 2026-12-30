import assert from "node:assert/strict";
import { test } from "node:test";
import { ET_ITEM, ET_PLAYER, MAX_CLIENTS } from "./constants.js";
import { createPlayerState } from "./delta.js";
import { createEntityState, TR_INTERPOLATE, TR_STATIONARY } from "./entity-state.js";
import { demoToReplay } from "./demo-to-replay.js";
import { liveClientNumFromParser } from "./identity.js";

// EV_ITEM_PICKUP=15 with one toggle-bit (bit 8) set, matching how the real
// wire delta looks (see entity-events.js's ES_EVENT_BITS=0x300 comment).
const EV_ITEM_PICKUP_RAW = 15 | 0x100;
const ITEM_ARMOR_BODY_INDEX = 3; // QL91_ITEM_CLASSNAMES[3] (constants.js)
const ITEM_HEALTH_MEGA_INDEX = 8; // QL91_ITEM_CLASSNAMES[8] (constants.js)
const WEAPON_ROCKETLAUNCHER_INDEX = 13; // QL91_ITEM_CLASSNAMES[13] (constants.js)
const AMMO_ROCKETS_INDEX = 24; // QL91_ITEM_CLASSNAMES[24] (constants.js) - distinct bg_itemlist entry from weapon_rocketlauncher (13)

function ownPlayerState({ x, y, z, externalEvent = 0, externalEventParm = 0 }) {
  const ps = createPlayerState();
  ps.clientNum = 0;
  ps.origin = [x, y, z];
  ps.externalEvent = externalEvent;
  ps.externalEventParm = externalEventParm;
  return ps;
}

function otherPlayerEntity({ clientNum, x, y, z, event = 0, eventParm = 0 }) {
  const ent = createEntityState();
  ent.number = MAX_CLIENTS + clientNum;
  ent.eType = ET_PLAYER;
  ent.pos.trType = TR_STATIONARY;
  ent.pos.trBase = [x, y, z];
  ent.health = 100;
  ent.event = event;
  ent.eventParm = eventParm;
  return ent;
}

// modelindex on the wire is a bg_itemlist index (QL91_ITEM_CLASSNAMES),
// same table EV_ITEM_PICKUP's eventParm resolves through - NOT a
// gamestate.models[] model index.
function itemEntity({ x, y, z, trType = TR_STATIONARY, modelindex = ITEM_ARMOR_BODY_INDEX }) {
  const ent = createEntityState();
  ent.eType = ET_ITEM;
  ent.pos.trType = trType;
  ent.pos.trBase = [x, y, z];
  ent.modelindex = modelindex;
  return ent;
}

/** Minimal fake QLDemoParser: only the surface demoToReplay() actually reads. */
function fakeParser(snapshots) {
  return {
    mapName: () => "bloodrun",
    gametype: () => "duel",
    gamestate: {
      clientNum: 0,
      players: { 0: { n: "A" }, 1: { n: "B" } },
      spectators: {},
    },
    playerRows: () => [{ clientNum: 0 }, { clientNum: 1 }],
    serverCommands: [],
    snapshots,
  };
}

test("entity-observed EV_ITEM_PICKUP on another player's entity emits an exact pickup, not the PVS heuristic", () => {
  const parser = fakeParser([
    // First sighting of clientNum 1's entity: baseline, event=0 - no pickup.
    { serverTime: 1000, entities: [otherPlayerEntity({ clientNum: 1, x: 100, y: 200, z: 300 })] },
    // Fresh EV_ITEM_PICKUP fires on the same entity.
    {
      serverTime: 1025,
      entities: [
        otherPlayerEntity({
          clientNum: 1,
          x: 100,
          y: 200,
          z: 300,
          event: EV_ITEM_PICKUP_RAW,
          eventParm: ITEM_ARMOR_BODY_INDEX,
        }),
      ],
    },
    // Same raw event value carried forward (delta didn't touch it) - must not re-trigger.
    {
      serverTime: 1050,
      entities: [
        otherPlayerEntity({
          clientNum: 1,
          x: 100,
          y: 200,
          z: 300,
          event: EV_ITEM_PICKUP_RAW,
          eventParm: ITEM_ARMOR_BODY_INDEX,
        }),
      ],
    },
  ]);

  const replay = demoToReplay(parser, { povClientNum: 0, mapTable: [], includePickups: true });
  const pickups = replay.events.filter((e) => e.event === "pickup");

  assert.equal(pickups.length, 1, "exactly one pickup event, not zero and not a duplicate");
  const [pickup] = pickups;
  assert.equal(pickup.item, "item_armor_body");
  assert.equal(pickup.clientNum, 1);
  assert.equal(pickup.action, "pickup");
  assert.equal(pickup.source, "entity");
  assert.equal(pickup.game_time_ms, 25);
});

test("a stale non-zero event on an entity's first sighting is not mistaken for a fresh pickup", () => {
  const parser = fakeParser([
    // Entity enters this POV's view already mid-toggle (e.g. re-entering PVS) - no prior raw value to diff against.
    {
      serverTime: 1000,
      entities: [
        otherPlayerEntity({
          clientNum: 1,
          x: 100,
          y: 200,
          z: 300,
          event: EV_ITEM_PICKUP_RAW,
          eventParm: ITEM_ARMOR_BODY_INDEX,
        }),
      ],
    },
    { serverTime: 1025, entities: [otherPlayerEntity({ clientNum: 1, x: 100, y: 200, z: 300 })] },
  ]);

  const replay = demoToReplay(parser, { povClientNum: 0, mapTable: [], includePickups: true });
  const pickups = replay.events.filter((e) => e.event === "pickup");
  assert.equal(pickups.length, 0);
});

const ARMOR_SPAWN_MAP_TABLE = [{ classname: "item_armor_body", x: 0, y: 0, z: 0 }];

test("PVS heuristic still tracks a real stationary item spawn (regression check for the trType filter below)", () => {
  const parser = fakeParser([
    {
      serverTime: 1000,
      entities: [
        itemEntity({ x: 30, y: 0, z: 0, trType: TR_STATIONARY }),
        otherPlayerEntity({ clientNum: 1, x: 10, y: 0, z: 0 }),
      ],
    },
    // Item entity gone from the snapshot - still a live player nearby.
    { serverTime: 1025, entities: [otherPlayerEntity({ clientNum: 1, x: 10, y: 0, z: 0 })] },
  ]);

  const replay = demoToReplay(parser, {
    povClientNum: 0,
    mapTable: ARMOR_SPAWN_MAP_TABLE,
    includePickups: true,
  });
  const pickups = replay.events.filter((e) => e.event === "pickup");
  assert.equal(pickups.length, 1);
  assert.equal(pickups[0].item, "item_armor_body");
  assert.equal(pickups[0].source, undefined, "heuristic pickups carry no source tag");
});

test("a dropped (non-stationary) item near a real spawn is never registered by the PVS heuristic, even within the position-match radius", () => {
  const parser = fakeParser([
    {
      serverTime: 1000,
      entities: [
        // 30 units from the item_armor_body spawn at (0,0,0) - well inside
        // resolvePickupAt()'s 64-unit tolerance, so without the trType guard
        // this would get misnamed "item_armor_body" by pure proximity (the
        // real bug: gamestate.models is empty for every real .dm_91 capture
        // seen so far, so modelPathToClassname always falls through to that
        // position-only lookup).
        itemEntity({ x: 30, y: 0, z: 0, trType: TR_INTERPOLATE }),
        otherPlayerEntity({ clientNum: 1, x: 10, y: 0, z: 0 }),
      ],
    },
    { serverTime: 1025, entities: [otherPlayerEntity({ clientNum: 1, x: 10, y: 0, z: 0 })] },
  ]);

  const replay = demoToReplay(parser, {
    povClientNum: 0,
    mapTable: ARMOR_SPAWN_MAP_TABLE,
    includePickups: true,
  });
  const pickups = replay.events.filter((e) => e.event === "pickup");
  assert.equal(pickups.length, 0, "a moving/dropped item must never produce a false pickup of a nearby spawn");
});

test("own-POV pickup via ps.externalEvent is caught even with nothing in the events[] ring - real bug: mega/yellow armor pickups on bloodrun landed only here", () => {
  const parser = fakeParser([
    // events[]/eventParms[] ring stays all-zero for both snapshots - this
    // path must not depend on it at all.
    { serverTime: 1000, playerState: ownPlayerState({ x: 10, y: 20, z: 30 }) },
    {
      serverTime: 1025,
      playerState: ownPlayerState({ x: 10, y: 20, z: 30, externalEvent: EV_ITEM_PICKUP_RAW, externalEventParm: ITEM_HEALTH_MEGA_INDEX }),
    },
  ]);

  const replay = demoToReplay(parser, { povClientNum: 0, mapTable: [], includePickups: true });
  const pickups = replay.events.filter((e) => e.event === "pickup");

  assert.equal(pickups.length, 1);
  const [pickup] = pickups;
  assert.equal(pickup.item, "item_health_mega");
  assert.equal(pickup.clientNum, 0);
  assert.equal(pickup.source, "ps");
  assert.equal(pickup.game_time_ms, 25);
});

test("a stale non-zero ps.externalEvent on the first snapshot is not mistaken for a fresh pickup", () => {
  const parser = fakeParser([
    {
      serverTime: 1000,
      playerState: ownPlayerState({ x: 10, y: 20, z: 30, externalEvent: EV_ITEM_PICKUP_RAW, externalEventParm: ITEM_HEALTH_MEGA_INDEX }),
    },
    { serverTime: 1025, playerState: ownPlayerState({ x: 10, y: 20, z: 30 }) },
  ]);

  const replay = demoToReplay(parser, { povClientNum: 0, mapTable: [], includePickups: true });
  const pickups = replay.events.filter((e) => e.event === "pickup");
  assert.equal(pickups.length, 0);
});

test("an ammo_rockets pickup near a registered weapon_rocketlauncher spot keeps its own name - real bug: reported as a fresh weapon pickup instead of ammo", () => {
  const rlMapTable = [{ classname: "weapon_rocketlauncher", x: 100, y: 100, z: 50 }];
  const parser = fakeParser([
    // The RL weapon entity sits in view the whole time (registers it as
    // "weapon_rocketlauncher" in the PVS heuristic's own registry).
    {
      serverTime: 1000,
      entities: [itemEntity({ x: 100, y: 100, z: 50, modelindex: WEAPON_ROCKETLAUNCHER_INDEX })],
      playerState: ownPlayerState({ x: 150, y: 100, z: 50 }),
    },
    // Player touches the SEPARATE ammo box 50 units away (well inside the
    // 128-unit family-match radius) - the event's own canonical name is
    // ammo_rockets, a distinct bg_itemlist entry from weapon_rocketlauncher.
    {
      serverTime: 1025,
      entities: [itemEntity({ x: 100, y: 100, z: 50, modelindex: WEAPON_ROCKETLAUNCHER_INDEX })],
      playerState: ownPlayerState({
        x: 150,
        y: 100,
        z: 50,
        externalEvent: EV_ITEM_PICKUP_RAW,
        externalEventParm: AMMO_ROCKETS_INDEX,
      }),
    },
  ]);

  const replay = demoToReplay(parser, { povClientNum: 0, mapTable: rlMapTable, includePickups: true });
  const pickups = replay.events.filter((e) => e.event === "pickup" && e.action === "pickup");

  assert.equal(pickups.length, 1);
  assert.equal(pickups[0].item, "ammo_rockets", "must not be renamed to the nearby weapon's classname");
  assert.equal(pickups[0].respawn_sec, 40);
});

test("PVS heuristic (no exact event at all) also reports an ammo box's own name, not its family-collapsed weapon name - root-cause fix, not just the exact-event path", () => {
  const ammoMapTable = [{ classname: "ammo_rockets", x: 0, y: 0, z: 0 }];
  const parser = fakeParser([
    {
      serverTime: 1000,
      entities: [
        itemEntity({ x: 30, y: 0, z: 0, trType: TR_STATIONARY, modelindex: AMMO_ROCKETS_INDEX }),
        otherPlayerEntity({ clientNum: 1, x: 10, y: 0, z: 0 }),
      ],
    },
    // Item entity gone, no ps/entity pickup event fired anywhere - only the
    // disappearance heuristic can attribute this one.
    { serverTime: 1025, entities: [otherPlayerEntity({ clientNum: 1, x: 10, y: 0, z: 0 })] },
  ]);

  const replay = demoToReplay(parser, {
    povClientNum: 0,
    mapTable: ammoMapTable,
    includePickups: true,
  });
  const pickups = replay.events.filter((e) => e.event === "pickup");
  assert.equal(pickups.length, 1);
  assert.equal(pickups[0].item, "ammo_rockets", "the registry itself must store the map's true classname, not weapon_rocketlauncher");
});

// ---- impacts: one per explosion, LG hits with their shooter ----

const ET_GENERAL = 0;
const ET_EVENTS = 13;
const EV_MISSILE_HIT = 47;
const EV_MISSILE_MISS = 48;
const WP_ROCKET = 5;
const WP_SHAFT = 6;
const EF_FIRING = 1 << 8;

/** A rocket after G_ExplodeMissile: ET_GENERAL carrying EV_MISSILE_MISS (first event: toggle bit 0x100). */
function explodedRocket({ number = 200, x, y, z, clientNum = 1 }) {
  const ent = createEntityState();
  ent.number = number;
  ent.eType = ET_GENERAL;
  ent.pos.trType = TR_STATIONARY;
  ent.pos.trBase = [x, y, z];
  ent.weapon = WP_ROCKET;
  ent.clientNum = clientNum;
  ent.event = EV_MISSILE_MISS | 0x100;
  return ent;
}

/** An LG impact temp entity as the server sends it: no shooter, clientNum 0. */
function shaftTempEntity({ number = 300, ev, weapon, x, y, z, victim = 0 }) {
  const ent = createEntityState();
  ent.number = number;
  ent.eType = ET_EVENTS + ev;
  ent.pos.trType = TR_STATIONARY;
  ent.pos.trBase = [x, y, z];
  ent.weapon = weapon;
  ent.otherEntityNum = victim;
  ent.newEvent = true;
  return ent;
}

/** clientNum's player entity firing the LG along +x from (x,y,z). */
function lgShooter({ clientNum, x, y, z, yaw = 0 }) {
  const ent = otherPlayerEntity({ clientNum, x, y, z });
  ent.weapon = WP_SHAFT;
  ent.eFlags = EF_FIRING;
  ent.apos.trBase = [0, yaw, 0];
  return ent;
}

const impactsOf = (replay) => replay.events.filter((e) => e.event === "impacts").flatMap((e) => e.impacts);
const beamsOf = (replay) => replay.events.filter((e) => e.event === "beams").flatMap((e) => e.beams);

test("an exploded missile that stays in several snapshots is one explosion, not one per snapshot", () => {
  const rocket = { x: 500, y: 20, z: 30 };
  const parser = fakeParser([
    { serverTime: 1000, entities: [explodedRocket(rocket)] },
    { serverTime: 1025, entities: [explodedRocket(rocket)] },
    { serverTime: 1100, entities: [explodedRocket(rocket)] },
    // out of this POV's view for a moment, then back while still not freed
    { serverTime: 1200, entities: [] },
    { serverTime: 1300, entities: [explodedRocket(rocket)] },
    // the same slot reused by a later rocket: a new explosion
    { serverTime: 2500, entities: [explodedRocket({ x: -100, y: 0, z: 0 })] },
  ]);
  const replay = demoToReplay(parser, { povClientNum: 0, mapTable: [] });
  const explosions = impactsOf(replay).filter((i) => i.kind === "explosion");
  assert.deepEqual(
    explosions.map((i) => [i.x, i.y, i.z]),
    [
      [500, 20, 30],
      [-100, 0, 0],
    ],
  );
});

test("an LG wall hit gets its shooter from the aim ray and ends the beam there, also in the next snapshot", () => {
  const parser = fakeParser([
    {
      serverTime: 1000,
      entities: [lgShooter({ clientNum: 1, x: 100, y: 0, z: 0 })],
      changedEntities: [shaftTempEntity({ ev: EV_MISSILE_MISS, weapon: 0, x: 400, y: 10, z: 0 })],
    },
    // the LG fires every 50 ms: no hit of its own in this snapshot
    { serverTime: 1025, entities: [lgShooter({ clientNum: 1, x: 100, y: 0, z: 0 })] },
  ]);
  const replay = demoToReplay(parser, { povClientNum: 0, mapTable: [] });

  const impacts = impactsOf(replay);
  assert.equal(impacts.length, 1, "the server's hit only, no made-up marker at the beam tip");
  assert.deepEqual(impacts[0], {
    kind: "shaft",
    weapon: WP_SHAFT,
    weapon_slug: "lightninggun",
    clientNum: 1,
    x: 400,
    y: 10,
    z: 0,
  });
  const beams = beamsOf(replay);
  assert.equal(beams.length, 2);
  for (const b of beams) {
    assert.equal(b.clientNum, 1);
    assert.deepEqual([b.x1, b.y1, b.z1], [400, 10, 0], "the beam stops at the wall, not at 768 units");
  }
});

test("an LG hit on a player is the other shooter's, never the victim's own", () => {
  // Both fire the LG at each other along the x axis; the hit lands on player 1 (victim).
  const parser = fakeParser([
    {
      serverTime: 1000,
      entities: [
        lgShooter({ clientNum: 1, x: 300, y: 0, z: 0, yaw: 180 }),
        lgShooter({ clientNum: 2, x: 10, y: 0, z: 0 }),
      ],
      changedEntities: [shaftTempEntity({ ev: EV_MISSILE_HIT, weapon: WP_SHAFT, x: 290, y: 0, z: 0, victim: 1 })],
    },
  ]);
  parser.gamestate.players[2] = { n: "C" };
  parser.playerRows = () => [{ clientNum: 0 }, { clientNum: 1 }, { clientNum: 2 }];
  const replay = demoToReplay(parser, { povClientNum: 0, mapTable: [] });
  const impacts = impactsOf(replay);
  assert.equal(impacts.length, 1);
  assert.equal(impacts[0].kind, "shaft");
  assert.equal(impacts[0].clientNum, 2);
});

test("an anonymous missile miss off every LG aim ray keeps its old kind", () => {
  const parser = fakeParser([
    {
      serverTime: 1000,
      entities: [lgShooter({ clientNum: 1, x: 100, y: 0, z: 0 })],
      changedEntities: [shaftTempEntity({ ev: EV_MISSILE_MISS, weapon: 0, x: 400, y: 300, z: 0 })],
    },
  ]);
  const replay = demoToReplay(parser, { povClientNum: 0, mapTable: [] });
  const impacts = impactsOf(replay);
  assert.equal(impacts.length, 1);
  assert.equal(impacts[0].kind, "missile");
  const [beam] = beamsOf(replay);
  assert.equal(Math.round(beam.x1 - beam.x0), 768, "no hit on its ray: full range");
});

test("positions rows carry the entity's pitch next to yaw", () => {
  const ent = otherPlayerEntity({ clientNum: 1, x: 100, y: 200, z: 300 });
  ent.apos.trBase = [20.54, -88.44, 0];
  const parser = fakeParser([{ serverTime: 1000, entities: [ent] }]);

  const replay = demoToReplay(parser, { povClientNum: 0, mapTable: [] });
  const positions = replay.events.filter((e) => e.event === "positions");
  assert.ok(positions.length >= 1);
  const row = positions[0].players.find((p) => p.clientNum === 1);
  assert.equal(row.yaw, -88.4);
  assert.equal(row.pitch, 20.5);
});

test("a weapon dropped next to its own map spot is taken as a drop, the map item keeps its respawn", () => {
  // Real v1.1.1 recording: the map LG was taken, then a player died next to
  // its spot and the killer took the dropped LG - reported as the map LG
  // taken again, which moved its respawn by 2.4 s.
  const PICKUP = { event: EV_ITEM_PICKUP_RAW, eventParm: WEAPON_ROCKETLAUNCHER_INDEX };
  const rocket = (x) => ({ ...itemEntity({ x, y: 0, z: 0, modelindex: WEAPON_ROCKETLAUNCHER_INDEX }), number: 200 });
  const dropped = { ...itemEntity({ x: 45, y: 0, z: 40, trType: TR_INTERPOLATE, modelindex: WEAPON_ROCKETLAUNCHER_INDEX }), number: 300, modelindex2: 1 };
  const other = (over = {}) => otherPlayerEntity({ clientNum: 1, x: 40, y: 0, z: 0, ...over });
  const replay = demoToReplay(
    fakeParser([
      { serverTime: 100000, playerState: null, entities: [rocket(0), other()], changedEntities: [] },
      { serverTime: 100025, playerState: null, entities: [other(PICKUP)], changedEntities: [] },
      { serverTime: 102000, playerState: null, entities: [other(PICKUP), dropped], changedEntities: [] },
      { serverTime: 102025, playerState: null, entities: [other({ ...PICKUP, event: EV_ITEM_PICKUP_RAW ^ 0x300 })], changedEntities: [] },
    ]),
    { mapTable: [{ classname: "weapon_rocketlauncher", x: 0, y: 0, z: 0 }] },
  );
  const taken = replay.events.filter((e) => e.event === "pickup" && e.action === "pickup");
  assert.deepEqual(taken.map((e) => [e.game_time_ms, e.item, e.x]), [
    [25, "weapon_rocketlauncher", 0],
    [2025, "weapon_rocketlauncher", 45],
  ]);
});

test("a POV that joins from the spectators, or leaves to them, is a player only while playing", () => {
  // Real v1.1.1 FFA recording: a player joined 26 s into the match, and the
  // chase-cam playerState before that was reported as the player, alive.
  const at = (serverTime, clientNum, x, health) => {
    const ps = ownPlayerState({ x, y: 0, z: 0 });
    ps.clientNum = clientNum;
    ps.stats[0] = health;
    return { serverTime, playerState: ps, entities: [], changedEntities: [] };
  };
  const parser = {
    ...fakeParser([at(100000, 1, 500, 170), at(100500, 0, 900, 0), at(101000, 0, 10, 100), at(101500, 0, 20, 90), at(102000, 1, 700, 60)]),
    clientChanges: [
      { snapIndex: 0, clientNum: 0, row: { n: "A", t: "3" } },
      { snapIndex: 0, clientNum: 1, row: { n: "B", t: "0" } },
      { snapIndex: 2, clientNum: 0, row: { n: "A", t: "0" } },
      { snapIndex: 4, clientNum: 0, row: { n: "A", t: "3" } },
    ],
  };
  parser.gamestate = { clientNum: 0, players: { 1: { n: "B", t: "0" } }, spectators: { 0: { n: "A", t: "3" } } };
  const replay = demoToReplay(parser, { mapTable: null });
  const seen = replay.events.filter((e) => e.event === "positions")
    .map((e) => [e.game_time_ms, ...e.players.map((p) => `${p.clientNum}@${p.x}`)]);
  assert.deepEqual(seen, [[0, "1@500"], [1000, "0@10"], [1500, "0@20"], [2000, "1@700"]]);
  assert.deepEqual(replay.meta.roster.map((r) => r.name), ["A", "B"]);
  assert.equal(liveClientNumFromParser(parser), 0);
});

test("another player's entity (TR_INTERPOLATE, trTime 0) is placed at its base, not extrapolated", () => {
  // Real FFA recording: with a small velocity the extrapolated spot stayed
  // inside the world limits and the bot was reported thousands of units away.
  const ent = otherPlayerEntity({ clientNum: 1, x: 292, y: -342, z: 88 });
  ent.pos.trType = 1; // the wire value
  ent.pos.trDelta = [0, -155, 0];
  const replay = demoToReplay(
    fakeParser([{ serverTime: 45675, playerState: null, entities: [ent], changedEntities: [] }]),
    { mapTable: null },
  );
  const [row] = replay.events.find((e) => e.event === "positions").players;
  assert.deepEqual([row.x, row.y, row.z, row.vx, row.vy], [292, -342, 88, 0, -155]);
});

test("a spectator switching to another player does not turn the items left behind into pickups", () => {
  const follow = (serverTime, clientNum, x, entities) => {
    const ps = ownPlayerState({ x, y: 0, z: 0 });
    ps.clientNum = clientNum;
    ps.stats[0] = 100;
    return { serverTime, playerState: ps, entities, changedEntities: [] };
  };
  const armor = itemEntity({ x: 10, y: 0, z: 0 });
  const other = otherPlayerEntity({ clientNum: 0, x: 20, y: 0, z: 0 });
  const parser = fakeParser([follow(100000, 0, 20, [armor]), follow(100025, 1, 900, [other]), follow(100050, 1, 900, [other])]);
  parser.gamestate = { clientNum: 5, players: { 0: { n: "A" }, 1: { n: "B" } }, spectators: { 5: { n: "S", t: "3" } } };
  const replay = demoToReplay(parser, { mapTable: null });
  assert.equal(replay.events.filter((e) => e.event === "pickup").length, 0);
});
const ARMOR_SHARD_INDEX = 1; // QL91_ITEM_CLASSNAMES[1] (constants.js)
const shardAt = (number, x, y = 0, z = 0) => ({ ...itemEntity({ x, y, z, modelindex: ARMOR_SHARD_INDEX }), number });
const pickupRows = (replay) => replay.events
  .filter((e) => e.event === "pickup")
  .map((e) => [e.game_time_ms, e.action, e.x, e.clientNum, e.source]);

test("an item gone from the snapshot counts as taken only within the game's pickup reach, height included", () => {
  const replayAt = (z, serverinfo) => {
    const parser = fakeParser([
      { serverTime: 1000, entities: [shardAt(200, 0), otherPlayerEntity({ clientNum: 1, x: 20, y: 0, z })] },
      { serverTime: 1025, entities: [otherPlayerEntity({ clientNum: 1, x: 20, y: 0, z })] },
    ]);
    parser.gamestate.configstrings = { 0: serverinfo };
    return pickupRows(demoToReplay(parser, { povClientNum: 0, mapTable: [], includePickups: true }));
  };
  const taken = [[25, "pickup", 0, 1, undefined]];
  assert.deepEqual(replayAt(24, "\\g_itemHeight\\15"), taken);
  assert.deepEqual(replayAt(60, "\\g_itemHeight\\15"), [], "a floor above, duel item height");
  assert.deepEqual(replayAt(60, "\\g_itemHeight\\35"), taken);
  assert.deepEqual(replayAt(448, "\\g_itemHeight\\35"), []);
});

test("players moved by a map_restart did not run through the items in between", () => {
  const at = (serverTime, snapFlags, x, items) => (
    { serverTime, snapFlags, entities: [...items, otherPlayerEntity({ clientNum: 1, x, y: 0, z: 0 })] });
  const run = (flags) => pickupRows(demoToReplay(
    fakeParser([at(1000, 0, -300, [shardAt(200, 0)]), at(1025, flags, 300, [])]),
    { povClientNum: 0, mapTable: [], includePickups: true },
  ));
  assert.equal(run(0).length, 1);
  assert.equal(run(4).length, 0, "SNAPFLAG_SERVERCOUNT toggled");
});

test("a pickup event in a row of shards names the one that has just gone, not the nearest", () => {
  const event = { event: EV_ITEM_PICKUP_RAW, eventParm: ARMOR_SHARD_INDEX };
  const replay = demoToReplay(
    fakeParser([
      { serverTime: 1000, entities: [shardAt(200, 0), shardAt(201, 48), otherPlayerEntity({ clientNum: 1, x: 10, y: 0, z: 0 })] },
      { serverTime: 1025, entities: [shardAt(200, 0), otherPlayerEntity({ clientNum: 1, x: 16, y: 0, z: 0, ...event })] },
    ]),
    { povClientNum: 0, mapTable: [], includePickups: true },
  );
  assert.deepEqual(pickupRows(replay), [[25, "pickup", 48, 1, "entity"]]);
});

test("the body of a player lying next to the living one does not repeat their last pickup", () => {
  // Real f7tortured duel: one small health was reported again every snapshot,
  // and with that the next ones in the row.
  const body = { ...otherPlayerEntity({ clientNum: 1, x: 900, y: 0, z: 0 }), clientNum: 1 };
  const alive = (over) => ({ ...otherPlayerEntity({ clientNum: 1, x: 10, y: 0, z: 0, ...over }), number: 1, clientNum: 1 });
  const event = { event: EV_ITEM_PICKUP_RAW, eventParm: ARMOR_SHARD_INDEX };
  const replay = demoToReplay(
    fakeParser([
      { serverTime: 1000, entities: [alive(), body, shardAt(200, 0), shardAt(201, 48)] },
      { serverTime: 1025, entities: [alive(event), body, shardAt(201, 48)] },
      { serverTime: 1050, entities: [alive(event), body, shardAt(201, 48)] },
      { serverTime: 1075, entities: [alive(event), body, shardAt(201, 48)] },
    ]),
    { povClientNum: 0, mapTable: [], includePickups: true },
  );
  assert.deepEqual(pickupRows(replay), [[25, "pickup", 0, 1, "entity"]]);
});

test("a dropped weapon named by a pickup event is gone at that moment", () => {
  const dropped = { ...itemEntity({ x: 45, y: 0, z: 0, modelindex: WEAPON_ROCKETLAUNCHER_INDEX }), number: 300, modelindex2: 1 };
  const other = (over = {}) => otherPlayerEntity({ clientNum: 1, x: 40, y: 0, z: 0, ...over });
  const replay = demoToReplay(
    fakeParser([
      { serverTime: 100000, playerState: null, entities: [other(), dropped], changedEntities: [] },
      { serverTime: 100500, playerState: null, entities: [other(), dropped], changedEntities: [] },
      { serverTime: 100525, playerState: null, entities: [other({ event: EV_ITEM_PICKUP_RAW, eventParm: WEAPON_ROCKETLAUNCHER_INDEX })], changedEntities: [] },
    ]),
    { mapTable: [], includePickups: true },
  );
  const gone = replay.events.filter((e) => e.event === "item_drop" && e.action === "gone");
  assert.deepEqual(gone.map((e) => [e.game_time_ms, e.x, e.source]), [[525, 45, "entity"]]);
});
