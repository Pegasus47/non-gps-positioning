const test = require('node:test');
const assert = require('node:assert/strict');
const { FloorMap } = require('../dist/floor-map.js');
const RouteProgress = require('../dist/route-progress.js');
const floor = new FloorMap(require('../dist/dblock.json'));

test('every pair of D-block rooms has a route between its doorways', () => {
  assert.equal(floor.rooms.size, 28);
  for (const from of floor.rooms.keys()) {
    for (const to of floor.rooms.keys()) {
      const route = floor.route(from, to);
      assert.equal(route.points[0], floor.roomEntrance(from));
      assert.equal(route.points.at(-1), floor.roomEntrance(to));
      assert.equal(route.lengthM === 0, from === to);
    }
  }
});

test('steps follow collinear edges through heading drift and wait for the turn before entering the next leg', () => {
  const route = new RouteProgress([{x:0,y:0},{x:0,y:1},{x:0,y:3},{x:2,y:3}]);
  route.step(1.5,-30);
  route.step(2,25);
  assert.deepEqual(route.position,{x:0,y:3});
  route.step(1,0);
  assert.equal(route.remaining,2);
  route.step(1,82);
  assert.deepEqual(route.position,{x:1,y:3});
  route.step(2,55);
  route.step(1,0);
  assert.ok(route.arrived);
  assert.equal(route.remaining,0);
});

test('measured walking can drift, backtrack, warn, and recover independently of the route', () => {
  const r = RouteProgress.measured([{x:0,y:0},{x:0,y:12}], []);
  r.step(1,30);
  assert.ok(Math.abs(r.position.x-.5)<1e-8);
  for (let i=0; i<4; i++) r.step(1,0);
  const before = r.remaining;
  r.step(1,180); r.step(1,180);
  assert.equal(r.reverseSteps,2);
  assert.ok(r.remaining > before+1.99);
  r.step(1,0);
  assert.equal(r.reverseSteps,0);
});
test('measured trace clips at a wall while raw trace continues; no arrival through a wall', () => {
  const r = RouteProgress.measured([{x:0,y:0},{x:0,y:2}], [[{x:-2,y:1.8},{x:2,y:1.8}]]);
  r.step(1,0); r.step(1,0);
  assert.equal(r.wallLimited,true);
  assert.ok(r.position.y<1.8);
  assert.equal(r.rawPosition.y,2);
  assert.equal(r.arrived,false);
});
