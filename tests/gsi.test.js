'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadGsi() {
  const ctx = {};
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'gsi.js'), 'utf8'), ctx);
  return ctx.LeicaGsi;
}

const G = loadGsi();

test('Decodes Leica GSI angle unit codes (DMS, decimal deg, 400g gon)', () => {
  // DMS 0.1" (unit code 2): 131°53'45.0"
  const dms = G.decodeGsiAngle('+', '13153450', '2');
  assert.ok(Math.abs(dms - (131 + 53 / 60 + 45 / 3600)) < 1e-8);

  // GSI-16 0.01" precision: 090°00'00.50" -> 0000000090000050 (90,000,050)
  const dms16 = G.decodeGsiAngle('+', '0000000090000050', '2');
  assert.ok(Math.abs(dms16 - (90 + 0.5 / 3600)) < 1e-8);
  // GSI-16 0.1" precision: 090°00'05.0" -> 0000000009000050 (9,000,050)
  const dms16Tenth = G.decodeGsiAngle('+', '0000000009000050', '2');
  assert.ok(Math.abs(dms16Tenth - (90 + 5 / 3600)) < 1e-8);

  // Decimal degrees (unit code 3): 90.5000 deg
  const decDeg = G.decodeGsiAngle('+', '00905000', '3');
  assert.ok(Math.abs(decDeg - 90.5) < 1e-8);

  // Gon (unit code 0): 100.0000 gon = 90 deg
  const gon = G.decodeGsiAngle('+', '01000000', '0');
  assert.ok(Math.abs(gon - 90) < 1e-8);
});

test('Decodes Leica GSI distance unit codes (mm, 0.1mm, 0.01mm, ft)', () => {
  assert.ok(Math.abs(G.decodeGsiMeters('+', '00100005', '0') - 100.005) < 1e-9);
  assert.ok(Math.abs(G.decodeGsiMeters('+', '01000050', '6') - 100.005) < 1e-9);
  assert.ok(Math.abs(G.decodeGsiMeters('+', '10000500', '8') - 100.005) < 1e-9);
  assert.ok(Math.abs(G.decodeGsiMeters('+', '00100000', '1') - 30.48) < 1e-6);
});

test('Reduces single-face (FL only), 1-set (FL+FR), and multi-set (2 rounds FL+FR) observations', () => {
  // Station with 2 sets in standard full-round order: BS(FL)->FS(FL)->FS(FR)->BS(FR), repeated with +90° circle shift
  const multiSetGsi = [
    '*410001+0000000000000STN 42....+0000000000000ST1',
    // Set 1: BS=0°00'00" (FL), 180°00'04" (FR) -> mean=0°00'02", 2C=-4"
    //        FS=90°00'10" (FL), 270°00'14" (FR) -> mean=90°00'12", 2C=-4" -> angle=90°00'10"
    '*110002+0000000000000RO1 21.322+0000000000000000 22.322+0000000009000000 32..10+0000000000100000',
    '*110003+00000000000000T1 21.322+0000000009000100 22.322+0000000009000000 32..10+0000000000080002',
    '*110004+00000000000000T1 21.322+0000000027000140 22.322+0000000027000000 32..10+0000000000080004',
    '*110005+0000000000000RO1 21.322+0000000018000040 22.322+0000000027000000 32..10+0000000000100000',
    // Set 2: circle shifted +90°, angle=90°00'14" -> 2-set mean = 90°00'12", spread = 4"
    '*110006+0000000000000RO1 21.322+0000000009000000 22.322+0000000009000000 32..10+0000000000100000',
    '*110007+00000000000000T1 21.322+0000000018000140 22.322+0000000009000000 32..10+0000000000080000',
    '*110008+00000000000000T1 21.322+0000000000000140 22.322+0000000027000000 32..10+0000000000080002',
    '*110009+0000000000000RO1 21.322+0000000027000000 22.322+0000000027000000 32..10+0000000000100000'
  ].join('\n');

  const parsed = G.parseGsiText(multiSetGsi);
  assert.equal(parsed.valid, true);
  assert.equal(parsed.format, 'GSI-16');
  const built = G.buildTraverseFromGsi(parsed);
  assert.equal(built.stations.length, 1);
  const st = built.stations[0];
  assert.equal(st.methodLabel, '2 测回 (FL+FR)');
  assert.equal(st.setCount, 2);
  assert.ok(Math.abs(st.meanAngleDeg - (90 + 12 / 3600)) < 1e-7);
  assert.ok(Math.abs(st.setSpreadSec - 4) < 0.05);
  assert.ok(Math.abs(st.max2CSec - 4) < 0.05);
  assert.ok(Math.abs(st.meanDistFS - 80.002) < 1e-6);

  // Single-face FL-only station (target-by-target or BS->FS)
  const flOnly = [
    '110001+000000A1',
    '110002+000000RO 21.322+00000000 22.322+09000000 32..10+00050000',
    '110003+000000B1 21.322+12030000 22.322+09000000 32..10+00060000'
  ].join('\n');
  const flBuilt = G.buildTraverseFromGsi(G.parseGsiText(flOnly));
  assert.equal(flBuilt.stations[0].methodLabel, '单盘 (FL)');
  assert.ok(Math.abs(flBuilt.stations[0].meanAngleDeg - 120.5) < 1e-7);
});

test('Merges reciprocal leg distances between adjacent stations', () => {
  const twoStn = [
    '110001+00000ST1',
    '110002+00000RO1 21.322+00000000 22.322+09000000 32..10+00100000',
    '110003+000000T1 21.322+09000000 22.322+09000000 32..10+00080004',
    '110004+000000T1',
    '110005+00000ST1 21.322+00000000 22.322+09000000 32..10+00080000',
    '110006+000000T2 21.322+18000000 22.322+09000000 32..10+00090000'
  ].join('\n');
  const built = G.buildTraverseFromGsi(G.parseGsiText(twoStn));
  assert.equal(built.stations[0].distSource, '往返平均');
  assert.ok(Math.abs(built.stations[0].legDist - 80.002) < 1e-6);
  assert.ok(Math.abs(built.stations[0].recipDiffMm - 4) < 1e-4);
});
