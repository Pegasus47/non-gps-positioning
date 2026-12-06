(function (root) {
  'use strict';
  const finite = Number.isFinite;
  const wrap = degrees => ((degrees + 180) % 360 + 360) % 360 - 180;
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  function circularMean(values) {
    if (!values.length) return null;
    return Math.atan2(values.reduce((s, v) => s + Math.sin(v * Math.PI / 180), 0), values.reduce((s, v) => s + Math.cos(v * Math.PI / 180), 0)) * 180 / Math.PI;
  }
  function magnitude(vector) {
    return vector && [vector.x, vector.y, vector.z].every(finite) ? Math.hypot(vector.x, vector.y, vector.z) : null;
  }
  const smoothFactor = (dt, timeConstant) => 1 - Math.exp(-dt / timeConstant);

  class VerticalAcceleration {
    constructor() { this.reset(); }

    reset() { this.gravity = null; this.lastTime = null; }

    sample(total, linear, time) {
      const totalMagnitude = magnitude(total);
      const linearMagnitude = magnitude(linear);
      if (totalMagnitude === null) {
        this.reset();
        return linearMagnitude === null ? null : { value: linearMagnitude, source: 'linear magnitude' };
      }

      // When both vectors are available, their difference is the browser's gravity estimate.
      const gravity = linearMagnitude === null ? total : {
        x: total.x - linear.x, y: total.y - linear.y, z: total.z - linear.z
      };
      const strength = magnitude(gravity);
      if (strength < 3 && (!this.gravity || time - this.lastTime > 500)) {
        this.reset();
        return { value: totalMagnitude, source: 'gravity magnitude' };
      }
      if (!this.gravity || time - this.lastTime > 500 || time < this.lastTime) {
        this.gravity = { ...gravity };
      } else if (strength >= 3) {
        const weight = smoothFactor(time - this.lastTime, linearMagnitude === null ? 650 : 140);
        for (const axis of ['x', 'y', 'z']) this.gravity[axis] += weight * (gravity[axis] - this.gravity[axis]);
      }
      this.lastTime = time;
      const norm = magnitude(this.gravity);
      if (norm < 3) return { value: totalMagnitude, source: 'gravity magnitude' };
      const input = linearMagnitude === null ? total : linear;
      const value = (input.x * this.gravity.x + input.y * this.gravity.y + input.z * this.gravity.z) / norm;
      return { value, source: linearMagnitude === null ? 'vertical incl. gravity' : 'vertical linear' };
    }
  }
  function orientation(event) {
    // Fixed portrait grip, phone flat: alpha increases counterclockwise; heading increases clockwise.
    if (![event.beta, event.gamma].every(finite)) return null;
    const flat = Math.abs(event.beta) <= 55 && Math.abs(event.gamma) <= 45;
    if (finite(event.webkitCompassHeading) && (!finite(event.webkitCompassAccuracy) || (event.webkitCompassAccuracy >= 0 && event.webkitCompassAccuracy <= 45))) {
      return { heading: wrap(event.webkitCompassHeading), flat, source: 'compass' };
    }
    return finite(event.alpha) ? { heading: wrap(-event.alpha), flat, source: 'relative orientation' } : null;
  }
  class StepDetector {
    constructor(threshold = 1.1) { this.threshold = threshold; this.reset(); }
    reset() { this.baseline = null; this.filtered = 0; this.lastTime = null; this.started = null; this.lastStep = -Infinity; this.peakStart = null; this.peak = 0; this.armed = true; }
    rearm(time) { this.peakStart = null; this.peak = 0; this.armed = true; this.lastStep = time - 320; }
    sample(value, time) {
      if (!finite(value) || !finite(time)) return false;
      if (this.lastTime === null || time - this.lastTime > 500 || time <= this.lastTime) {
        this.reset(); this.baseline = value; this.lastTime = time; this.started = time; return false;
      }
      const dt = (time - this.lastTime) / 1000;
      this.lastTime = time;
      this.baseline += (1 - Math.exp(-dt / .65)) * (value - this.baseline);
      this.filtered += (1 - Math.exp(-dt / .045)) * (value - this.baseline - this.filtered);
      if (time - this.started < 700) return false;
      if (this.armed && this.filtered > this.threshold && time - this.lastStep >= 320) {
        this.peakStart = time; this.peak = this.filtered; this.armed = false;
      }
      if (this.peakStart !== null) {
        this.peak = Math.max(this.peak, this.filtered);
        if (this.filtered < this.threshold * .25 || time - this.peakStart > 600) {
          const duration = time - this.peakStart;
          const accepted = duration >= 60 && duration <= 600 && this.peak < 12;
          this.peakStart = null;
          if (accepted) { this.lastStep = time; return true; }
        }
      }
      if (this.peakStart === null && this.filtered < this.threshold * .25) this.armed = true;
      return false;
    }
  }

  class AdaptiveStepDetector {
    constructor(threshold = 1.1) { this.threshold = threshold; this.reset(); }

    reset() {
      this.started = this.lastTime = null;
      this.baseline = this.filtered = this.noise = 0;
      this.rearm();
    }

    rearm() {
      this.peak = this.previous = null;
      this.walking = false;
      this.armed = true;
    }

    sample(value, time) {
      if (!finite(value) || !finite(time)) return null;
      if (this.lastTime === null || time - this.lastTime > 500 || time <= this.lastTime) {
        this.reset(); this.started = this.lastTime = time; this.baseline = value;
        return null;
      }
      const dt = time - this.lastTime;
      this.lastTime = time;
      this.baseline += smoothFactor(dt, 700) * (value - this.baseline);
      this.filtered += smoothFactor(dt, 45) * (value - this.baseline - this.filtered);

      const floor = this.threshold * .48;
      const recentCandidate = this.previous && time - this.previous.t <= 1350;
      if (!recentCandidate && !this.peak && Math.abs(this.filtered) < floor) {
        this.noise += smoothFactor(dt, 850) * (Math.abs(this.filtered) - this.noise);
      }
      if (time - this.started < 700) return null;
      const gate = Math.max(floor, 3 * this.noise);
      if (this.filtered <= 0) this.armed = true;
      if (this.armed && this.filtered > gate && !this.peak) {
        this.peak = { t: time, value: this.filtered, start: time, gate };
        this.armed = false;
      }
      if (!this.peak) return null;
      if (this.filtered > this.peak.value) {
        this.peak.t = time;
        this.peak.value = this.filtered;
      }
      const duration = time - this.peak.start;
      if (duration > 600 || this.peak.value > 12) {
        this.rearm();
        this.armed = false;
        return null;
      }
      if (this.filtered > -Math.max(.16, this.peak.gate * .33)) return null;
      const { t, value: peak } = this.peak;
      this.peak = null;
      if (duration < 90) return null;

      const candidate = { t, peak };
      const interval = this.previous ? t - this.previous.t : Infinity;
      const previous = this.previous;
      this.previous = candidate;
      if (interval < 285 || interval > 1350) {
        this.walking = false;
        return null;
      }
      // Confirm the first pair together, then accept each candidate in the walking cadence range.
      const steps = this.walking ? [candidate] : [previous, candidate];
      this.walking = true;
      return steps;
    }
  }
  class Tracker {
    constructor(stride = .7) { this.stride = stride; this.reset(); }
    reset() { this.position = { x: 0, y: 0 }; this.steps = 0; this.walked = 0; this.trace = [{ x: 0, y: 0 }]; this.records = []; }
    step(heading, time) {
      if (!finite(heading) || !finite(this.stride) || this.stride <= 0) return false;
      const angle = heading * Math.PI / 180;
      this.position = { x: this.position.x + this.stride * Math.sin(angle), y: this.position.y + this.stride * Math.cos(angle) };
      this.steps++; this.walked += this.stride; this.trace.push({ ...this.position });
      this.record('step', '', time, heading); return true;
    }
    record(type, landmark, time, heading = null, target = null) {
      const row = { time, type, landmark, steps: this.steps, x: this.position.x, y: this.position.y, walked: this.walked, heading, error: target ? distance(this.position, target) : null, targetX: target?.x ?? null, targetY: target?.y ?? null };
      this.records.push(row); return row;
    }
    measure(name, target, time) { return this.record('checkpoint', name, time, null, target); }
    correct(name, target, time) {
      this.record('before_correction', name, time, null, target);
      this.position = { x: target.x, y: target.y };
      this.trace.push(null, { ...this.position }); // A correction is not a walked segment.
      this.record('correction', name, time);
    }
  }
  const api = { wrap, circularMean, magnitude, orientation, distance, VerticalAcceleration, StepDetector, AdaptiveStepDetector, Tracker };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Positioning = api;
})(globalThis);
