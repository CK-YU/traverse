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

test('Smart orientation-check filter handles full/short alias (C7N35/N35, C7N19/N19), preserves direct 2FL+2FR, and averages strictly paired FL+FR', () => {
  // Case 1: True-Bearing workflow with 1 setup orientation check + 2FL+2FR (full name in WI 45, short alias in WI 11/71)
  const withCheckGsi = [
    '410001+00000030 42....+20261208 43....+00000000 44....+08122026 45....+00001511 46....+00000000 47....+TS10 I 1 ',
    '410002+00000001 42....+000C7N19 43....+00001553 44....+00001667 45....+000C7N35 84..00+843713703 85..00+832209124 86..00+00019564 88..00000001553 ',
    '110003+00000N35 21.104+06655370 22.104+09035340 31..00+00086313 51....+0014+000 87...0+00001667 71....+00000000 ',
    '110004+00000001 21.104+06655350 22.104+09035340 31..00+00086313 51....+0014+000 87...0+00001667 71....+00000N35 ',
    '110005+00000002 21.104+06655370 22.104+09035340 31..00+00086313 51....+0014+000 87...0+00001667 71....+00000N35 ',
    '110006+00000003 21.104+24655440 22.104+26924300 31..00+00086313 51....+0014+000 87...0+00001667 71....+00000N35 ',
    '110007+00000004 21.104+24655500 22.104+26924300 31..00+00086313 51....+0014+000 87...0+00001667 71....+00000N35 ',
    '110012+00000009 21.104+24911220 22.104+08920540 31..00+00054900 51....+0014+000 87...0+00001646 71....+000WF193 ',
    '110013+00000010 21.104+24911210 22.104+08920550 31..00+00054901 51....+0014+000 87...0+00001646 71....+000WF193 ',
    '110014+00000011 21.104+06911080 22.104+27039050 31..00+00054901 51....+0014+000 87...0+00001646 71....+000WF193 ',
    '110015+00000012 21.104+06911070 22.104+27039050 31..00+00054901 51....+0014+000 87...0+00001646 71....+000WF193 ',
    '410016+00000001 42....+00000009 43....+00001649 44....+00001554 45....+000C7N19 84..00+843634303 85..00+832175301 86..00+00020568 88..00000001649 ',
    '110017+00000N19 21.104+06911220 22.104+09039030 31..00+00054897 51....+0014+000 87...0+00001554 71....+00000000 ',
    '110018+00000013 21.104+06911230 22.104+09039070 31..00+00054897 51....+0014+000 87...0+00001554 71....+00000N19 ',
    '110019+00000014 21.104+06911270 22.104+09039070 31..00+00054897 51....+0014+000 87...0+00001554 71....+00000N19 ',
    '110020+00000015 21.104+24911250 22.104+26920480 31..00+00054897 51....+0014+000 87...0+00001554 71....+00000N19 ',
    '110021+00000016 21.104+24911260 22.104+26920470 31..00+00054897 51....+0014+000 87...0+00001554 71....+00000N19 '
  ].join('\n');

  const pWith = G.parseGsiText(withCheckGsi);
  assert.equal(pWith.valid, true);
  assert.equal(pWith.orientationCheckCount, 2);
  const redN35 = G.reduceTargetInBlock(pWith.stationBlocks[0], 'N35');
  assert.equal(redN35.flCount, 2);
  assert.equal(redN35.frCount, 2);
  assert.equal(redN35.skippedCheckCount, 1);
  // Pure 2FL+2FR mean: (35 + 37 + 44 + 50) / 4 = 41.5" -> 66°55'41.5"
  const expectedHz = 66 + 55 / 60 + 41.5 / 3600;
  assert.ok(Math.abs(redN35.meanHzDeg - expectedHz) < 1e-7);

  // Full/short alias reciprocal pairing: C7N19 -> WF193 vs WF193 -> N19
  const builtWith = G.buildTraverseFromGsi(pWith);
  assert.equal(builtWith.stations[0].distSource, '往返平均');
  assert.ok(Math.abs(builtWith.stations[0].recipDiffMm - 3.7) < 0.5);

  // Case 2: Direct observation workflow WITHOUT setup orientation check (pure 2FL+2FR) -> must NOT drop first shot
  const directGsi = [
    '410002+00000001 42....+000C7N19 43....+00001553 44....+00001667 45....+000C7N35 ',
    '110004+00000001 21.104+06655350 22.104+09035340 31..00+00086313 87...0+00001667 71....+00000N35 ',
    '110005+00000002 21.104+06655370 22.104+09035340 31..00+00086313 87...0+00001667 71....+00000N35 ',
    '110006+00000003 21.104+24655440 22.104+26924300 31..00+00086313 87...0+00001667 71....+00000N35 ',
    '110007+00000004 21.104+24655500 22.104+26924300 31..00+00086313 87...0+00001667 71....+00000N35 '
  ].join('\n');

  const pDirect = G.parseGsiText(directGsi);
  assert.equal(pDirect.orientationCheckCount, 0);
  const redDirect = G.reduceTargetInBlock(pDirect.stationBlocks[0], 'N35');
  assert.equal(redDirect.flCount, 2);
  assert.equal(redDirect.frCount, 2);
  assert.equal(redDirect.skippedCheckCount, 0);
  assert.ok(Math.abs(redDirect.meanHzDeg - expectedHz) < 1e-7);

  // Case 3: Stray unpaired FL reading appended after 2FL+2FR -> strict FL+FR pairing ignores unpaired shot
  const strayFlGsi = directGsi + '\n110008+00000005 21.104+06655100 22.104+09035340 31..00+00086313 87...0+00001667 71....+00000N35 ';
  const pStray = G.parseGsiText(strayFlGsi);
  assert.equal(pStray.orientationCheckCount, 0);
  const redStray = G.reduceTargetInBlock(pStray.stationBlocks[0], 'N35');
  assert.equal(redStray.flCount, 2);
  assert.equal(redStray.frCount, 2);
  assert.equal(redStray.pairs.length, 2);
  assert.ok(Math.abs(redStray.meanHzDeg - expectedHz) < 1e-7);
});

test('Main Traverse: merges adjacent same-station blocks (1 manual + 3 robotic sets = 8 FL+FR rounds) with arbitrary zero / 0-90-180-270 circle shifts', () => {
  // Helper to format DMS 0.1" GSI-8 word for unit code 4
  const dmsWord = (deg) => {
    let dNorm = ((deg % 360) + 360) % 360;
    const totalTenths = Math.round(dNorm * 36000);
    const d = Math.floor(totalTenths / 36000);
    const m = Math.floor((totalTenths % 36000) / 600);
    const s = Math.floor((totalTenths % 600) / 10);
    const t = totalTenths % 10;
    return `${String(d).padStart(3, '0')}${String(m).padStart(2, '0')}${String(s).padStart(2, '0')}${t}`;
  };

  let lineNo = 1;
  const makeObs = (target, hzDeg, isFr, hdMm) => {
    const ln = String(lineNo++).padStart(4, '0');
    const v = isFr ? '27000000' : '09000000';
    return `11${ln}+0000${String(lineNo).padStart(4, '0')} 21.104+${dmsWord(hzDeg)} 22.104+${v} 31..00+${String(hdMm).padStart(8, '0')} 87...0+00001500 71....+${target.padStart(8, '0')} `;
  };

  // True clockwise angle BS(RO1) -> FS(T1) = 123°45'20.0"
  const trueAngle = 123 + 45 / 60 + 20 / 3600;
  // 4 sets (each 2FL+2FR = 8 FL+FR pairs total) shifted across all 4 quadrants: 0°, 90°, 180°, 270°
  const zeros = [0, 90, 180, 270];
  const lines = [
    // Block 1: Manual setup (Set 1: 0° zero, defines station ST1 & target names/HI/HR)
    '410001+00000001 42....+00000ST1 43....+00001550 44....+00001500 45....+00000RO1 '
  ];
  const appendSet2Fl2Fr = (zeroDeg, errSec) => {
    const bs = zeroDeg;
    const fs = zeroDeg + trueAngle + errSec / 3600;
    // 2FL + 2FR to BS
    lines.push(makeObs('RO1', bs, false, 80000));
    lines.push(makeObs('RO1', bs, false, 80000));
    lines.push(makeObs('RO1', bs + 180, true, 80000));
    lines.push(makeObs('RO1', bs + 180, true, 80000));
    // 2FL + 2FR to FS
    lines.push(makeObs('T1', fs, false, 95000));
    lines.push(makeObs('T1', fs, false, 95000));
    lines.push(makeObs('T1', fs + 180, true, 95000));
    lines.push(makeObs('T1', fs + 180, true, 95000));
  };

  // Set 1 (manual): 0° zero, +0.0" error
  appendSet2Fl2Fr(zeros[0], 0);
  // Block 2: Robotic ATR re-header at the SAME station ST1 (Sets 2..4 at 90°, 180°, 270°, errors +2", -2", 0")
  lines.push('410020+00000001 42....+00000ST1 43....+00001550 44....+00001500 45....+00000RO1 ');
  appendSet2Fl2Fr(zeros[1], 2);
  appendSet2Fl2Fr(zeros[2], -2);
  appendSet2Fl2Fr(zeros[3], 0);

  const parsed = G.parseGsiText(lines.join('\n'));
  assert.equal(parsed.valid, true);
  // Adjacent same-station blocks MUST merge into 1 physical station
  assert.equal(parsed.stationBlocks.length, 1);
  assert.equal(parsed.mergedStationBlockCount, 1);

  const built = G.buildTraverseFromGsi(parsed);
  assert.equal(built.stations.length, 1);
  const st = built.stations[0];
  assert.equal(st.setCount, 8);
  assert.equal(st.flFrSetCount, 8);
  assert.equal(st.methodLabel, '8 测回 (FL+FR)');
  assert.equal(st.hasCircleShift, true);
  // Mean angle across 8 rounds must be exact 123°45'20.0" despite 0/90/180/270 circle shifts
  assert.ok(Math.abs(st.meanAngleDeg - trueAngle) < 1e-6);
  // Normalized representative BS/FS Hz must satisfy fs - bs = meanAngleDeg
  const repDiff = ((st.fsMeanHzDeg - st.bsMeanHzDeg) % 360 + 360) % 360;
  assert.ok(Math.abs(repDiff - trueAngle) < 1e-6);
});


