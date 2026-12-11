// Run: node tests/maps.check.ts  — fails loudly if a map is broken or the match rules regress.
import assert from 'node:assert/strict';
import { Grid, reachable } from '../src/shared/grid.ts';
import { ONLINE_MAPS } from '../src/shared/maps.ts';
import { matchWinner } from '../src/shared/rules.ts';
import { HORROR_ROOMS } from '../src/shared/horrorRooms.ts';
import { CollisionWorld } from '../src/systems/Collision.ts';

for (const m of ONLINE_MAPS) {
  const g = new Grid(m.rows);
  assert.ok(m.rows.every((r) => r.length === g.w), `${m.id}: rows differ in length`);
  const keys = g.find('k'), spawns = g.find('p'), chef = g.find('c'), exits = g.find('E');
  assert.equal(keys.length, 3, `${m.id}: needs 3 key spawns`);
  assert.equal(m.keys?.length, 3, `${m.id}: needs 3 key labels`);
  assert.ok(spawns.length >= 5, `${m.id}: needs 5 potato spawns`);
  assert.equal(chef.length, 1, `${m.id}: one chef spawn`);
  assert.equal(exits.length, 1, `${m.id}: exactly one exit`);
  const ex = g.exit(), inner = g.cellAt(ex.ix, ex.iz);
  for (const s of spawns) {
    const ok = reachable(g, s, 'potato');
    for (const k of keys) assert.ok(ok(k.c, k.r), `${m.id}: key ${k.c},${k.r} unreachable from spawn ${s.c},${s.r}`);
    assert.ok(ok(inner.c, inner.r), `${m.id}: exit unreachable from spawn ${s.c},${s.r}`);
  }
  const chefOk = reachable(g, chef[0], 'chef');
  for (const s of spawns) assert.ok(chefOk(s.c, s.r), `${m.id}: chef cannot reach spawn ${s.c},${s.r}`);
  // Outer border must be solid so nobody leaves the map.
  for (let c = 0; c < g.w; c++) for (const r of [0, g.h - 1]) assert.ok(g.block(g.ch(c, r)), `${m.id}: hole in border ${c},${r}`);
  for (let r = 0; r < g.h; r++) for (const c of [0, g.w - 1]) assert.ok(g.block(g.ch(c, r)), `${m.id}: hole in border ${c},${r}`);
  const w = new CollisionWorld(); g.buildCollision(w);
  for (const s of [...spawns, ...chef]) assert.ok(!w.overlaps(s.x, s.z, 0.7, 'chef'), `${m.id}: spawn inside a wall`);
  console.log(`ok  ${m.id}: ${g.w}x${g.h} cells, ${w.list.length} colliders`);
}

for (const room of HORROR_ROOMS) {
  const g = new Grid(room.rows);
  assert.ok(room.rows.every((r) => r.length === g.w), `${room.id}: rows differ in length`);
  const start = g.find('p')[0], exit = g.find('E')[0];
  assert.ok(start && exit, `${room.id}: needs p and E`);
  // With every door and steam wall open, the exit must be reachable.
  const open = new Grid(room.rows.map((r) => r.replace(/[DS]/g, '.')));
  const inner = open.cellAt(open.exit().ix, open.exit().iz);
  assert.ok(reachable(open, start, 'potato')(inner.c, inner.r), `${room.id}: exit unreachable`);
  for (const ch of room.need ?? []) assert.ok(g.find(ch).length, `${room.id}: missing marker ${ch}`);
  console.log(`ok  horror ${room.id}: ${g.w}x${g.h}`);
}

const S = (id: string, wins: number) => ({ id, slot: 0, wins });
assert.deepEqual(matchWinner([S('a', 1), S('b', 1), S('c', 1)], ['a', 'b', 'c']), { winner: 'c', tieBreak: true });
assert.deepEqual(matchWinner([S('a', 2), S('b', 1)], ['a', 'b', 'a']), { winner: 'a', tieBreak: false });
assert.deepEqual(matchWinner([S('a', 1), S('b', 1), S('c', 0)], ['b', 'a', null]), { winner: 'a', tieBreak: true });
assert.deepEqual(matchWinner([S('a', 0)], [null]), { winner: null, tieBreak: false });
console.log('ok  match winner and tie-break');
