# 2D non-GPS positioning system

The default phone page shows the D-block plan at level +601.8. Select two rooms to preview the shortest walkable route between their marked entrances. Dijkstra’s algorithm uses link lengths in metres on a corridor graph derived from the DXF. The map is schematic and the room IDs are provisional.

At the starting doorway, face the first blue segment, hold the phone flat in portrait, enable sensors and tap **Start navigation**. The dashed blue line shows the planned route. The green trace follows the measured heading and configured step length, stopping at wall intersections. Enable the purple raw trace to compare the estimate before wall constraints. The map starts at 3× zoom with the intended direction up. Two consecutive accepted steps more than 115° away from the expected heading trigger a wrong-direction warning. Holding the phone facing forward while physically backpedalling can still yield a forward estimate.

The **Walking test lab** link opens the original A–B–C experiment. Both pages support local recordings. To regenerate the bundled floor data after edits to the DXF, run `python3 scripts/export-dblock.py` with ezdxf installed. The exporter uses the plan’s named layers, room labels, wall gaps and axis-aligned corridor centrelines.

## Run on a phone

No native app, Node.js installation, or USB connection is needed on the phone. You need a phone with motion/orientation sensors, a supported browser, and an **HTTPS-hosted copy of the app**.

### 1. Open an HTTPS deployment

The earlier A–B–C demo is [available here](https://waypoint-campus-demo.shadyfir.chatgpt.site). It may require the owner's account because that deployment is private. Making this GitHub repository public does not change the demo's access settings.

To host your own copy with GitHub Pages (repository owner or fork owner):

1. Open the repository's **Settings → Pages**.
2. Under **Build and deployment**, choose **Deploy from a branch**.
3. Select **main** and **/(root)**, then save. GitHub's branch publishing does not offer `dist` as a source-folder choice.
4. Wait for the Pages deployment to finish. Take the site URL shown by GitHub and append `dist/index.html` (with a separating slash). The application files are in `dist`, not at the repository root.
5. Use the HTTPS URL on your phone. For this repository, the default address after Pages is enabled would be `https://pegasus47.github.io/non-gps-positioning/dist/index.html`. This is a setup instruction, not a claim that Pages is already enabled.

Alternatively, serve the contents of `dist/` from any static HTTPS host. There is no build step or backend to configure. See [GitHub's Pages setup documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).

Do not open the GitHub source viewer, a downloaded HTML file, or an ordinary `http://192.168...` LAN address for a physical sensor test. The local Python server described below is intended for desktop checks; `localhost` on your phone refers to the phone itself.

### 2. Enable sensors

- **iPhone:** open the deployed URL directly in Safari, tap **Enable phone sensors**, and allow the Motion & Orientation request if shown.
- **Android:** open the deployed URL directly in Chrome, tap **Enable phone sensors**, and allow access if prompted. Some browsers provide events without a separate prompt.
- Avoid embedded browsers inside messaging or social apps. Browser/device support varies; wait for both **Motion** and **Direction** to show **live**.
- Hold the phone flat in portrait with its top edge facing your walking direction. Stand still briefly until the ready message appears.

Sensor permission must be initiated through the button, and supported APIs require a secure context. See [MDN's motion permission documentation](https://developer.mozilla.org/en-US/docs/Web/API/DeviceMotionEvent/requestPermission_static).

### 3. Calibrate and walk

For navigation, follow the selected room route. For a calibration trial, open the walking test lab and follow the A–B–C procedure below. Keep the screen awake and this browser page visible. When you start walking, the app saves sensor data to this browser. Finish the walk and download its replay JSON before leaving the site.

### Phone troubleshooting

| Symptom | What to check |
|---|---|
| HTTPS is required | Open a trusted HTTPS deployment, not an HTTP LAN server or local file. |
| Motion access was not granted | Review browser/site motion permissions and retry the Enable button. If necessary, reload after saving any results. |
| Sensors unavailable or no usable data | Use the direct Safari/Chrome browser, check device support and permissions, and keep the page visible. The app cannot manufacture missing sensor readings. |
| Start remains disabled | Wait for both sensors to be live, hold flat in portrait, and check the distance and step-length inputs. |
| Tracking pauses | Restore the supported grip and visible page, wait for live readings, then tap Resume. Steps taken while paused are not recovered. |
| Direction reference changed | Export the current test and start a new test at A. |
| Too many or too few steps | Keep a steady grip; calibrate step length and adjust the detection threshold between tests. Shaking can produce false steps. |
| Local saving failed | Download replay JSON while the tab is open. The current recording remains available for download from that tab. |

This is an experimental tracker. Successful software tests do not establish real-phone positioning accuracy.

## Run the physical test

1. Measure out three visible floor markers: A at the start, B 8 metres straight ahead, C 6 metres to the left of B. These are defaults; enter your own measured distances (e.g. 5–10 metres). The plot uses A=(0,0), B=(0,AB), C=(-BC,AB).
2. Open your HTTPS deployment directly in Safari on an iPhone or Chrome on an Android phone, following the phone setup above. In-app browsers may not expose sensors. Browser/device support varies.
3. For a better initial step length, walk a measured 10 metres and manually count steps. In Calibration & sensor settings, set step length to 10 divided by the count. The default 0.70 m is only an initial estimate.
4. Stand at A facing B. Hold the phone flat, in portrait orientation, with its top edge facing your walking direction. Tap Enable phone sensors and allow the permission prompt. Wait for both sensor indicators to be live and for Ready to set A.
5. While still facing B, tap Set A & start tracking. Walk naturally to B, keeping the same grip. The estimate moves only when steps are detected; rotating the phone changes heading but should not translate the marker.
6. Stop at the real B marker and give the detector a moment to finish processing the last step. If someone counted your steps, enter the cumulative count from A. Tap **I'm at B** to pause and record the Euclidean error before any correction.
7. For an uncorrected drift test, tap Resume, turn left with the phone, walk to C and tap I'm at C. For a separate correction trial, tap Use this point as my position at B before resuming. The original error remains in the log; the corrected trace begins a new segment.
8. Tap **Finish walk**, then **Download replay JSON**. CSV is also available for the detector shown on screen. Log the phone model and carry position alongside the file. Repeat at your normal pace, at a deliberately slow pace, and with stops and turns. Include a stationary trial with brief phone motion to check for false steps.

If the step count is low or high, adjust the step threshold between tests. Lower values are more sensitive and may also count shaking. Settings are locked during a test to keep recorded measurements consistent.

## Sensor handling

- **Adaptive walking detector** is the default for new walks. It projects acceleration onto the estimated gravity axis to reduce lateral phone motion. When available, it uses the phone's linear acceleration and derives the gravity axis from the difference between the two acceleration vectors. It can also use gravity-inclusive samples alone and falls back to linear magnitude when that is the only valid channel.
- The adaptive detector smooths timestamped samples, raises its threshold above the estimated quiet noise, and tests for a peak followed by a trough. It waits for two steps in a plausible cadence range before counting both, so isolated one-step movements may be omitted and the first marker update can arrive on the second step. It uses recent orientation at each accepted peak, including the buffered first peak. Steps without a heading sample within 150 ms before the peak are omitted from the adaptive trace.
- **Midsem baseline** is available under **Calibration & sensor settings**. It retains the original gravity-inclusive magnitude detector with its configured threshold, duration gate, 320 ms minimum step interval and latest smoothed heading. Both modes use the same calibrated step length. The baseline treats the sensitivity value as its threshold in m/s². The adaptive mode uses it to set a lower bound for its threshold.
- Heading uses browser orientation alpha or a valid WebKit compass reading. A circular mean over the latest 250 ms defines start heading and the displayed heading. The initial A→B direction defines zero and negative headings are left turns.
- Position update: `x += stepLength * sin(heading)` and `y += stepLength * cos(heading)`. All distances are in metres.
- The phone's orientation is assumed to match the walking direction. There is no independent estimate of body heading. Keep a fixed grip and do not put the phone in a pocket for this experiment.
- Tracking pauses when the page is hidden, motion/direction data is stale, or the phone leaves the supported flat portrait grip. Resume is explicit. Data from a hidden or paused interval is not reconstructed.
- A change of heading source during a test requires a new test at A.
- Screen Wake Lock is requested when supported, but the page should remain visible and the screen awake.
- Permission denial, missing APIs, and missing numeric sensor data are shown explicitly. The app never substitutes simulated movement.

The trace is unconstrained so drift is observable. Turning the phone, hand motion, magnetic interference, browser sensor fusion, missed steps and stride variation can all affect the result. The method is experimental pedestrian dead reckoning, not validated indoor localization.

## Recordings and replay

**Replay JSON** contains the browser's motion and orientation events, including supported acceleration, rotation-rate and compass fields. Unavailable numeric fields are null. It also contains sensor warm-up, calibration, checkpoints, manual step labels, pauses, corrections and finish. Event `t` is the elapsed monotonic time in milliseconds from capture initialization and determines replay order. `sensorTimestamp` is the original browser event timestamp when supplied.

Recordings are saved in batches in this browser's IndexedDB. **Saved walks** lists recordings available on the current site and browser profile, including the committed portion of an interrupted walk. **Finish walk** stops capture and saves the final batch. Downloads provide a portable copy and are available even when local saving fails. Closing the tab during capture can lose the last unsaved samples.

**CSV** contains the current detector's estimated steps, trajectory and checkpoint errors. It also records the detector, adaptive peak magnitude when available, counted steps when entered and pause reasons. Corrections leave the previously recorded checkpoint error intact and add no walked distance.

Run both detectors on the same JSON file:

```sh
npm run replay -- walking-recording.json
npm run replay -- walking-recording.json --details --ignore-corrections
```

The comparison reports step counts, walked distance, endpoint, checkpoint error and the difference from manually counted steps when provided. `--details` includes the full traces and event records. `--ignore-corrections` evaluates a counterfactual without recorded position corrections while preserving the original checkpoint times and pauses. Use `node scripts/replay.cjs` directly for JSON output without npm's command banner.

### Replay on a floor map

The replay tool can also load a surveyed floor as version 1 JSON. It computes a shortest walking route between room entrances and replays both estimators in the floor's metre coordinates. Each step is clipped at the first wall it hits. The output includes the number of wall-limited steps and, with `--details`, both the raw and map-aligned traces.

```sh
npm run replay -- walk.json --floor-map floor.json --from room-a --to room-b --facing junction-a --details
```

The floor JSON has a string `id`, `version` set to `1`, and four arrays.

- `walls` holds pairs of `{x, y}` endpoints. Trace the wall faces and leave gaps at passable openings.
- `nodes` holds `{id, x, y}` points at entrances and corridor junctions.
- `links` holds pairs of node IDs joined by a straight walkable segment. Link weights come from their lengths in metres.
- `rooms` holds `{id, name, entrance}` entries. `entrance` is the node ID for the door.

The recorded start must be at the selected room's entrance while facing the specified node. Its direction defines how the existing relative heading aligns to the floor. A room-to-room replay is available with a floor file. The navigation page uses the bundled D-block floor map.

## Run locally

With Python 3, from the extracted project folder:

    python3 -m http.server 8080 --bind 127.0.0.1 --directory dist

Open http://localhost:8080 for desktop UI and automated tests. **For physical phone sensor testing use the published HTTPS URL.** A phone visiting an ordinary HTTP LAN address generally cannot access these sensor APIs. If hosting this yourself, use trusted HTTPS. Opening files directly is not a supported phone test method.

## Reproduce automated checks

With Node.js:

    npm test

The browser suite requires Node.js 20 or later, Playwright and Chromium. From the repository folder:

    npm install
    npx playwright install chromium

Keep the local server running in another terminal, then run:

    npm run test:browser

By default, the suite uses Playwright's installed Chromium. Set `CHROMIUM_PATH` to use an existing browser executable, and `TEST_URL` to override the local URL. Screenshots are saved to `test-results/` (override with `TEST_OUTPUT_DIR`). Browser tests inject synthetic motion/orientation events and use a controlled clock; these results and screenshots are not real phone evidence.

Test coverage:
- Stationary, isolated-motion and rapid-shake rejection, slow and fast walking, irregular sample intervals, and acceleration projection on a tilted phone.
- Coordinate integration for forward walking, left turns, and unconstrained off-reference movement.
- Error measurements before explicit correction; broken trace segments at corrections.
- Heading wrap, circular averaging, flat-grip validation and sensor source parsing.
- Browser permissions, missing APIs, no-data timeout, live sensor indicators and start readiness.
- End-to-end event pipeline, checkpoint actions, CSV, deterministic replay, locally saved recordings after reload, stale/tilt/background pauses, reset and input validation.
- Desktop and 390/360-pixel layouts with no horizontal overflow or JavaScript errors.

## Files

- `dist/index.html` opens the D-block navigator. `dist/lab.html` opens the A–B–C walking test.
- `dist/style.css`: responsive layout.
- `dist/engine.js` contains the acceleration processing, step detectors, orientation helpers and position tracker.
- `dist/walk.js` processes sensor and action events for both the browser and replay.
- `dist/floor-map.js` handles room routing, orientation alignment and wall intersections.
- `dist/recordings.js` stores raw recordings in IndexedDB.
- `dist/app.js` handles permissions, browser events, rendering and downloads.
- `scripts/replay.cjs` compares both detectors on a saved recording.
- `tests/engine.test.cjs` and `tests/walk.test.cjs` cover numerical behavior, detector behavior and replay.
- `tests/browser.cjs`: browser regression tests with synthetic sensor streams.

## Validation limits

Automated tests verify software behavior for controlled signals. No physical iPhone/Android walk was performed in this environment. Real-world step count, heading stability, browser permissions and position error must be measured on the actual phone in the intended test area.
