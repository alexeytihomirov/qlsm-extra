import assert from "node:assert/strict";
import { test } from "node:test";
import { gameTimeAt, parseFightClock, parseMatchClock, serverTimeAt } from "./demo-match-clock.js";
import { mergeReplays } from "./match-to-replay.js";

const cs = (serverTime, index, text) => ({ serverTime, index, text });
// The configstring sequence of a real v1.1.1 recording with one 13.1 s pause.
const REAL = [
  cs(0, 13, "165000"),
  cs(196375, 13, "196375"),
  cs(230100, 669, "230100"),
  cs(240375, 669, ""),
  cs(240375, 13, "209500"),
];
const parser = (clockChanges, snapshots = []) => ({ clockChanges, snapshots, gamestate: { config: {} } });

test("the clock before a pause is not shifted by its length", () => {
  const clock = parseFightClock(parser(REAL));
  assert.deepEqual(clock, {
    fightStartMs: 196375,
    pauses: [{ serverTime: 230100, clockMs: 33725, resumedStartMs: 209500 }],
  });
  assert.equal(gameTimeAt(clock, 186375), -10000);
  assert.equal(gameTimeAt(clock, 206375), 10000);
  assert.equal(gameTimeAt(clock, 230100), 33725);
});

test("the clock stands still during the pause and goes on after it", () => {
  const clock = parseFightClock(parser(REAL));
  assert.equal(gameTimeAt(clock, 236000), 33725);
  assert.equal(gameTimeAt(clock, 243225), 33725);
  assert.equal(gameTimeAt(clock, 243475), 33975);
  assert.equal(serverTimeAt(clock, 33725), 230100);
  assert.equal(serverTimeAt(clock, 33975), 243475);
});

test("two pauses add up", () => {
  const clock = parseFightClock(parser([
    cs(0, 13, "1000"),
    cs(11000, 669, "11000"), cs(15975, 13, "6000"), cs(15975, 669, ""),
    cs(26000, 669, "26000"), cs(28975, 669, ""), cs(29000, 13, "9000"),
  ]));
  assert.deepEqual([500, 11000, 14000, 16500, 26000, 28000, 30000].map((t) => gameTimeAt(clock, t)),
    [-500, 10000, 10000, 10500, 20000, 20000, 21000]);
});

test("a recording that ends paused keeps the clock at the pause", () => {
  const clock = parseFightClock(parser([cs(0, 13, "1000"), cs(5000, 669, "5000")]));
  assert.equal(gameTimeAt(clock, 9000), 4000);
});

test("a recording started during the pause resumes on the match clock", () => {
  const clock = parseFightClock(parser([cs(0, 13, "1000"), cs(0, 669, "5000"), cs(8000, 669, ""), cs(8000, 13, "4000")]));
  assert.equal(gameTimeAt(clock, 7000), 4000);
  assert.equal(gameTimeAt(clock, 9000), 5000);
});

test("a new fight drops the pauses of the old one", () => {
  const clock = parseFightClock(parser([...REAL, cs(500000, 13, "500000")]));
  assert.deepEqual(clock, { fightStartMs: 500000, pauses: [] });
});

test("without clock changes the last start time is used", () => {
  const p = { snapshots: [{ serverTime: 100 }, { serverTime: 900 }], gamestate: { config: { level_start_time: "400" } } };
  assert.deepEqual(parseMatchClock(p), {
    recordingStartMs: 100, fightStartMs: 400, pauses: [], countdownLeadMs: 300, durationMs: 800,
  });
});

test("a POV that joined after the pause stays on the shared clock", () => {
  const replay = (clientNum, start, pauses, recordingStart, times) => ({
    clientNum,
    replay: {
      meta: {
        map_name: "bloodrun", gametype: "duel", roster: [{ clientNum, name: "p" + clientNum }],
        match_start_server_time: start, recording_start_server_time: recordingStart, clock_pauses: pauses,
      },
      events: times.map((t) => ({
        event: "positions", t: 0, game_time_ms: t,
        players: [{ clientNum, x: t, y: 1, z: 1, health: 100, alive: true }],
      })),
    },
  });
  const pauses = [{ serverTime: 230100, clockMs: 33725, resumedStartMs: 209500 }];
  const merged = mergeReplays([
    replay(1, 209500, [], 250000, [50000, 50025]),
    replay(0, 196375, pauses, 186375, [20000, 50000, 50025]),
  ]);
  assert.equal(merged.meta.match_start_server_time, 196375);
  assert.deepEqual(merged.meta.clock_pauses, pauses);
  const at = merged.events.filter((e) => e.event === "positions" && e.game_time_ms === 50000);
  assert.equal(at.length, 1);
  assert.deepEqual(at[0].players.map((p) => p.clientNum).sort(), [0, 1]);
  // "t" is wall time since the first recording started, pause included.
  assert.equal(at[0].t, 50000 + 209500 - 186375);
  assert.equal(merged.events.find((e) => e.game_time_ms === 20000).t, 30000);
});
