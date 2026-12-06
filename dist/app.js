'use strict';
const $ = id => document.getElementById(id);
const nav = typeof floorNavigation === 'undefined' ? null : floorNavigation;
const NS = 'http://www.w3.org/2000/svg';
let connected = false, connecting = false;
let selectedCheckpoint = null, connectionTimer = null, wakeLock = null;
let walk, capture, captureStart, lastPaint;
const pendingRecordings = new Map();
const now = () => performance.now() - captureStart;
const points = () => ({ A: { x: 0, y: 0 }, B: { x: 0, y: Number($('ab').value) }, C: { x: -Number($('bc').value), y: Number($('ab').value) } });
const portrait = () => Math.abs(screen.orientation?.angle ?? window.orientation ?? 0) % 180 === 0;
const validSettings = () => (!nav || nav.route?.lengthM > 0) && (nav ? ['stride'] : ['ab', 'bc', 'stride']).every(id => $(id).checkValidity() && $(id).value !== '');
const canTrack = () => connected && walk.ready(now(), portrait());
const numeric = value => Number.isFinite(value) ? value : null;
const vector = value => value ? { x: numeric(value.x), y: numeric(value.y), z: numeric(value.z) } : null;
const angles = value => value ? { alpha: numeric(value.alpha), beta: numeric(value.beta), gamma: numeric(value.gamma) } : null;
const pauseMessages = {
  manual: ['Tracking paused', 'Position is held. Resume with the same phone grip and direction reference.'],
  hidden: ['Page hidden — tracking paused', 'Return to this page and resume. Movement while hidden is not counted.'],
  stale: ['Sensor readings stopped', 'Resume when both sensors are live.'],
  grip: ['Phone grip changed', 'Hold the phone flat in portrait, facing your walking direction, then resume.'],
  portrait: ['Rotate back to portrait', 'Keep your phone flat in portrait throughout the walk.'],
  source: ['Direction reference changed', 'Start a new walk to establish a fresh forward direction.'],
  checkpoint: ['Checkpoint measured', 'Resume to continue, or explicitly correct to this point.']
};
function message(title, detail) { $('status').textContent = title; $('status-detail').textContent = detail; }
function setBadge(text, live = false) { $('state-badge').textContent = text; $('state-badge').classList.toggle('live', live); }
function controls() {
  $('enable').disabled = connecting || connected || walk.started;
  $('enable').textContent = connected ? 'Sensors connected' : connecting ? 'Connecting…' : 'Enable phone sensors';
  $('start').disabled = walk.started || !canTrack() || !validSettings();
  const active = walk.started && !walk.finished;
  $('pause').disabled = !active || (!walk.running && !canTrack());
  $('pause').textContent = walk.running ? 'Pause' : 'Resume';
  if (!nav) {
    $('live-controls').hidden = !active; document.body.classList.toggle('in-test', active);
    $('live-pause').textContent = $('pause').textContent; $('live-pause').disabled = $('pause').disabled;
    $('check-b').disabled = $('check-c').disabled = !active;
    $('manual-steps').disabled = !active;
  }
  $('finish').disabled = !active;
  $('export').disabled = $('export-recording').disabled = !walk.started;
  for (const id of [...(nav ? ['from','to'] : ['ab','bc']), 'stride', 'threshold', 'detector']) $(id).disabled = walk.started;
}
function svgElement(name, attributes, text) {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}
function plot() {
  if (!validSettings()) return;
  const { tracker, relativeHeading, started } = walk;
  const refs = points(), all = [...Object.values(refs), ...tracker.trace.filter(Boolean)];
  let minX = Math.min(-2, ...all.map(p => p.x)) - 2, maxX = Math.max(2, ...all.map(p => p.x)) + 2;
  let minY = Math.min(0, ...all.map(p => p.y)) - 2, maxY = Math.max(2, ...all.map(p => p.y)) + 2;
  const scale = Math.min(530 / (maxX - minX), 410 / (maxY - minY));
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const screenPoint = p => ({ x: 320 + (p.x - cx) * scale, y: 258 - (p.y - cy) * scale });
  minX = cx - 270 / scale; maxX = cx + 270 / scale; minY = cy - 210 / scale; maxY = cy + 210 / scale;
  const grid = $('grid'); grid.replaceChildren(); const axes = $('axes'); axes.replaceChildren();
  const spacing = scale < 12 ? 5 : scale < 22 ? 2 : 1;
  for (let x = Math.ceil(minX / spacing) * spacing; x <= maxX; x += spacing) {
    const a = screenPoint({ x, y: minY }), b = screenPoint({ x, y: maxY });
    grid.append(svgElement('line', { x1: a.x, x2: b.x, y1: a.y, y2: b.y, stroke: x === 0 ? '#bac9bd' : '#e3e9df', 'stroke-width': x === 0 ? 1.3 : .8 }));
    axes.append(svgElement('text', { x: a.x, y: 488, fill: '#809081', 'font-size': 10, 'text-anchor': 'middle' }, String(x)));
  }
  for (let y = Math.ceil(minY / spacing) * spacing; y <= maxY; y += spacing) {
    const a = screenPoint({ x: minX, y }), b = screenPoint({ x: maxX, y });
    grid.append(svgElement('line', { x1: a.x, x2: b.x, y1: a.y, y2: b.y, stroke: y === 0 ? '#bac9bd' : '#e3e9df', 'stroke-width': y === 0 ? 1.3 : .8 }));
    axes.append(svgElement('text', { x: 36, y: a.y + 3, fill: '#809081', 'font-size': 10, 'text-anchor': 'end' }, String(y)));
  }
  axes.append(svgElement('text', { x: 588, y: 510, fill: '#829082', 'font-size': 10, 'text-anchor': 'end' }, 'X (m)'));
  axes.append(svgElement('text', { x: 50, y: 30, fill: '#829082', 'font-size': 10 }, 'Y · forward (m)'));
  $('references').replaceChildren();
  for (const [name, p] of Object.entries(refs)) {
    const s = screenPoint(p);
    $('references').append(svgElement('circle', { cx: s.x, cy: s.y, r: 7, fill: '#fafbf7', stroke: '#245c4f', 'stroke-width': 2 }));
    $('references').append(svgElement('text', { x: s.x + 12, y: s.y - 11, fill: '#194d42', 'font-size': 15, 'font-weight': 600 }, name));
    $('references').append(svgElement('text', { x: s.x + 12, y: s.y + 4, fill: '#718477', 'font-size': 10 }, `(${p.x}, ${p.y})`));
  }
  let pen = false;
  $('trace').setAttribute('d', tracker.trace.map(p => {
    if (!p) { pen = false; return ''; }
    const s = screenPoint(p); const command = pen ? 'L' : 'M'; pen = true; return `${command}${s.x.toFixed(2)},${s.y.toFixed(2)}`;
  }).join(' '));
  const pos = screenPoint(tracker.position);
  $('position').setAttribute('transform', `translate(${pos.x} ${pos.y})`);
  $('heading-arrow').setAttribute('transform', `rotate(${relativeHeading})`);
  $('heading-arrow').style.display = started ? '' : 'none';
}
function render() {
  const { tracker, relativeHeading, started } = walk;
  $('steps').textContent = tracker.steps;
  $('walked').textContent = tracker.walked.toFixed(1);
  if (nav) { nav.draw(); controls(); return; }
  $('coordinates').replaceChildren(document.createTextNode(`${tracker.position.x.toFixed(1)} / ${tracker.position.y.toFixed(1)} `), svgUnit());
  $('heading').textContent = started ? `${relativeHeading.toFixed(0)}°` : '—';
  controls(); plot();
}
function svgUnit() { const em = document.createElement('em'); em.textContent = 'm'; return em; }
async function acquireWakeLock() {
  try { if (navigator.wakeLock && walk.running && !wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch { /* Keep-screen-open guidance remains visible. */ }
  if (!walk.running) releaseWakeLock();
}
function releaseWakeLock() { if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; } }
function recordEvent(type, fields = {}) {
  const event = { type, t: now(), ...fields };
  capture.data.events.push(event);
  walk.apply(event);
}
function showPause() {
  releaseWakeLock(); setBadge('PAUSED'); message(...pauseMessages[walk.pauseReason]); controls();
  flushRecording();
}
function pause(reason = 'manual') {
  if (!walk.running) return;
  recordEvent('pause', { reason });
  showPause();
}
function motion(event) {
  if (walk.finished) return;
  const before = walk.tracker.steps;
  recordEvent('motion', {
    accelerationIncludingGravity: vector(event.accelerationIncludingGravity),
    acceleration: vector(event.acceleration), rotationRate: angles(event.rotationRate),
    sensorTimestamp: numeric(event.timeStamp), interval: numeric(event.interval), portrait: portrait()
  });
  if (walk.tracker.steps !== before) {
    selectedCheckpoint = null;
    if (!nav) $('anchor').disabled = true;
    if (walk.progress?.arrived) finishRecording();
    render();
  }
  if (walk.lastMotion - lastPaint > 120) {
    $('signal').textContent = `${walk.detector.filtered.toFixed(2)} m/s²`;
    $('acceleration-source').textContent = walk.accelerationSource;
    if (nav) {
      const axes = vector(event.accelerationIncludingGravity);
      $('axes-live').textContent = axes && Object.values(axes).every(Number.isFinite)
        ? Object.values(axes).map(n => n.toFixed(2)).join(' / ') + ' m/s²' : '—';
    }
    lastPaint = walk.lastMotion;
  }
}
function direction(event) {
  if (walk.finished) return;
  const { running, headingInvalid } = walk;
  recordEvent('orientation', {
    ...angles(event), absolute: event.absolute ?? null,
    webkitCompassHeading: numeric(event.webkitCompassHeading), webkitCompassAccuracy: numeric(event.webkitCompassAccuracy),
    sensorTimestamp: numeric(event.timeStamp), portrait: portrait()
  });
  if ((running && !walk.running) || (!headingInvalid && walk.headingInvalid)) showPause();
  $('heading-source').textContent = walk.directionSource ?? '—';
  if (walk.started && nav && walk.running) nav.drawHeading();
  if (walk.started && !nav) {
    $('heading').textContent = `${walk.relativeHeading.toFixed(0)}°`;
    $('heading-arrow').setAttribute('transform', `rotate(${walk.relativeHeading})`);
  }
}
function detach() { window.removeEventListener('devicemotion', motion); window.removeEventListener('deviceorientation', direction); }
function resetSensorState() {
  captureStart = performance.now();
  const detector = $('detector').value;
  const initialThreshold = Number($('threshold').value);
  const timeOrigin = Date.now();
  walk = new Walking.Walk(detector, initialThreshold, timeOrigin);
  capture = { data: { version: 1, detector, initialThreshold, timeOrigin, events: [] }, saved: 0, requested: 0, task: null };
  lastPaint = -Infinity;
  if (nav) $('axes-live').textContent = '—';
  for (const id of ['signal', 'heading-source', 'acceleration-source']) $(id).textContent = '—';
}
async function enable() {
  if (!window.isSecureContext) { message('HTTPS is required', 'Open the published HTTPS link on your phone. Motion sensors are blocked on ordinary HTTP pages.'); return; }
  if (!('DeviceMotionEvent' in window) || !('DeviceOrientationEvent' in window)) {
    message('Phone sensors unavailable', 'Use Safari on iPhone or Chrome on an Android phone. This browser does not expose the required motion and orientation APIs.'); return;
  }
  connecting = true; controls(); message('Allow motion access', 'Accept the browser prompt, then hold the phone still and flat.');
  try {
    // Both requests originate directly from this tap, preserving the iOS user gesture.
    const requests = [window.DeviceMotionEvent, window.DeviceOrientationEvent].map(api => typeof api.requestPermission === 'function' ? api.requestPermission() : Promise.resolve('granted'));
    const permission = await Promise.all(requests);
    if (permission.some(result => result !== 'granted')) throw new Error('permission');
    detach(); resetSensorState();
    window.addEventListener('devicemotion', motion); window.addEventListener('deviceorientation', direction);
    connected = true; connecting = false; controls(); setBadge('WAITING FOR SENSORS');
    message('Waiting for sensor readings', 'Hold still for a moment with the phone flat in portrait.');
    clearTimeout(connectionTimer);
    connectionTimer = setTimeout(() => {
      if (!walk.fresh(now()) || walk.motionSamples < 20) {
        connected = false; detach(); controls(); setBadge('NO SENSOR DATA');
        message('No usable sensor data', 'Open this link directly in Safari or Chrome on your phone. Check motion permissions in browser settings, then try again.');
      }
    }, 7000);
  } catch (error) {
    connecting = false; connected = false; controls(); setBadge('ACCESS NEEDED');
    message('Motion access was not granted', 'Allow Motion & Orientation in browser or site settings, then tap Enable phone sensors again.');
  }
}
function start() {
  if (!canTrack() || !validSettings()) return;
  recordEvent('start', { stride: Number($('stride').value), threshold: Number($('threshold').value), ...(nav ? { navigation:nav.startData() } : { references:points() }) });
  Object.assign(capture.data, { id: crypto.randomUUID(), startedAt: walk.sessionStarted, userAgent: navigator.userAgent });
  pendingRecordings.set(capture.data.id, capture);
  $('recording-status').textContent = 'Recording sensor data on this device…';
  flushRecording();
  setBadge('TRACKING', true);
  if (nav) message('Navigating', 'Walking estimates use step length and phone heading.');
  else message('Tracking from A', 'Walk naturally toward B. Your steps will move the position marker.');
  render(); acquireWakeLock();
  if (innerWidth <= 720) $('plot').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function checkpoint(name) {
  if (!walk.started || walk.finished) return;
  const target = points()[name];
  const input = $('manual-steps');
  if (!input.reportValidity()) return;
  const referenceSteps = input.value === '' ? null : input.valueAsNumber;
  recordEvent('checkpoint', { landmark: name, target, referenceSteps });
  input.value = '';
  showPause();
  const result = walk.measurements.at(-1);
  selectedCheckpoint = name;
  $('check-result').hidden = false; $('checkpoint-name').textContent = `Point ${name}`;
  $('checkpoint-error').textContent = `${result.error.toFixed(2)} m error`;
  $('checkpoint-detail').textContent = `Estimate (${result.x.toFixed(2)}, ${result.y.toFixed(2)}) · Reference (${target.x}, ${target.y}). Position has not been corrected.`;
  $('anchor').disabled = false;
  drawMeasurements(); controls();
}
function drawMeasurements() {
  const { measurements } = walk;
  $('measurements').replaceChildren();
  if (!measurements.length) { const p = document.createElement('p'); p.className = 'hint empty'; p.textContent = 'Checkpoint measurements will appear here.'; $('measurements').append(p); return; }
  for (const m of [...measurements].reverse()) {
    const row = document.createElement('div'); row.className = 'measurement';
    const label = document.createElement('div'); label.textContent = `Point ${m.landmark}`;
    const small = document.createElement('small');
    const count = m.referenceSteps === undefined ? `${m.steps} steps` : `${m.steps} detected / ${m.referenceSteps} counted`;
    small.textContent = `${count} · estimate (${m.x.toFixed(2)}, ${m.y.toFixed(2)})`; label.append(small);
    const value = document.createElement('strong'); value.textContent = `${m.error.toFixed(2)} m error`; row.append(label, value); $('measurements').append(row);
  }
}
function reset() {
  finishRecording();
  resetSensorState();
  selectedCheckpoint = null;
  if (!nav) {
    $('manual-steps').value = '';
    $('check-result').hidden = true; drawMeasurements();
  }
  releaseWakeLock();
  $('recording-status').textContent = 'Sensor data is saved locally once a walk starts.';
  if (connected) { message('New walk', 'Hold still at the starting point until the sensors are ready.'); setBadge('WAITING FOR SENSORS'); }
  else { message('Ready to connect', 'Open on your phone in Safari or Chrome and allow motion access.'); setBadge('NOT STARTED'); }
  render();
}
function exportCSV() {
  const { tracker, detector, directionSource, sessionStarted, mode } = walk;
  const config = { step_length_m: tracker.stride, threshold_ms2: detector.threshold, ...(nav ? { from: $('from').value, to: $('to').value } : { ab_m: Number($('ab').value), bc_m: Number($('bc').value) }), heading_source: directionSource, session_started: sessionStarted, detector: mode };
  const columns = ['time', 'type', 'landmark', 'steps', 'x', 'y', 'walked', 'heading', 'error', 'targetX', 'targetY', ...Object.keys(config), 'sample_ms', 'peak_ms2', 'reference_steps', 'pause_reason', ...(nav ? ['mapX','mapY','remaining','rawMapX','rawMapY','crossTrackM','wallLimited','wrongDirection'] : [])];
  const quote = value => '"' + String(value ?? '').replaceAll('"', '""') + '"';
  const rows = [columns.join(','), ...tracker.records.map(row => {
    const values = { ...row, ...config, sample_ms: row.sampleMs, peak_ms2: row.peak, reference_steps: row.referenceSteps, pause_reason: row.reason };
    return columns.map(key => quote(values[key])).join(',');
  })];
  download(rows.join('\r\n'), 'text/csv;charset=utf-8', 'walking-test-' + sessionStarted.replaceAll(':', '-') + '.csv');
}
function download(content, type, name) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a'); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportRecording(data) {
  download(JSON.stringify(data), 'application/json', 'walking-recording-' + data.startedAt.replaceAll(':', '-') + '.json');
}
function finishRecording() {
  if (!walk.started || walk.finished) return;
  recordEvent('finish');
  releaseWakeLock();
  setBadge('FINISHED');
  message('Walk finished', 'Download the replay JSON for field analysis, or start a new test.');
  if (!nav) $('anchor').disabled = true;
  if (nav) nav.draw();
  flushRecording();
  controls();
}
function flushRecording(session = capture) {
  if (!session.data.id) return;
  session.requested = session.data.events.length;
  if (session.task || session.saved >= session.requested) return;
  session.task = (async () => {
    const firstSave = session.saved === 0;
    const recovered = session.warned;
    try {
      while (session.saved < session.requested) {
        session.saved = await RecordingStorage.save(session.data, session.saved);
      }
      const finished = session.data.events[session.saved - 1].type === 'finish';
      session.warned = false;
      if (finished) pendingRecordings.delete(session.data.id);
      if (session === capture) {
        $('recording-status').textContent = finished ? 'Recording saved on this device.' : 'Recording and saving on this device…';
      }
      if (firstSave || finished || recovered) refreshSavedRecordings();
    } catch {
      if (session === capture) $('recording-status').textContent = 'Local saving failed. Download the replay JSON before closing the page.';
      if (!session.warned) { session.warned = true; refreshSavedRecordings(); }
    } finally {
      session.task = null;
    }
  })();
}
async function refreshSavedRecordings() {
  let sessions;
  try { sessions = await RecordingStorage.list(); } catch { sessions = []; }
  const entries = new Map(sessions.map(session => [session.id, session]));
  for (const session of pendingRecordings.values()) {
    const { id, startedAt, detector, events } = session.data;
    entries.set(id, {
      id, startedAt, detector, finished: events.at(-1).type === 'finish',
      temporary: session.saved < events.length && session.warned
    });
  }
  const select = $('saved-recordings');
  const selected = select.value;
  const options = [...entries.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map(session => {
    const status = session.temporary ? ' · in this tab' : session.finished ? '' : ' · partial';
    return new Option(session.startedAt + ' · ' + session.detector + status, session.id);
  });
  select.replaceChildren(...options);
  if (entries.has(selected)) select.value = selected;
  select.disabled = $('export-saved').disabled = options.length === 0;
}
async function exportSavedRecording() {
  const id = $('saved-recordings').value;
  if (!id) return;
  try {
    const data = pendingRecordings.get(id)?.data ?? await RecordingStorage.read(id);
    exportRecording(data);
  } catch {
    $('recording-status').textContent = 'This recording could not be opened.';
  }
}
$('enable').addEventListener('click', enable); $('start').addEventListener('click', start);
$('pause').addEventListener('click', () => {
  if (walk.running) pause();
  else if (walk.started && !walk.finished && canTrack()) {
    recordEvent('resume');
    selectedCheckpoint = null;
    if (!nav) $('anchor').disabled = true;
    setBadge('TRACKING', true);
    message('Tracking resumed', 'Keep the phone facing your walking direction.'); controls(); acquireWakeLock();
  }
});
if (!nav) {
  $('live-pause').addEventListener('click', () => $('pause').click());
  $('live-b').addEventListener('click', () => { checkpoint('B'); $('check-result').scrollIntoView({ block: 'center', behavior: 'smooth' }); });
  $('live-c').addEventListener('click', () => { checkpoint('C'); $('check-result').scrollIntoView({ block: 'center', behavior: 'smooth' }); });
  $('check-b').addEventListener('click', () => checkpoint('B')); $('check-c').addEventListener('click', () => checkpoint('C'));
  $('anchor').addEventListener('click', () => {
    if (!selectedCheckpoint || walk.running || walk.finished) return;
    recordEvent('correction', { landmark: selectedCheckpoint, target: points()[selectedCheckpoint] });
    flushRecording();
    $('checkpoint-detail').textContent = 'Position reset to ' + selectedCheckpoint + '. The measured error remains in the log. Heading is unchanged; resume to continue.';
    selectedCheckpoint = null; $('anchor').disabled = true; render();
  });
}
$('reset').addEventListener('click', () => { if (walk.started) { pause(); $('reset-dialog').showModal(); } else reset(); });
$('cancel-reset').addEventListener('click', () => $('reset-dialog').close());
$('confirm-reset').addEventListener('click', () => { $('reset-dialog').close(); reset(); });
$('export').addEventListener('click', exportCSV); if (!nav) $('fit').addEventListener('click', plot);
$('finish').addEventListener('click', finishRecording);
$('export-recording').addEventListener('click', () => { flushRecording(); exportRecording(capture.data); });
$('export-saved').addEventListener('click', exportSavedRecording);
$('detector').addEventListener('change', () => {
  resetSensorState();
  if (connected) { setBadge('WAITING FOR SENSORS'); message('Waiting for sensor readings', 'Hold the phone still and flat.'); }
  render();
});
for (const id of [...(nav ? [] : ['ab','bc']), 'stride', 'threshold']) $(id).addEventListener('input', () => {
  if (id === 'threshold') recordEvent('threshold', { threshold: Number($('threshold').value) });
  if (nav) { render(); return; }
  if (validSettings()) $('setup-note').textContent = 'Mark A on the floor, B ' + $('ab').value + ' m ahead, and C ' + $('bc').value + ' m to the left of B.';
  else $('setup-note').textContent = 'Enter distances from 1–30 m and a step length from 0.20–1.50 m.';
  render();
});
document.addEventListener('visibilitychange', () => { if (document.hidden) { pause('hidden'); flushRecording(); } });
window.addEventListener('pagehide', () => { pause('hidden'); flushRecording(); releaseWakeLock(); });
setInterval(() => {
  const motionFresh = connected && now() - walk.lastMotion < 1500;
  const headingFresh = connected && now() - walk.lastDirection < 1500;
  $('motion-status').textContent = motionFresh ? 'live' : connected ? 'waiting' : 'off';
  $('direction-status').textContent = headingFresh ? 'live' : connected ? 'waiting' : 'off';
  $('motion-led').classList.toggle('on', motionFresh); $('direction-led').classList.toggle('on', headingFresh);
  if (walk.running && !walk.fresh(now())) pause('stale');
  if (walk.running && !portrait()) pause('portrait');
  if (connected && !walk.started && canTrack()) { setBadge(nav ? 'READY' : 'READY AT A'); message(nav ? 'Ready to navigate' : 'Ready to set A', nav ? 'At the doorway, point the top of your phone out into the corridor, then start.' : 'Stand still at A facing B, then tap Set A & start tracking.'); }
  else if (connected && !walk.started && walk.fresh(now()) && (!walk.flat || !portrait())) message('Hold the phone flat in portrait', 'Point the top of the phone in your walking direction. Keep this grip throughout the walk.');
  controls();
}, 250);
setInterval(() => { for (const session of pendingRecordings.values()) flushRecording(session); }, 2000);
resetSensorState();
render();
refreshSavedRecordings();
if (nav) {
  for (const [id,change] of [['zoom-in',1],['zoom-out',-1]]) {
    $(id).addEventListener('click', () => { nav.zoom = Math.max(1, Math.min(4, nav.zoom + change)); nav.draw(); });
  }
  $('show-raw').addEventListener('change', () => nav.draw());
  nav.load();
}
