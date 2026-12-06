(function (root) {
  'use strict';
  const bearing = (a, b) => Math.atan2(b.x - a.x, b.y - a.y) * 180 / Math.PI;
  const wrap = angle => ((angle + 180) % 360 + 360) % 360 - 180;

  class RouteProgress {
    constructor(points) {
      this.legs = [];
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        if (!length) continue;
        const heading = bearing(a, b);
        const last = this.legs.at(-1);
        if (last && Math.abs(wrap(last.heading - heading)) < .01) {
          last.end = b;
          last.length += length;
        } else {
          this.legs.push({ start: a, end: b, length, heading });
        }
      }
      this.position = points[0];
      this.index = 0;
      this.offset = 0;
      this.remaining = this.legs.reduce((sum, leg) => sum + leg.length, 0);
      this.waitingForTurn = false;
    }

    get leg() { return this.legs[this.index]; }
    get arrived() { return !this.leg; }
    get turn() {
      if (!this.index || this.arrived) return '';
      return wrap(this.leg.heading - this.legs[this.index - 1].heading) > 0 ? 'right' : 'left';
    }

    step(length, relativeHeading) {
      if (this.arrived) return;
      const leg = this.leg;
      if (this.waitingForTurn) {
        const desired = wrap(leg.heading - this.legs[0].heading);
        if (Math.abs(wrap(relativeHeading - desired)) > 45) return;
        this.waitingForTurn = false;
      }
      const advance = Math.min(length, leg.length - this.offset);
      this.offset += advance;
      this.remaining -= advance;
      const fraction = this.offset / leg.length;
      this.position = {
        x: leg.start.x + (leg.end.x - leg.start.x) * fraction,
        y: leg.start.y + (leg.end.y - leg.start.y) * fraction
      };
      if (this.offset >= leg.length - 1e-8) {
        this.position = leg.end;
        this.offset = 0;
        this.index++;
        this.waitingForTurn = !this.arrived;
        if (this.arrived) this.remaining = 0;
      }
    }
  }
  // New recordings carry the wall geometry used on the phone. Recordings without
  // it keep the original route-following model for deterministic replay.
  class MeasuredProgress extends RouteProgress {
    constructor(points, walls) {
      super(points);
      const Floor = typeof module === 'undefined' ? root.FloorMap : require('./floor-map.js').FloorMap;
      this.floor = new Floor({ version:1, id:'recorded-floor', walls, rooms:[], nodes:[], links:[] });
      this.distanceAlong = 0;
      this.crossTrack = 0;
      this.reverseSteps = 0;
      this.rawPosition = this.position;
      this.rawTrace = [this.position];
      this.trace = [this.position];
      this.total = this.remaining;
      this.atDestination = false;
    }

    get arrived() { return this.atDestination; }

    step(length, relativeHeading) {
      if (!this.legs.length || this.arrived) return;
      const heading = this.legs[0].heading + relativeHeading;
      const radians = heading * Math.PI / 180;
      const dx = length * Math.sin(radians), dy = length * Math.cos(radians);
      const proposed = { x:this.position.x + dx, y:this.position.y + dy };
      const step = this.floor.constrainStep(this.position, proposed);
      this.wallLimited = step.blocked;
      this.position = step.position;
      this.rawPosition = { x:this.rawPosition.x + dx, y:this.rawPosition.y + dy };
      this.rawTrace.push(this.rawPosition);
      this.trace.push(this.position);

      // Projection supplies guidance only. Never replace the measured position
      // with the closest point on the planned route.
      let nearest, best = Infinity, prefix = 0;
      for (const [index, leg] of this.legs.entries()) {
        const ux = (leg.end.x - leg.start.x) / leg.length;
        const uy = (leg.end.y - leg.start.y) / leg.length;
        const x = this.position.x - leg.start.x, y = this.position.y - leg.start.y;
        const offset = Math.max(0, Math.min(leg.length, x * ux + y * uy));
        const distance = Math.hypot(x - offset * ux, y - offset * uy);
        if (distance < best) {
          nearest = { index, offset, along:prefix + offset };
          best = distance;
        }
        prefix += leg.length;
      }
      this.distanceAlong = nearest.along;
      this.crossTrack = best;
      this.remaining = this.total - nearest.along + best;
      this.index = nearest.index;
      this.offset = nearest.offset;
      if (this.index < this.legs.length - 1 && this.leg.length - this.offset < .4) {
        this.index++;
        this.offset = 0;
      }
      const opposite = Math.abs(wrap(heading - this.leg.heading)) > 115;
      this.reverseSteps = opposite ? this.reverseSteps + 1 : 0;
      const last = this.legs.at(-1);
      const gap = Math.hypot(this.position.x - last.end.x, this.position.y - last.end.y);
      this.atDestination = nearest.index === this.legs.length - 1 && gap <= .65 &&
        !this.floor.constrainStep(this.position, last.end).blocked;
      if (this.arrived) this.remaining = 0;
    }
  }

  RouteProgress.measured = (points, walls) => new MeasuredProgress(points, walls);
  if (typeof module === 'undefined') root.RouteProgress = RouteProgress;
  else module.exports = RouteProgress;
})(globalThis);
