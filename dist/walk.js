(function (root) {
  'use strict';
  const engine = typeof module === 'undefined' ? root.Positioning : require('./engine.js');
  const { wrap, circularMean, magnitude, StepDetector, AdaptiveStepDetector, VerticalAcceleration, Tracker } = engine;
  const RouteProgress = typeof module === 'undefined' ? root.RouteProgress : require('./route-progress.js');
  const detectors = { baseline: StepDetector, adaptive: AdaptiveStepDetector };
  const knownDetector = mode => Object.hasOwn(detectors, mode);
  const eventTypes = new Set(['motion', 'orientation', 'threshold', 'start', 'pause', 'resume', 'checkpoint', 'correction', 'finish']);

  class Walk {
    constructor(mode, threshold, timeOrigin) {
      if (!knownDetector(mode)) throw new Error(`Unknown detector: ${mode}`);
      this.mode = mode;
      this.timeOrigin = timeOrigin;
      this.detector = new detectors[mode](threshold);
      this.vertical = new VerticalAcceleration();
      this.tracker = new Tracker();
      this.started = this.running = this.finished = this.headingInvalid = false;
      this.lastMotion = this.lastDirection = -Infinity;
      this.motionSamples = 0;
      this.headingBuffer = [];
      this.absoluteHeading = this.initialHeading = null;
      this.relativeHeading = 0;
      this.flat = false;
      this.directionSource = this.accelerationSource = null;
      this.pauseReason = null;
      this.measurements = [];
    }

    stamp(t) { return new Date(this.timeOrigin + t).toISOString(); }

    fresh(t) { return t - this.lastMotion < 1500 && t - this.lastDirection < 1500; }

    ready(t, portrait) {
      return this.motionSamples >= 20 && this.detector.started !== null && t - this.detector.started >= 700 &&
        this.fresh(t) && this.flat && portrait && !this.headingInvalid && this.absoluteHeading !== null;
    }

    step(heading, t) {
      this.tracker.step(heading, this.stamp(t));
      if (this.progress) {
        this.progress.step(this.tracker.stride, heading);
        const { position, remaining } = this.progress;
        const record = this.tracker.records.at(-1);
        Object.assign(record, { mapX: position.x, mapY: position.y, remaining });
        if (this.progress.rawPosition) {
          const { rawPosition, crossTrack, wallLimited, reverseSteps } = this.progress;
          Object.assign(record, {
            rawMapX: rawPosition.x, rawMapY: rawPosition.y, crossTrackM: crossTrack,
            wallLimited, wrongDirection: reverseSteps >= 2
          });
        }
      }
    }

    motion(event) {
      const { t, accelerationIncludingGravity, acceleration, portrait } = event;
      const input = this.mode === 'adaptive' ? this.vertical.sample(accelerationIncludingGravity, acceleration, t) : null;
      const withGravity = input ? null : magnitude(accelerationIncludingGravity);
      const value = input?.value ?? withGravity ?? magnitude(acceleration);
      if (!Number.isFinite(value)) return;
      const source = input?.source ?? (withGravity === null ? 'linear magnitude' : 'gravity magnitude');
      if (this.accelerationSource !== source) {
        this.detector.reset();
        this.accelerationSource = source;
      }
      this.lastMotion = t;
      this.motionSamples++;
      const detected = this.detector.sample(value, t);
      if (!detected || !this.running || !this.ready(t, portrait)) return;
      if (this.mode === 'baseline') {
        this.step(this.relativeHeading, t);
        this.tracker.records.at(-1).sampleMs = t;
        return;
      }
      for (const step of detected) {
        const nearPeak = this.headingBuffer.filter(reading => reading.t <= step.t && step.t - reading.t < 150);
        if (!nearPeak.length) continue;
        const heading = wrap(circularMean(nearPeak.map(reading => reading.heading)) - this.initialHeading);
        this.step(heading, t);
        Object.assign(this.tracker.records.at(-1), { sampleMs: step.t, peak: step.peak });
      }
    }

    direction(event) {
      const reading = engine.orientation(event);
      if (!reading) return;
      if (this.directionSource && this.directionSource !== reading.source && this.started) {
        this.headingInvalid = true;
        this.pause('source', event.t);
        return;
      }
      if (this.directionSource !== reading.source) this.headingBuffer = [];
      this.directionSource = reading.source;
      this.flat = reading.flat;
      this.lastDirection = event.t;
      this.headingBuffer.push({ heading: reading.heading, t: event.t });
      this.headingBuffer = this.headingBuffer.filter(point => event.t - point.t < 2500);
      const recent = this.headingBuffer.filter(point => event.t - point.t < 250).slice(-30);
      this.absoluteHeading = circularMean(recent.map(point => point.heading));
      if (this.started) this.relativeHeading = wrap(this.absoluteHeading - this.initialHeading);
      if (this.running && (!this.flat || !event.portrait)) this.pause('grip', event.t);
    }

    pause(reason, t) {
      if (this.running) this.tracker.record('pause', '', this.stamp(t), this.relativeHeading).reason = reason;
      this.running = false;
      this.pauseReason = reason;
      this.detector.reset();
    }

    apply(event) {
      if (this.finished) return;
      const { t, type, landmark, target } = event;
      switch (type) {
        case 'motion': this.motion(event); break;
        case 'orientation': this.direction(event); break;
        case 'threshold':
          this.detector.threshold = event.threshold;
          this.detector.reset();
          break;
        case 'start':
          this.initialHeading = this.absoluteHeading;
          this.relativeHeading = 0;
          this.tracker.stride = event.stride;
          this.detector.threshold = event.threshold;
          this.detector.rearm(t);
          this.started = this.running = true;
          this.sessionStarted = this.stamp(t);
          if (event.navigation) {
            const { points, walls } = event.navigation;
            this.progress = walls ? RouteProgress.measured(points, walls) : new RouteProgress(points);
          }
          this.tracker.record('start', event.navigation?.from ?? 'A', this.sessionStarted, 0);
          break;
        case 'pause': this.pause(event.reason, t); break;
        case 'resume':
          this.detector.rearm(t);
          this.running = true;
          this.pauseReason = null;
          this.tracker.record('resume', '', this.stamp(t), this.relativeHeading);
          break;
        case 'checkpoint': {
          this.pause('checkpoint', t);
          const measurement = this.tracker.measure(landmark, target, this.stamp(t));
          if (Number.isSafeInteger(event.referenceSteps) && event.referenceSteps >= 0) measurement.referenceSteps = event.referenceSteps;
          this.measurements.push(measurement);
          break;
        }
        case 'correction': this.tracker.correct(landmark, target, this.stamp(t)); break;
        case 'finish':
          this.running = false;
          this.finished = true;
          this.tracker.record('finish', '', this.stamp(t), this.relativeHeading);
          break;
      }
    }
  }

  function replay(recording, { mode = recording?.detector, ignoreCorrections = false } = {}) {
    if (recording?.version !== 1 || !knownDetector(recording.detector) ||
        !Number.isFinite(recording.timeOrigin) || !Number.isFinite(recording.initialThreshold) || !Array.isArray(recording.events)) {
      throw new Error('Expected a version 1 walking recording.');
    }
    const walk = new Walk(mode, recording.initialThreshold, recording.timeOrigin);
    let previousTime = -Infinity;
    for (const event of recording.events) {
      if (!event || !eventTypes.has(event.type) || !Number.isFinite(event.t) || event.t < 0 || event.t < previousTime) {
        throw new Error('Recording events must have known types and nondecreasing timestamps.');
      }
      previousTime = event.t;
      if (event.type === 'correction' && ignoreCorrections) continue;
      walk.apply(event);
    }
    if (!walk.started) throw new Error('Recording has no walk start.');
    return walk;
  }

  const api = { Walk, replay };
  if (typeof module === 'undefined') root.Walking = api;
  else module.exports = api;
})(globalThis);
