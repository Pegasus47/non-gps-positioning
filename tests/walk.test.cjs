const { test } = require('node:test');
const assert = require('node:assert/strict');
const { AdaptiveStepDetector, VerticalAcceleration } = require('../dist/engine.js');
const { Walk, replay } = require('../dist/walk.js');

const timeOrigin = Date.UTC(2026, 10, 25);
const z = value => ({ x: 0, y: 0, z: value });
const wave = (elapsed, period, amplitude) => amplitude * Math.sin(2 * Math.PI * elapsed / period);

function collect(detector, start, duration, signal, intervals = [20]) {
  const steps = [];
  for (let t = start, i = 0; t < start + duration; t += intervals[i++ % intervals.length]) {
    const detected = detector.sample(signal(t - start), t);
    if (detected) steps.push(...detected);
  }
  return steps;
}

test('adaptive detector counts slow soft and faster steps with irregular sample intervals', () => {
  for (const [period, amplitude] of [[950, .85], [600, 2.5], [440, 3]]) {
    const detector = new AdaptiveStepDetector();
    collect(detector, 0, 1400, () => 9.81);
    const steps = collect(detector, 1400, period * 8, t => 9.81 + wave(t, period, amplitude), [16, 24, 19, 27, 14]);
    assert.equal(steps.length, 8, 'period ' + period);
    assert.ok(steps.every((step, i) => i === 0 || step.t > steps[i - 1].t));
  }
});

test('adaptive detector rejects stationary noise, one isolated movement, and rapid shaking', () => {
  const detector = new AdaptiveStepDetector();
  assert.equal(collect(detector, 0, 2200, t => 9.81 + .25 * Math.sin(t)).length, 0);
  assert.equal(collect(detector, 2200, 600, t => 9.81 + wave(t, 600, 2.5)).length, 0);
  assert.equal(collect(detector, 2800, 2200, () => 9.81).length, 0);
  assert.equal(collect(detector, 5000, 3000, t => 9.81 + wave(t, 200, 3)).length, 0);
});

test('adaptive cadence is re-confirmed after a long gap', () => {
  const detector = new AdaptiveStepDetector();
  collect(detector, 0, 1200, () => 9.81);
  assert.equal(collect(detector, 1200, 1800, t => 9.81 + wave(t, 600, 2.5)).length, 3);
  collect(detector, 4800, 1200, () => 9.81);
  assert.equal(collect(detector, 6000, 600, t => 9.81 + wave(t, 600, 2.5)).length, 0);
  assert.equal(collect(detector, 6600, 600, t => 9.81 + wave(t, 600, 2.5)).length, 2);
});

test('vertical projection separates vertical and lateral motion for a tilted phone and handles missing channels', () => {
  const projection = new VerticalAcceleration();
  const gravity = { x: 0, y: 5.886, z: 7.848 };
  const linear = { x: 7, y: 1.2, z: 1.6 };
  const total = { x: linear.x, y: linear.y + gravity.y, z: linear.z + gravity.z };
  const projected = projection.sample(total, linear, 0);
  assert.equal(projected.source, 'vertical linear');
  assert.ok(Math.abs(projected.value - 2) < 1e-10);
  assert.ok(Math.abs(projection.sample({ ...gravity, x: 7 }, { x: 7, y: 0, z: 0 }, 20).value) < 1e-10);
  assert.equal(projection.sample(gravity, null, 40).source, 'vertical incl. gravity');
  assert.deepEqual(projection.sample(null, { x: 0, y: 3, z: 4 }, 60), { value: 5, source: 'linear magnitude' });
  assert.equal(projection.sample(null, z(null), 80), null);
});

function makeWalk(mode) {
  const events = [];
  const walk = new Walk(mode, 1.1, timeOrigin);
  function add(type, t, fields = {}) {
    const event = { type, t, ...fields };
    events.push(event);
    walk.apply(event);
  }
  function feed(start, end, { alpha = 0, amplitude = 0, period = 600, orientation = true } = {}) {
    for (let t = start; t < end; t += 20) {
      const acceleration = wave(t - start, period, amplitude);
      if (orientation) add('orientation', t, { alpha, beta: 0, gamma: 0, portrait: true });
      add('motion', t, { accelerationIncludingGravity: z(9.81 + acceleration), acceleration: z(acceleration), portrait: true });
    }
  }
  const recording = { version: 1, detector: mode, timeOrigin, initialThreshold: 1.1, events };
  return { walk, add, feed, recording };
}

test('the same raw walk replays exactly, and both detectors can score the same checkpoints', () => {
  for (const mode of ['baseline', 'adaptive']) {
    const { walk, add, feed, recording } = makeWalk(mode);
    feed(0, 1200);
    add('start', 1200, { stride: .5, threshold: 1.1 });
    feed(1200, 4800, { amplitude: 2.5 });
    add('checkpoint', 4800, { landmark: 'B', target: { x: 0, y: 4 } });
    add('correction', 4840, { landmark: 'B', target: { x: 0, y: 4 } });
    feed(4900, 6100, { alpha: 90 });
    add('resume', 6100);
    feed(6100, 8500, { alpha: 90, amplitude: 2.5 });
    add('checkpoint', 8500, { landmark: 'C', target: { x: -2, y: 4 } });
    add('finish', 8540);

    assert.equal(walk.tracker.steps, 10, mode);
    assert.equal(walk.measurements[0].error, 1);
    assert.ok(walk.measurements[1].error < 1e-8);
    assert.deepEqual(replay(JSON.parse(JSON.stringify(recording))).tracker, walk.tracker);
    const comparison = replay(recording, { mode: mode === 'baseline' ? 'adaptive' : 'baseline' });
    assert.equal(comparison.tracker.steps, walk.tracker.steps);
    assert.deepEqual(comparison.measurements, walk.measurements);
    const uncorrected = replay(recording, { ignoreCorrections: true });
    assert.ok(Math.abs(uncorrected.measurements[1].error - 1) < 1e-8);
    assert.ok(!uncorrected.tracker.trace.includes(null));
  }
});

test('adaptive replay uses heading at each peak before a turn, and drops steps with stale heading', () => {
  const { walk, add, feed } = makeWalk('adaptive');
  feed(0, 1200);
  add('start', 1200, { stride: .5, threshold: 1.1 });
  feed(1200, 1800, { amplitude: 2.5 });
  assert.equal(walk.tracker.steps, 0);
  feed(1800, 2400, { alpha: 90, amplitude: 2.5 });
  assert.equal(walk.tracker.steps, 2);
  const [first, second] = walk.tracker.records.filter(row => row.type === 'step');
  assert.equal(first.heading, 0);
  assert.equal(second.heading, -90);
  feed(2400, 3000, { alpha: 90, amplitude: 2.5, orientation: false });
  assert.equal(walk.tracker.steps, 2);
});

test('replay rejects legacy CSV data and out-of-order events', () => {
  assert.throws(() => replay({ version: 0 }), /version 1/);
  const { recording } = makeWalk('baseline');
  recording.events.push({ type: 'pause', t: 10 }, { type: 'resume', t: 5 });
  assert.throws(() => replay(recording), /nondecreasing/);
});
