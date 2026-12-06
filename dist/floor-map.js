(function (root) {
  'use strict';

  const epsilon = 1e-9;
  const wallClearance = .02;
  const isPoint = point => Number.isFinite(point?.x) && Number.isFinite(point.y);
  const isId = id => typeof id === 'string' && id.trim().length > 0;
  const subtract = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const cross = (a, b) => a.x * b.y - a.y * b.x;
  const dot = (a, b) => a.x * b.x + a.y * b.y;
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const withinSegment = t => t >= -epsilon && t <= 1 + epsilon;

  // Return where the movement segment first meets a wall, as a fraction of its length.
  function intersection(from, movement, start, end) {
    const wall = subtract(end, start);
    const offset = subtract(start, from);
    const determinant = cross(movement, wall);
    if (Math.abs(determinant) > epsilon) {
      const alongMovement = cross(offset, wall) / determinant;
      const alongWall = cross(offset, movement) / determinant;
      return withinSegment(alongMovement) && withinSegment(alongWall) ? Math.max(0, alongMovement) : Infinity;
    }
    if (Math.abs(cross(offset, movement)) > epsilon) return Infinity;
    const lengthSquared = dot(movement, movement);
    const first = dot(offset, movement) / lengthSquared;
    const last = dot(subtract(end, from), movement) / lengthSquared;
    if (Math.max(first, last) < -epsilon || Math.min(first, last) > 1 + epsilon) return Infinity;
    return Math.max(0, Math.min(first, last));
  }

  class FloorMap {
    constructor(data) {
      if (data?.version !== 1 || !isId(data.id) ||
          !['walls', 'nodes', 'links', 'rooms'].every(key => Array.isArray(data[key]))) {
        throw new Error('Expected a version 1 floor map with walls, nodes, links and rooms.');
      }
      this.id = data.id;
      this.walls = data.walls.map(wall => {
        if (!Array.isArray(wall) || wall.length !== 2 || !wall.every(isPoint) || distance(...wall) <= epsilon) {
          throw new Error('Each wall needs two distinct points in metres.');
        }
        return wall;
      });
      this.nodes = new Map();
      for (const node of data.nodes) {
        if (!isPoint(node) || !isId(node.id) || this.nodes.has(node.id)) throw new Error('Each route node needs a unique ID and a point in metres.');
        this.nodes.set(node.id, node);
      }
      this.rooms = new Map();
      for (const room of data.rooms) {
        if (!isId(room?.id) || !isId(room.name) || this.rooms.has(room.id) || !this.nodes.has(room.entrance)) {
          throw new Error('Each room needs a unique ID, a name and a route node at its entrance.');
        }
        this.rooms.set(room.id, room);
      }
      this.neighbors = new Map([...this.nodes.keys()].map(id => [id, []]));
      for (const link of data.links) {
        if (!Array.isArray(link) || link.length !== 2 || !link.every(id => this.nodes.has(id))) {
          throw new Error('Each route link needs two existing node IDs.');
        }
        const [from, to] = link;
        const a = this.nodes.get(from), b = this.nodes.get(to);
        const length = distance(a, b);
        if (length <= epsilon || this.constrainStep(a, b).blocked) {
          throw new Error(`Route link ${from} → ${to} has zero length or crosses a wall.`);
        }
        this.neighbors.get(from).push({ id: to, length });
        this.neighbors.get(to).push({ id: from, length });
      }
    }

    constrainStep(from, proposed) {
      const movement = subtract(proposed, from);
      const length = Math.hypot(movement.x, movement.y);
      if (length <= epsilon) return { position: proposed, blocked: false };
      let hit = Infinity;
      for (const [start, end] of this.walls) hit = Math.min(hit, intersection(from, movement, start, end));
      if (hit === Infinity) return { position: proposed, blocked: false };
      const fraction = Math.max(0, hit - wallClearance / length);
      return { position: { x: from.x + movement.x * fraction, y: from.y + movement.y * fraction }, blocked: true };
    }

    roomEntrance(id) {
      const room = this.rooms.get(id);
      if (!room) throw new Error(`Unknown room: ${id}`);
      return this.nodes.get(room.entrance);
    }

    route(fromRoom, toRoom) {
      const from = this.roomEntrance(fromRoom).id;
      const to = this.roomEntrance(toRoom).id;
      const remaining = new Set(this.nodes.keys());
      const lengths = new Map([[from, 0]]);
      const previous = new Map();
      while (remaining.size) {
        let closest, shortest = Infinity;
        for (const node of remaining) {
          const length = lengths.get(node);
          if (length < shortest) { closest = node; shortest = length; }
        }
        if (closest === undefined) return null;
        if (closest === to) {
          const path = [to];
          while (path.at(-1) !== from) path.push(previous.get(path.at(-1)));
          return { lengthM: shortest, points: path.reverse().map(id => this.nodes.get(id)) };
        }
        remaining.delete(closest);
        for (const neighbor of this.neighbors.get(closest)) {
          const candidate = shortest + neighbor.length;
          if (remaining.has(neighbor.id) && candidate < (lengths.get(neighbor.id) ?? Infinity)) {
            lengths.set(neighbor.id, candidate);
            previous.set(neighbor.id, closest);
          }
        }
      }
      return null;
    }

    projectTrace(trace, fromRoom, facingNode) {
      const origin = this.roomEntrance(fromRoom);
      const facing = this.nodes.get(facingNode);
      if (!facing || distance(origin, facing) <= epsilon) {
        throw new Error('Choose a facing node away from the starting room entrance.');
      }
      const length = distance(origin, facing);
      const sin = (facing.x - origin.x) / length;
      const cos = (facing.y - origin.y) / length;
      const rotate = ({ x, y }) => ({ x: x * cos + y * sin, y: y * cos - x * sin });
      let previous = null, endpoint = null, wallLimitedSteps = 0;
      const points = trace.map(point => {
        if (!point) {
          previous = null;
          return null;
        }
        const delta = rotate(previous ? subtract(point, previous) : point);
        if (previous) {
          const proposed = { x: endpoint.x + delta.x, y: endpoint.y + delta.y };
          const step = this.constrainStep(endpoint, proposed);
          endpoint = step.position;
          if (step.blocked) wallLimitedSteps++;
        } else {
          endpoint = { x: origin.x + delta.x, y: origin.y + delta.y };
        }
        previous = point;
        return endpoint;
      });
      return { endpoint, wallLimitedSteps, points };
    }
  }

  if (typeof module === 'undefined') root.FloorMap = FloorMap;
  else module.exports = { FloorMap };
})(globalThis);
