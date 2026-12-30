import assert from "node:assert/strict";
import { test } from "node:test";
import { itemHeightFromServerinfo, movedThroughPickupReach } from "./item-reach.js";

const item = { x: 0, y: 0, z: 0 };
const reach = (x, y, z, itemHeight = 35) => movedThroughPickupReach(null, { x, y, z }, item, itemHeight);

test("g_itemHeight comes from the recording's serverinfo, 35 when it has none", () => {
  assert.equal(itemHeightFromServerinfo("\\mapname\\aerowalk\\g_itemHeight\\15\\sv_fps\\40"), 15);
  assert.equal(itemHeightFromServerinfo("\\mapname\\aerowalk"), 35);
  assert.equal(itemHeightFromServerinfo(undefined), 35);
});

test("reach is the game's box: 36 aside, 50 below the item, g_itemHeight + 29 above it", () => {
  // One unit more is allowed everywhere: positions on the wire are rounded.
  assert.deepEqual([reach(37, 0, 0), reach(38, 0, 0), reach(0, -37, 0), reach(0, -38, 0)], [true, false, true, false]);
  assert.deepEqual([reach(0, 0, -51), reach(0, 0, -52)], [true, false]);
  assert.deepEqual([reach(0, 0, 65), reach(0, 0, 66)], [true, false]);
  assert.deepEqual([reach(0, 0, 45, 15), reach(0, 0, 46, 15)], [true, false]);
});

test("a player who ran through the item between two snapshots reached it, one who passed above did not", () => {
  const run = (z) => movedThroughPickupReach({ x: -100, y: 0, z }, { x: 100, y: 0, z }, item, 15);
  assert.equal(run(24), true);
  assert.equal(run(200), false);
  assert.equal(movedThroughPickupReach({ x: -100, y: 0, z: 24 }, { x: 0, y: 100, z: 24 }, item, 15), false);
});
