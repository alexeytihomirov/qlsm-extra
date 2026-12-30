/** Wall / game clock from demo configstrings (level_start_time = fight start). */

const CS_LEVEL_START_TIME = 13;
const CS_PAUSE_START = 669;
// The two unpause configstrings (669 cleared, 13 moved) arrive together; a
// start time that moves later than this after the pause ended is a new fight.
const UNPAUSE_PAIR_MS = 1000;

function msValue(raw) {
  if (raw == null) return null;
  const n = Number(String(raw).replace(/"/g, "").trim());
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function parseLevelStartTimeMs(parser) {
  return msValue(parser.gamestate.config?.level_start_time ?? parser.gamestate.configstrings?.[CS_LEVEL_START_TIME]);
}

/**
 * Fight start and pauses of one recording. A pause freezes the scoreboard
 * clock while serverTime runs on; at the unpause the engine moves
 * level_start_time forward by the paused time. One start time for the whole
 * recording would therefore put everything before the pause off by its length.
 *
 * Returns { fightStartMs, pauses: [{ serverTime, clockMs, resumedStartMs }] }:
 * fightStartMs is the start time before any recorded pause, resumedStartMs the
 * one after the pause (null when the recording ends paused).
 */
export function parseFightClock(parser) {
  const changes = parser.clockChanges || [];
  let start = null;
  let pauses = [];
  let open = null;
  for (const { serverTime, index, text } of changes) {
    const value = msValue(text);
    if (index === CS_PAUSE_START) {
      if (value != null && start != null) {
        open = { serverTime: value, clockMs: value - start, resumedStartMs: null, endedAt: null };
        pauses.push(open);
      } else if (open) {
        open.endedAt = serverTime;
      }
      continue;
    }
    if (index !== CS_LEVEL_START_TIME || value == null) continue;
    if (open && value > start && (open.endedAt == null || serverTime - open.endedAt <= UNPAUSE_PAIR_MS)) {
      open.resumedStartMs = value;
    } else if (value !== start) {
      pauses = [];
      open = null;
    }
    start = value;
  }
  if (start == null) return { fightStartMs: parseLevelStartTimeMs(parser), pauses: [] };
  const first = pauses.length ? pauses[0].serverTime - pauses[0].clockMs : start;
  return {
    fightStartMs: first,
    // A pause seen only as "paused" and then "running" with no new start time
    // cannot be placed on the clock.
    pauses: pauses
      .filter((p) => p.clockMs >= 0 && (p.resumedStartMs != null || p.endedAt == null))
      .map(({ serverTime, clockMs, resumedStartMs }) => ({ serverTime, clockMs, resumedStartMs })),
  };
}

/** Scoreboard clock (ms) at a serverTime; stands still during a pause. */
export function gameTimeAt({ fightStartMs, pauses = [] }, serverTime) {
  let clockMs = serverTime - fightStartMs;
  for (const p of pauses) {
    if (serverTime < p.serverTime) break;
    clockMs = p.resumedStartMs == null ? p.clockMs : Math.max(p.clockMs, serverTime - p.resumedStartMs);
  }
  return clockMs;
}

/** Inverse of gameTimeAt: a paused clock value maps to the start of the pause. */
export function serverTimeAt({ fightStartMs, pauses = [] }, gameTimeMs) {
  let start = fightStartMs;
  for (const p of pauses) {
    if (gameTimeMs <= p.clockMs || p.resumedStartMs == null) break;
    start = p.resumedStartMs;
  }
  return gameTimeMs + start;
}

export function parseMatchClock(parser) {
  const recordingStartMs = parser.snapshots.length ? parser.snapshots[0].serverTime : 0;
  const fight = parseFightClock(parser);
  const fightStartMs = fight.fightStartMs ?? recordingStartMs;
  const pauses = fight.pauses;
  const countdownLeadMs = Math.max(0, fightStartMs - recordingStartMs);
  const durationMs =
    parser.snapshots.length > 0
      ? parser.snapshots[parser.snapshots.length - 1].serverTime - recordingStartMs
      : 0;
  return { recordingStartMs, fightStartMs, pauses, countdownLeadMs, durationMs };
}
