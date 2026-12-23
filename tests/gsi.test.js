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

test('Decodes official Leica GSI angle unit codes (4=DMS, 3=DecDeg, 0/2=400g Gon, 5=6400 Mil)', () => {
  // DMS 0.1" (official unit code 4): 096°17'52.0"
  const dms = G.decodeGsiAngle('+', '09617520', '4');
  assert.ok(Math.abs(dms - (96 + 17 / 60 + 52 / 3600)) < 1e-8);

  // GSI-16 0.01" precision (unit code 4): 090°00'00.50" -> 0000000090000050 (90,000,050)
  const dms16 = G.decodeGsiAngle('+', '0000000090000050', '4');
  assert.ok(Math.abs(dms16 - (90 + 0.5 / 3600)) < 1e-8);

  // GSI-16 0.1" precision (unit code 4): 090°00'05.0" -> 0000000009000050 (9,000,050)
  const dms16Tenth = G.decodeGsiAngle('+', '0000000009000050', '4');
  assert.ok(Math.abs(dms16Tenth - (90 + 5 / 3600)) < 1e-8);

  // Decimal degrees (unit code 3): 90.5000 deg
  const decDeg = G.decodeGsiAngle('+', '00905000', '3');
  assert.ok(Math.abs(decDeg - 90.5) < 1e-8);

  // Gon (official unit codes 0 and 2): 100.0000 gon = 90 deg
  assert.ok(Math.abs(G.decodeGsiAngle('+', '01000000', '0') - 90) < 1e-8);
  assert.ok(Math.abs(G.decodeGsiAngle('+', '01000000', '2') - 90) < 1e-8);
});

test('Decodes Leica GSI distance unit codes (mm, 0.1mm, 0.01mm, ft)', () => {
  assert.ok(Math.abs(G.decodeGsiMeters('+', '00100005', '0') - 100.005) < 1e-9);
  assert.ok(Math.abs(G.decodeGsiMeters('+', '01000050', '6') - 100.005) < 1e-9);
  assert.ok(Math.abs(G.decodeGsiMeters('+', '10000500', '8') - 100.005) < 1e-9);
  assert.ok(Math.abs(G.decodeGsiMeters('+', '00100000', '1') - 30.48) < 1e-6);
});

test('Reduces single-face (FL only), 1-set (FL+FR), and multi-set (2 rounds FL+FR) observations', () => {
  const multiSetGsi = [
    '*410001+0000000000000STN 42....+0000000000000ST1',
    '*110002+0000000000000RO1 21.324+0000000000000000 22.324+0000000009000000 32..10+0000000000100000',
    '*110003+00000000000000T1 21.324+0000000009000100 22.324+0000000009000000 32..10+0000000000080002',
    '*110004+00000000000000T1 21.324+0000000027000140 22.324+0000000027000000 32..10+0000000000080004',
    '*110005+0000000000000RO1 21.324+0000000018000040 22.324+0000000027000000 32..10+0000000000100000',
    '*110006+0000000000000RO1 21.324+0000000009000000 22.324+0000000009000000 32..10+0000000000100000',
    '*110007+00000000000000T1 21.324+0000000018000140 22.324+0000000009000000 32..10+0000000000080000',
    '*110008+00000000000000T1 21.324+0000000000000140 22.324+0000000027000000 32..10+0000000000080002',
    '*110009+0000000000000RO1 21.324+0000000027000000 22.324+0000000027000000 32..10+0000000000100000'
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

  const flOnly = [
    '110001+000000A1',
    '110002+000000RO 21.324+00000000 22.324+09000000 32..10+00050000',
    '110003+000000B1 21.324+12030000 22.324+09000000 32..10+00060000'
  ].join('\n');
  const flBuilt = G.buildTraverseFromGsi(G.parseGsiText(flOnly));
  assert.equal(flBuilt.stations[0].methodLabel, '单盘 (FL)');
  assert.ok(Math.abs(flBuilt.stations[0].meanAngleDeg - 120.5) < 1e-7);
});

test('Merges reciprocal leg distances between adjacent stations', () => {
  const twoStn = [
    '110001+00000ST1',
    '110002+00000RO1 21.324+00000000 22.324+09000000 32..10+00100000',
    '110003+000000T1 21.324+09000000 22.324+09000000 32..10+00080004',
    '110004+000000T1',
    '110005+00000ST1 21.324+00000000 22.324+09000000 32..10+00080000',
    '110006+000000T2 21.324+18000000 22.324+09000000 32..10+00090000'
  ].join('\n');
  const built = G.buildTraverseFromGsi(G.parseGsiText(twoStn));
  assert.equal(built.stations[0].distSource, '往返平均');
  assert.ok(Math.abs(built.stations[0].legDist - 80.002) < 1e-6);
  assert.ok(Math.abs(built.stations[0].recipDiffMm - 4) < 1e-4);
});

test('Parses real Leica TS10 GSI-8 format (job header, WI 71 names, signless WI 88, setup check filter)', () => {
  const ts10Snippet = [
    '410001+00000030 42....+20261012 43....+00000000 44....+12102026 45....+00000942 46....+00000000 47....+TS10 I 1 ',
    '410002+00000001 42....+0000WF72 43....+00001536 44....+00001672 45....+0000WF71 84..00+843230480 85..00+832268170 86..00+00012251 88..00000001535 ',
    '110003+0000WF71 21.104+09617520 22.104+08705130 31..00+00052437 51....+0014+000 87...0+00001672 71....+00000000 81..00+43230475 82..00+32268170 83..00+00012250 19..00+10120949 ',
    '110004+00000001 21.104+09617490 22.104+08705140 31..00+00052437 51....+0014+000 87...0+00001672 71....+0000WF71 81..00+43230475 82..00+32268171 83..00+00012250 19..00+10120950 ',
    '110005+00000002 21.104+09617500 22.104+08705140 31..00+00052437 51....+0014+000 87...0+00001672 71....+0000WF71 81..00+43230476 82..00+32268170 83..00+00012250 19..00+10120950 ',
    '110006+00000003 21.104+27617490 22.104+27254510 31..00+00052437 51....+0014+000 87...0+00001672 71....+0000WF71 81..00+43230475 82..00+32268171 83..00+00012251 19..00+10120950 ',
    '110007+00000004 21.104+27617490 22.104+27254510 31..00+00052437 51....+0014+000 87...0+00001672 71....+0000WF71 81..00+43230475 82..00+32268171 83..00+00012251 19..00+10120950 ',
    '110012+00000009 21.104+25750030 22.104+09007230 31..00+00058394 51....+0014+000 87...0+00001618 71....+000WF182 81..00+43121340 82..00+32261609 83..00+00009514 19..00+10120959 ',
    '110013+00000010 21.104+25750030 22.104+09007230 31..00+00058394 51....+0014+000 87...0+00001618 71....+000WF182 81..00+43121340 82..00+32261609 83..00+00009514 19..00+10120959 ',
    '110014+00000011 21.104+07750060 22.104+26952380 31..00+00058394 51....+0014+000 87...0+00001618 71....+000WF182 81..00+43121340 82..00+32261609 83..00+00009514 19..00+10121000 ',
    '110015+00000012 21.104+07750060 22.104+26952380 31..00+00058394 51....+0014+000 87...0+00001618 71....+000WF182 81..00+43121340 82..00+32261609 83..00+00009514 19..00+10121000 ',
    '410016+00000001 42....+00000009 43....+00001620 44....+00001533 45....+0000WF72 84..00+843178423 85..00+832273915 86..00+00009722 88..00000001620 ',
    '110017+0000WF72 21.104+07750030 22.104+08952430 31..00+00058395 51....+0014+000 87...0+00001533 71....+00000000 81..00+43178423 82..00+32273915 83..00+00009725 19..00+10121010 ',
    '110018+00000013 21.104+07750020 22.104+08952430 31..00+00058395 51....+0014+000 87...0+00001533 71....+0000WF72 81..00+43178423 82..00+32273915 83..00+00009725 19..00+10121011 ',
    '110019+00000014 21.104+07750030 22.104+08952420 31..00+00058395 51....+0014+000 87...0+00001533 71....+0000WF72 81..00+43178423 82..00+32273915 83..00+00009725 19..00+10121011 ',
    '110020+00000015 21.104+25749600 22.104+27007170 31..00+00058395 51....+0014+000 87...0+00001533 71....+0000WF72 81..00+43178423 82..00+32273916 83..00+00009725 19..00+10121011 ',
    '110021+00000016 21.104+25750000 22.104+27007170 31..00+00058395 51....+0014+000 87...0+00001533 71....+0000WF72 81..00+43178423 82..00+32273916 83..00+00009725 19..00+10121011 '
  ].join('\n');

  const parsed = G.parseGsiText(ts10Snippet);
  assert.equal(parsed.valid, true);
  assert.equal(parsed.format, 'GSI-8');
  assert.equal(parsed.meta.instrument, 'TS10 I 1');
  assert.equal(parsed.meta.jobName, '20261012');
  assert.equal(parsed.meta.date, '12/10/2026');
  assert.equal(parsed.orientationCheckCount, 2);
  assert.equal(parsed.stationBlocks.length, 2);

  // Station 2's raw WI 42="9" must resolve via WI 71 to "WF182"
  assert.equal(parsed.stationBlocks[0].station, 'WF72');
  assert.equal(parsed.stationBlocks[1].station, 'WF182');
  assert.ok(Math.abs(parsed.stationBlocks[0].hi - 1.536) < 1e-6);
  assert.ok(Math.abs(parsed.stationBlocks[0].hi88 - 1.535) < 1e-6);

  // WI 84/85 on setup 1 belongs to WF71 (BS), and setup 2 belongs to WF72 (BS)
  const wf71 = parsed.knownCoords.find((c) => c.name === 'WF71');
  const wf72 = parsed.knownCoords.find((c) => c.name === 'WF72');
  assert.ok(wf71 && Math.abs(wf71.e - 843230.48) < 1e-6);
  assert.ok(wf72 && Math.abs(wf72.e - 843178.423) < 1e-6);

  // Reciprocal leg distance WF72 <-> WF182 should match within 1mm
  const built = G.buildTraverseFromGsi(parsed);
  assert.equal(built.stations[0].methodLabel, '2 测回 (FL+FR)');
  assert.equal(built.stations[0].distSource, '往返平均');
  assert.ok(Math.abs(built.stations[0].recipDiffMm) < 1.5);
});
