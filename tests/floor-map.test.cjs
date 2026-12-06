const { test } = require('node:test');
const assert = require('node:assert/strict');
const { FloorMap } = require('../dist/floor-map.js');

const p = (x, y) => ({ x, y });
const node = (id, x, y) => ({ id, x, y });
function hallway() {
  return {
    version: 1,
    id: 'synthetic-floor',
    walls: [[p(2, -5), p(2, -.6)], [p(2, .6), p(2, 5)]],
    nodes: [
      node('west', 0, 0), node('opening', 2, 0), node('east', 5, 0),
      node('west-detour', 0, 1), node('east-detour', 4, 1), node('isolated', 5, 4)
    ],
    links: [
      ['west', 'west-detour'], ['west-detour', 'opening'], ['opening', 'east-detour'],
      ['east-detour', 'east'], ['west', 'opening'], ['opening', 'east']
    ],
    rooms: [
      { id: 'A', name: 'West room', entrance: 'west' },
      { id: 'B', name: 'East room', entrance: 'east' },
      { id: 'C', name: 'Unconnected room', entrance: 'isolated' }
    ]
  };
}

test('routing uses measured link lengths between room entrances and handles unreachable rooms', () => {
  const map = new FloorMap(hallway());
  const eastbound = map.route('A', 'B');
  assert.equal(eastbound.lengthM, 5);
  assert.deepEqual(eastbound.points.map(point => point.id), ['west', 'opening', 'east']);
  assert.deepEqual(map.route('B', 'A').points.map(point => point.id), ['east', 'opening', 'west']);
  assert.equal(map.route('A', 'C'), null);
  assert.equal(map.route('A', 'A').lengthM, 0);
});

test('a full step can cross the door gap but clips at the first wall even with a free endpoint', () => {
  const map = new FloorMap(hallway());
  assert.deepEqual(map.constrainStep(p(1, 0), p(3, 0)), { position: p(3, 0), blocked: false });
  assert.deepEqual(map.constrainStep(p(1, 1), p(3, 1)), { position: p(1.98, 1), blocked: true });
  assert.equal(map.constrainStep(p(1, .6), p(3, .6)).blocked, true);
});

test('a route link through a wall invalidates the map', () => {
  const data = hallway();
  data.links.push(['west-detour', 'east-detour']);
  assert.throws(() => new FloorMap(data), /crosses a wall/);
});

test('replay coordinates rotate onto the map and successive steps start at the constrained position', () => {
  const map = new FloorMap(hallway());
  const replay = map.projectTrace([p(0, 0), p(-1, 0), p(-1, 3), p(0, 3), p(0, 4)], 'A', 'opening');
  const rounded = replay.points.map(({ x, y }) => p(Number(x.toFixed(6)), Number(y.toFixed(6))));
  assert.deepEqual(rounded, [p(0, 0), p(0, 1), p(1.98, 1), p(1.98, 0), p(2.98, 0)]);
  assert.deepEqual(replay.endpoint, replay.points.at(-1));
  assert.equal(replay.wallLimitedSteps, 1);
});

test('explicit corrections retain their trace break after floor alignment', () => {
  const map = new FloorMap(hallway());
  assert.deepEqual(map.projectTrace([p(0, 0), p(0, 1), null, p(0, 3)], 'A', 'opening').points,
    [p(0, 0), p(1, 0), null, p(3, 0)]);
});
