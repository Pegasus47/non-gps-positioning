'use strict';
const floorNavigation = {
  floor: null,
  route: null,
  zoom: 3,

  async load() {
    try {
      const response = await fetch('dblock.json');
      if (!response.ok) throw new Error('Map unavailable');
      const data = await response.json();
      this.floor = new FloorMap(data);
      const group = $('geometry');
      for (const area of data.areas) {
        group.append(svgElement('polygon', { class: 'area-' + area.kind,
          points: area.points.map(p => p.x + ',' + -p.y).join(' ') }));
      }
      for (const [a,b] of data.walls) {
        group.append(svgElement('line', { x1:a.x, y1:-a.y, x2:b.x, y2:-b.y, stroke:'#4d6665', 'stroke-width':.13 }));
      }
      for (const label of data.labels) {
        group.append(svgElement('text', { x:label.x, y:-label.y, class:'floor-label',
          'font-size':label.name.startsWith('R') ? .75 : .64 }, label.name));
      }
      for (const id of ['from','to']) {
        for (const room of data.rooms) $(id).add(new Option(room.name,room.id));
        $(id).addEventListener('change', () => this.select());
      }
      $('to').value = 'R28';
      this.select();
    } catch {
      this.floor = this.route = null;
      $('guidance').textContent = 'Floor plan unavailable. Reload to try again.';
      controls();
    }
  },

  select() {
    this.zoom = 3;
    this.route = this.floor.route($('from').value, $('to').value);
    const points = this.route?.points ?? [];
    $('route-line').setAttribute('points', points.map(p => p.x + ',' + -p.y).join(' '));
    this.preview = points.length ? new RouteProgress(points) : null;
    const end = points.at(-1);
    if (end) $('destination').setAttribute('transform', 'translate('+end.x+' '+ -end.y+')');
    $('destination').style.display = end ? '' : 'none';
    this.draw();
    controls();
  },

  startData() {
    return { floorId:this.floor.id, from:$('from').value, to:$('to').value, points:this.route.points, walls:this.floor.walls };
  },

  draw() {
    const progress = walk.progress ?? this.preview;
    $('pointer').style.display = progress ? '' : 'none';
    if (!progress) {
      if (this.floor) $('guidance').textContent = 'No walkable route connects these rooms.';
      $('remaining').textContent = '—';
      return;
    }
    const {position, leg, remaining} = progress;
    this.drawHeading();
    const polyline = points => (points ?? []).map(p => p.x + ',' + -p.y).join(' ');
    $('measured-trace').setAttribute('points', polyline(progress.trace));
    $('raw-trace').setAttribute('points', $('show-raw').checked ? polyline(progress.rawTrace) : '');
    $('remaining').textContent = remaining.toFixed(1) + ' m';
    const from = $('from').value, to = $('to').value;
    let instruction;
    if (from === to) instruction = 'Choose a different destination.';
    else if (!walk.started) instruction = 'Stand at ' + from + '’s doorway. Point the top of your phone out of the room toward the corridor before starting.';
    else if (progress.arrived) instruction = 'Estimated arrival at ' + to + '.';
    else if (walk.finished) instruction = 'Walk ended before the destination.';
    else if (progress.reverseSteps >= 2) instruction = 'Wrong direction · Turn around to follow the blue route.';
    else if (progress.crossTrack > 2) instruction = 'Off route · Return to the blue line.';
    else if (progress.wallLimited) instruction = 'Map wall reached · Check your position and heading.';
    else instruction = 'Follow the blue line for ' + (leg.length-progress.offset).toFixed(1) + ' m to ' +
      (progress.index === progress.legs.length-1 ? to + '.' : 'the next turn.');
    $('guidance').textContent = instruction;
    const size = 72 / this.zoom;
    const center = this.zoom === 1 ? { x:33, y:30 } : position;
    const ideal = leg?.heading ?? 0;
    $('plot').setAttribute('viewBox', [center.x-size/2,-center.y-size/2,size,size].join(' '));
    $('map-frame').setAttribute('transform', 'rotate('+ -ideal+' '+center.x+' '+ -center.y+')');
    if (this.labelRotation !== ideal) {
      for (const label of $('geometry').querySelectorAll('text')) {
        label.setAttribute('transform', 'rotate('+ideal+' '+label.getAttribute('x')+' '+label.getAttribute('y')+')');
      }
      this.labelRotation = ideal;
    }
  },

  drawHeading() {
    const progress = walk.progress ?? this.preview;
    if (!progress) return;
    const { x, y } = progress.position;
    const heading = (progress.legs[0]?.heading ?? 0) + walk.relativeHeading;
    $('pointer').setAttribute('transform', 'translate('+x+' '+ -y+') rotate('+heading+')');
    $('pose').textContent = 'Map X / Y  ' + x.toFixed(1) + ' / ' + y.toFixed(1) + ' m · Heading from start  ' +
      walk.relativeHeading.toFixed(0) + '°';
  }
};
