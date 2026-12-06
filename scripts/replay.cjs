const { readFileSync } = require('node:fs');
const { parseArgs } = require('node:util');
const { replay } = require('../dist/walk.js');
const { FloorMap } = require('../dist/floor-map.js');

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      details: { type: 'boolean' },
      'ignore-corrections': { type: 'boolean' },
      'floor-map': { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      facing: { type: 'string' }
    }
  });
  if (positionals.length !== 1) {
    throw new Error('Usage: npm run replay -- recording.json [--details] [--ignore-corrections] [--floor-map floor.json --from room --to room --facing node]');
  }

  const recording = JSON.parse(readFileSync(positionals[0], 'utf8'));
  const mapOptions = [values['floor-map'], values.from, values.to, values.facing];
  if (mapOptions.some(value => value !== undefined) && !mapOptions.every(Boolean)) {
    throw new Error('Supply --floor-map, --from, --to and --facing together.');
  }
  const floor = values['floor-map'] ? new FloorMap(JSON.parse(readFileSync(values['floor-map'], 'utf8'))) : null;
  const route = floor ? floor.route(values.from, values.to) : null;
  const models = {};
  for (const mode of ['baseline', 'adaptive']) {
    const walk = replay(recording, { mode, ignoreCorrections: values['ignore-corrections'] });
    const { tracker, measurements } = walk;
    models[mode] = {
      steps: tracker.steps,
      walkedM: tracker.walked,
      endpoint: tracker.position,
      checkpoints: measurements.map(row => ({
        landmark: row.landmark, time: row.time, steps: row.steps, x: row.x, y: row.y,
        targetX: row.targetX, targetY: row.targetY, errorM: row.error,
        referenceSteps: row.referenceSteps ?? null,
        stepError: row.referenceSteps === undefined ? null : row.steps - row.referenceSteps
      }))
    };
    if (values.details) Object.assign(models[mode], { trace: tracker.trace, records: tracker.records });
    if (floor) {
      const { endpoint, wallLimitedSteps, points } = floor.projectTrace(tracker.trace, values.from, values.facing);
      models[mode].map = { endpoint, wallLimitedSteps };
      if (values.details) models[mode].map.trace = points;
    }
  }
  const { id, startedAt, detector, events } = recording;
  const comparison = {
    id, startedAt, recordedDetector: detector, eventCount: events.length,
    finished: events.at(-1).type === 'finish', ignoredCorrections: Boolean(values['ignore-corrections']), models
  };
  if (floor) comparison.floorMap = { id: floor.id, from: values.from, to: values.to, facing: values.facing, route };
  process.stdout.write(JSON.stringify(comparison, null, 2) + '\n');
} catch (error) {
  process.stderr.write('Replay failed: ' + error.message + '\n');
  process.exitCode = 1;
}
