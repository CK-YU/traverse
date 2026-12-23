'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadBowditch() {
  const ctx = {};
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'bowditch.js'), 'utf8'), ctx);
  return ctx.BowditchEngine;
}

const B = loadBowditch();

test('Closed Link Traverse Bowditch adjustment closes exactly onto End Control', () => {
  // Exact geometry:
  // ST1(0, 0), Start BS RO1(0, 100) -> startBsBearing = 0°
  // ST1 -> T1(100, 0): Brg=90°, Dist=100, clock angle at ST1 = 90°
  // T1 -> T2(100, 100): Brg=0°, Dist=100, back=270°, clock angle at T1 = 90°
  // T2 -> ST2(200, 100): Brg=90°, Dist=100, back=180°, clock angle at T2 = 270°
  // ST2 -> RO2(200, 200): Brg=0°, back=270°, clock angle at ST2 = 90°
  // Inject +4" on each of the 4 angles (total angular misclosure = +16") and +6mm on leg 1
  const epsAngle = 4 / 3600;
  const res = B.solveBowditchTraverse({
    mode: 'link',
    startPoint: { e: 0, n: 0 },
    endPoint: { e: 200, n: 100 },
    startBsBearingDeg: 0,
    closingBearingDeg: 0,
    setups: [
      { station: 'ST1', bs: 'RO1', fs: 'T1', angleDeg: 90 + epsAngle, distToFs: 100.006 },
      { station: 'T1', bs: 'ST1', fs: 'T2', angleDeg: 90 + epsAngle, distToFs: 100.000 },
      { station: 'T2', bs: 'T1', fs: 'ST2', angleDeg: 270 + epsAngle, distToFs: 100.000 },
      { station: 'ST2', bs: 'T2', fs: 'RO2', angleDeg: 90 + epsAngle, distToFs: null, isClosingOrientation: true }
    ]
  });

  assert.equal(res.valid, true);
  assert.equal(res.hasAngularClosure, true);
  assert.ok(Math.abs(res.angularMisclosureSec - 16) < 1e-6);
  assert.ok(Math.abs(res.angleCorrPerStnSec + 4) < 1e-6);
  assert.equal(res.angleWithinTol, true);

  // After angular adjustment bearings are exact (90°, 0°, 90°), only +6mm E error on leg 1
  assert.ok(Math.abs(res.misclosureE - 0.006) < 1e-6);
  assert.ok(Math.abs(res.misclosureN) < 1e-6);
  assert.ok(Math.abs(res.linearMisclosure - 0.006) < 1e-6);
  assert.ok(res.precisionDenom > 49000); // 300m / 0.006m = 50,000
  assert.equal(res.overallPass, true);

  // Terminal adjusted coordinates must close EXACTLY to ST2(200, 100)
  const endStn = res.adjustedStations[res.adjustedStations.length - 1];
  assert.ok(Math.abs(endStn.e - 200) < 1e-9);
  assert.ok(Math.abs(endStn.n - 100) < 1e-9);

  // Each equal leg receives -2mm E Bowditch correction
  assert.ok(Math.abs(res.legResults[0].corrE + 0.002) < 1e-6);
});

test('Closed Loop Traverse closes back onto Start Control with accurate Bowditch corrections', () => {
  // 100m x 100m square clockwise loop: A(1000,2000) -> B(1000,2100) -> C(1100,2100) -> D(1100,2000) -> A
  // Start RO North (0°):
  // At A: BS=RO(0°), FS=B(0°) -> angle=0°
  // At B: BS=A(180°), FS=C(90°) -> angle=270°
  // At C: BS=B(270°), FS=D(180°) -> angle=270°
  // At D: BS=C(0°), FS=A(270°) -> angle=270°
  // At A (closing orientation): BS=D(90°), FS=RO(0°) -> angle=270°
  const res = B.solveBowditchTraverse({
    mode: 'loop',
    startPoint: { e: 1000, n: 2000 },
    startBsBearingDeg: 0,
    closingBearingDeg: 0,
    setups: [
      { station: 'A', bs: 'RO', fs: 'B', angleDeg: 0 + 2 / 3600, distToFs: 100.004 },
      { station: 'B', bs: 'A', fs: 'C', angleDeg: 270 + 2 / 3600, distToFs: 100.000 },
      { station: 'C', bs: 'B', fs: 'D', angleDeg: 270 + 2 / 3600, distToFs: 100.000 },
      { station: 'D', bs: 'C', fs: 'A', angleDeg: 270 + 2 / 3600, distToFs: 100.000 },
      { station: 'A', bs: 'D', fs: 'RO', angleDeg: 270 + 2 / 3600, distToFs: null, isClosingOrientation: true }
    ]
  });

  assert.equal(res.valid, true);
  assert.ok(Math.abs(res.angularMisclosureSec - 10) < 1e-6);
  assert.ok(Math.abs(res.misclosureN - 0.004) < 1e-6);
  assert.ok(Math.abs(res.misclosureE) < 1e-6);

  const closePt = res.adjustedStations[res.adjustedStations.length - 1];
  assert.ok(Math.abs(closePt.e - 1000) < 1e-9);
  assert.ok(Math.abs(closePt.n - 2000) < 1e-9);
});

test('Rejects invalid inputs cleanly', () => {
  const bad = B.solveBowditchTraverse({
    mode: 'link',
    startPoint: { e: 0, n: 0 },
    endPoint: null,
    startBsBearingDeg: 0,
    setups: []
  });
  assert.equal(bad.valid, false);
});

test('Exposes Angular Bearing Sheet (ORN Corr, cumulative Adj) and Linear Bowditch weights & sum checks', () => {
  // 4-setup link traverse with non-zero raw Hor Readings (bsHzDeg / fsHzDeg)
  const eps = 3 / 3600; // +3" per station -> fβ = +12", Adj per station = -3", cumAdj = -3", -6", -9", -12"
  const res = B.solveBowditchTraverse({
    mode: 'link',
    startPoint: { e: 0, n: 0 },
    endPoint: { e: 200, n: 100 },
    startBsBearingDeg: 0,
    closingBearingDeg: 0,
    setups: [
      { station: 'ST1', bs: 'RO1', fs: 'T1', angleDeg: 90 + eps, bsHzDeg: 10, fsHzDeg: 100 + eps, distToFs: 100.008 },
      { station: 'T1', bs: 'ST1', fs: 'T2', angleDeg: 90 + eps, bsHzDeg: 20, fsHzDeg: 110 + eps, distToFs: 100.000 },
      { station: 'T2', bs: 'T1', fs: 'ST2', angleDeg: 270 + eps, bsHzDeg: 30, fsHzDeg: 300 + eps, distToFs: 100.000 },
      { station: 'ST2', bs: 'T2', fs: 'RO2', angleDeg: 90 + eps, bsHzDeg: 40, fsHzDeg: 130 + eps, distToFs: null, isClosingOrientation: true }
    ]
  });

  assert.equal(res.valid, true);
  // Angular process checks
  assert.ok(Math.abs(res.angularMisclosureSec - 12) < 1e-6);
  assert.ok(Math.abs(res.totalAngleCorrSec + 12) < 1e-6);
  // Setup 0: backOriented=0°, bsHz=10° -> ORN Corr = -10°
  assert.ok(Math.abs(res.setupResults[0].ornCorrDeg + 10) < 1e-6);
  // Cumulative Adj per station: -3", -6", -9", -12"
  assert.ok(Math.abs(res.setupResults[0].cumAngleCorrSec + 3) < 1e-6);
  assert.ok(Math.abs(res.setupResults[1].cumAngleCorrSec + 6) < 1e-6);
  assert.ok(Math.abs(res.setupResults[2].cumAngleCorrSec + 9) < 1e-6);
  assert.ok(Math.abs(res.setupResults[3].cumAngleCorrSec + 12) < 1e-6);

  // Linear process checks: weights sum to 1, ΣvE = -fE, ΣvN = -fN, ΣAdjΔ = expectedΔ
  const sumW = res.legResults.reduce((a, l) => a + l.weight, 0);
  assert.ok(Math.abs(sumW - 1) < 1e-9);
  assert.ok(Math.abs(res.sumCorrE + res.misclosureE) < 1e-9);
  assert.ok(Math.abs(res.sumCorrN + res.misclosureN) < 1e-9);
  assert.ok(Math.abs(res.sumAdjDE - res.expectedDE) < 1e-9);
  assert.ok(Math.abs(res.sumAdjDN - res.expectedDN) < 1e-9);
});

