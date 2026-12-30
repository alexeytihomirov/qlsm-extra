// Which players could have touched an item: the game's own rule, read out of
// qagamex64.so (build 1069) - BG_PlayerTouchesItem() at 0x53f70, called from
// G_TouchTriggers() for every ET_ITEM. The item is touched while
//   |player.x - item.x| <= 36, |player.y - item.y| <= 36,
//   -50 <= player.z - item.z <= g_itemHeight + 29
// (flags ignore the cvar and use 35). Unlike Quake 3 there is no flat 36 up:
// g_itemHeight comes from the factory (35 by default, 15 on the duel ones) and
// is part of the serverinfo, so every recording carries its own value. Checked
// against ~8900 pickup events of real matches: the item that vanished was inside
// this box for all of them, give or take the position rounding below.
const REACH_XY = 36;
const REACH_BELOW = 50;
const REACH_ABOVE_ITEM_HEIGHT = 29;
const DEFAULT_ITEM_HEIGHT = 35;
// Other players' entity positions are rounded to whole units on the wire.
const POSITION_ROUNDING = 1;

/** g_itemHeight of the recorded match. */
export function itemHeightFromServerinfo(serverinfo) {
  const m = /\\g_itemHeight\\(\d+)/i.exec(String(serverinfo || ""));
  return m ? Number(m[1]) : DEFAULT_ITEM_HEIGHT;
}

/**
 * True when a player moving straight from `from` to `to` ({x,y,z}) between two
 * snapshots was within pickup reach of the item at any point of that move.
 * from: null when only the end position is known.
 */
export function movedThroughPickupReach(from, to, item, itemHeight) {
  const start = from || to;
  let enter = 0;
  let leave = 1;
  const bounds = [
    ["x", REACH_XY, REACH_XY],
    ["y", REACH_XY, REACH_XY],
    ["z", REACH_BELOW, itemHeight + REACH_ABOVE_ITEM_HEIGHT],
  ];
  for (const [axis, below, above] of bounds) {
    const lo = item[axis] - below - POSITION_ROUNDING;
    const hi = item[axis] + above + POSITION_ROUNDING;
    const move = to[axis] - start[axis];
    if (move === 0) {
      if (start[axis] < lo || start[axis] > hi) return false;
      continue;
    }
    const a = (lo - start[axis]) / move;
    const b = (hi - start[axis]) / move;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
    if (enter > leave) return false;
  }
  return true;
}
