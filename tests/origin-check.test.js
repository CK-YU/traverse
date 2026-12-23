'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadEngines() {
  const ctx = {};
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'bowditch.js'), 'utf8'), ctx);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'gsi.js'), 'utf8'), ctx);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'origin-check.js'), 'utf8'), ctx);
  return { B: ctx.BowditchEngine, G: ctx.LeicaGsi, E: ctx.EspgControl };
}

const { B, G, E } = loadEngines();

const REAL_FP_TEXT = [
  'P\tE\tN\tRL',
  'WF71\t843230.480\t832268.170\t12.251',
  'WF72\t843178.423\t832273.915\t9.722',
  'WF73\t843114.927\t832263.004\t9.036',
  'WF106\t842977.018\t832154.378\t12.810',
  'C7N104\t843003.239\t832257.471\t10.048',
  'C7N105\t843001.461\t832225.552\t10.832'
].join('\n');

test('Parses P E N RL Fixed Point table and resolves suffix aliases (N105 -> C7N105, N104 -> C7N104)', () => {
  const fps = E.parseFixedPointsText(REAL_FP_TEXT);
  assert.equal(fps.length, 6);
  assert.equal(fps[0].name, 'WF71');
  assert.ok(Math.abs(fps[0].rl - 12.251) < 1e-9);

  const exact = E.matchFixedPointName('WF72', fps);
  assert.equal(exact.fp.name, 'WF72');
  assert.equal(exact.matchType, 'exact');

  const suffix5 = E.matchFixedPointName('N105', fps);
  assert.equal(suffix5.fp.name, 'C7N105');
  assert.equal(suffix5.matchType, 'suffix');

  const suffix4 = E.matchFixedPointName('N104', fps);
  assert.equal(suffix4.fp.name, 'C7N104');
  assert.equal(suffix4.matchType, 'suffix');
});

test('Evaluates HK ESPG (2025) Chapter 3 Origin Check & Traverse Dual-Grade compliance on real TS10 GSI-8 sample', () => {
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
  const m = appSrc.match(/ts10Real:\s*\{[\s\S]*?text:\s*\[([\s\S]*?)\]\.join\('\\n'\)/);
  assert.ok(m, 'SAMPLES.ts10Real block must exist in js/app.js');
  const gsiLines = m[1]
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith("'"))
    .map((l) => l.replace(/^'/, '').replace(/',?$/, ''));
  assert.equal(gsiLines.length, 59);

  const parsed = G.parseGsiText(gsiLines.join('\n'));
  assert.equal(parsed.valid, true);
  assert.equal(parsed.stationBlocks.length, 5);
  assert.equal(parsed.orientationCheckCount, 5);

  const fps = E.parseFixedPointsText(REAL_FP_TEXT);
  const origin = E.evaluateOriginChecks(parsed, fps);
  assert.equal(origin.valid, true);
  assert.equal(origin.checks.length, 2);

  // Start Setup: WF72 observing WF71 & WF73 -> included angle diff ≈ -16.2"
  const startChk = origin.checks[0];
  assert.equal(startChk.role, 'start');
  assert.equal(startChk.fpStation, 'WF72');
  assert.ok(Math.abs(startChk.angleChecks[0].angleDiffSec + 16.2) < 0.2);
  assert.equal(startChk.angleChecks[0].primaryAnglePass, false); // exceeds ±5"
  assert.equal(startChk.angleChecks[0].secondaryAnglePass, true); // within ±60" (<100m)
  assert.equal(startChk.recommendedRo.fpName, 'WF73');

  // End Setup: C7N105 (GSI: N105) observing C7N104 (N104) & WF106 -> included angle diff ≈ -20.1"
  const endChk = origin.checks[1];
  assert.equal(endChk.role, 'end');
  assert.equal(endChk.fpStation, 'C7N105');
  assert.ok(Math.abs(endChk.angleChecks[0].angleDiffSec + 20.1) < 0.2);
  assert.equal(endChk.angleChecks[0].primaryAnglePass, false); // exceeds ±5"
  assert.equal(endChk.angleChecks[0].secondaryAnglePass, true); // within ±60" (<100m)
  assert.equal(endChk.recommendedRo.fpName, 'WF106');

  // Overall Origin Check: Fails Primary, Passes Secondary
  assert.equal(origin.overallPrimaryPass, false);
  assert.equal(origin.overallSecondaryPass, true);
  assert.equal(origin.achievedGrade, 'Secondary');

  // Now run Bowditch using recommended ROs (WF73 at Start, WF106 at End)
  const overrides = {
    [parsed.stationBlocks[0].id]: { bs: 'WF73', fs: 'WF182' },
    [parsed.stationBlocks[4].id]: { bs: 'WF184', fs: 'WF106' }
  };
  const built = G.buildTraverseFromGsi(parsed, overrides);
  const fpMap = new Map(fps.map((p) => [p.name, p]));
  const bowditchRes = B.solveBowditchTraverse({
    mode: 'link',
    startPoint: fpMap.get('WF72'),
    endPoint: fpMap.get('C7N105'),
    startBsBearingDeg: B.bearingBetween(fpMap.get('WF72'), fpMap.get('WF73')),
    closingBearingDeg: B.bearingBetween(fpMap.get('C7N105'), fpMap.get('WF106')),
    setups: built.stations.map((st, idx) => ({
      station: st.station,
      bs: st.bs,
      fs: st.fs,
      angleDeg: st.meanAngleDeg,
      distToFs: idx === built.stations.length - 1 ? null : st.legDist,
      isClosingOrientation: idx === built.stations.length - 1
    }))
  });

  assert.equal(bowditchRes.valid, true);
  assert.ok(Math.abs(bowditchRes.angularMisclosureSec - 7.8) < 0.5);
  assert.ok(bowditchRes.linearMisclosureMm < 12); // ~10.9 mm
  // Bowditch closure itself passes BOTH Primary (5+184/15=17.3mm, 10√5=22.4") and Secondary
  assert.equal(bowditchRes.espg.primary.pass, true);
  assert.equal(bowditchRes.espg.secondary.pass, true);

  // Combined ESPG evaluation including Origin Check -> Primary FAIL (due to Origin Check), Secondary PASS
  const fullEval = E.evaluateTraverseEspg(bowditchRes, built.stations, origin);
  assert.equal(fullEval.primary.closurePass, true);
  assert.equal(fullEval.primary.originPass, false);
  assert.equal(fullEval.primary.overallPass, false);
  assert.equal(fullEval.secondary.overallPass, true);
  assert.equal(fullEval.achievedGrade, 'Secondary');

  // v1.2 checks: OTSM / NTSM mapping separation
  assert.equal(origin.mappingGroups.otsm.length, 6);
  assert.equal(origin.mappingGroups.ntsm.length, 3);
  assert.equal(
    origin.mappingGroups.ntsm.map((m) => m.gsiName).join(','),
    'WF182,WF183,WF184'
  );

  // v1.2 checks: individual fixed-point ray bearing discrepancies (Obs Hz - Calc Bearing)
  const wf71Ray = startChk.rayChecks.find((r) => r.fpName === 'WF71');
  const wf73Ray = startChk.rayChecks.find((r) => r.fpName === 'WF73');
  assert.ok(Math.abs(wf71Ray.brgDiffSec + 2.3) < 0.3);
  assert.ok(Math.abs(wf73Ray.brgDiffSec + 18.6) < 0.3);

  const n104Ray = endChk.rayChecks.find((r) => r.fpName === 'C7N104');
  const wf106Ray = endChk.rayChecks.find((r) => r.fpName === 'WF106');
  assert.ok(Math.abs(n104Ray.brgDiffSec + 0.1) < 0.3);
  assert.ok(Math.abs(wf106Ray.brgDiffSec + 20.2) < 0.3);

  // v1.2 checks: Reciprocal leg checks between adjacent stations (4 legs, all <= 10mm)
  assert.equal(origin.reciprocal.valid, true);
  assert.equal(origin.reciprocal.legs.length, 4);
  assert.equal(origin.reciprocal.allHdPass, true);
  assert.ok(origin.reciprocal.maxHdDiffMm <= 2.5);
  assert.equal(origin.reciprocal.legs[0].fromLabel, 'WF72');
  assert.equal(origin.reciprocal.legs[0].toLabel, 'WF182');
  assert.equal(origin.reciprocal.legs[3].toLabel, 'C7N105');

  // v1.2 checks: Optional 2+1 trig height estimation
  const estRls = E.estimateOptionalTrigHeights(bowditchRes, origin.reciprocal, fps, {}, parsed);
  assert.ok(Math.abs(estRls.get('WF72') - 9.722) < 1e-6);
  assert.ok(Math.abs(estRls.get('N105') - 10.832) < 1e-6);
  assert.ok(estRls.get('WF182') > 9.4 && estRls.get('WF182') < 9.6);

  // v1.3 check: trig height estimation still succeeds when terminal station is NOT closing-only (includes one-way leg N105 -> WF106)
  const bowditchWithTail = B.solveBowditchTraverse({
    mode: 'link',
    startPoint: fpMap.get('WF72'),
    endPoint: fpMap.get('WF106'),
    startBsBearingDeg: B.bearingBetween(fpMap.get('WF72'), fpMap.get('WF73')),
    closingBearingDeg: null,
    setups: built.stations.map((st) => ({
      station: st.station,
      bs: st.bs,
      fs: st.fs,
      angleDeg: st.meanAngleDeg,
      distToFs: st.legDist,
      isClosingOrientation: false
    }))
  });
  assert.equal(bowditchWithTail.valid, true);
  const estTailRls = E.estimateOptionalTrigHeights(bowditchWithTail, origin.reciprocal, fps, {}, parsed);
  assert.ok(estTailRls.get('WF182') > 9.4 && estTailRls.get('WF182') < 9.6);
  assert.ok(estTailRls.get('WF183') > 9.4 && estTailRls.get('WF183') < 9.6);
  assert.ok(estTailRls.get('WF184') > 9.8 && estTailRls.get('WF184') < 10.05);
  assert.ok(Math.abs(estTailRls.get('N105') - 10.832) < 1e-6);
  assert.ok(Math.abs(estTailRls.get('WF106') - 12.810) < 1e-6);
});

test('evaluateReciprocalChecks matches full/short station aliases (e.g. C7N19 <-> N19) while skipping orientation checks', () => {
  const aliasRecipGsi = [
    '410002+00000001 42....+000C7N19 43....+00001553 44....+00001667 45....+000C7N35 ',
    '110003+00000N35 21.104+06655370 22.104+09035340 31..00+00086313 87...0+00001667 71....+00000000 ',
    '110004+00000001 21.104+06655350 22.104+09035340 31..00+00086313 87...0+00001667 71....+00000N35 ',
    '110005+00000002 21.104+06655370 22.104+09035340 31..00+00086313 87...0+00001667 71....+00000N35 ',
    '110006+00000003 21.104+24655440 22.104+26924300 31..00+00086313 87...0+00001667 71....+00000N35 ',
    '110007+00000004 21.104+24655500 22.104+26924300 31..00+00086313 87...0+00001667 71....+00000N35 ',
    '110012+00000009 21.104+24911220 22.104+08920540 31..00+00054900 87...0+00001646 71....+000WF193 ',
    '110013+00000010 21.104+24911210 22.104+08920550 31..00+00054901 87...0+00001646 71....+000WF193 ',
    '110014+00000011 21.104+06911080 22.104+27039050 31..00+00054901 87...0+00001646 71....+000WF193 ',
    '110015+00000012 21.104+06911070 22.104+27039050 31..00+00054901 87...0+00001646 71....+000WF193 ',
    '410016+00000001 42....+00000009 43....+00001649 44....+00001554 45....+000C7N19 ',
    '110017+00000N19 21.104+06911220 22.104+09039030 31..00+00054897 87...0+00001554 71....+00000000 ',
    '110018+00000013 21.104+06911230 22.104+09039070 31..00+00054897 87...0+00001554 71....+00000N19 ',
    '110019+00000014 21.104+06911270 22.104+09039070 31..00+00054897 87...0+00001554 71....+00000N19 ',
    '110020+00000015 21.104+24911250 22.104+26920480 31..00+00054897 87...0+00001554 71....+00000N19 ',
    '110021+00000016 21.104+24911260 22.104+26920470 31..00+00054897 87...0+00001554 71....+00000N19 '
  ].join('\n');

  const parsed = G.parseGsiText(aliasRecipGsi);
  assert.equal(parsed.orientationCheckCount, 2);
  const recip = E.evaluateReciprocalChecks(parsed, [], {});
  assert.equal(recip.valid, true);
  assert.equal(recip.legs.length, 1);
  assert.equal(recip.legs[0].fromGsi, 'C7N19');
  assert.equal(recip.legs[0].toGsi, 'WF193');
  assert.equal(recip.legs[0].hdPass, true);
  assert.ok(Math.abs(recip.legs[0].hdDiffMm - 3.7) < 0.5);
});

test('Origin Check handles non-True-Bearing 4-set (8 FL+FR rounds) with 0/90/180/270 circle shifts accurately', () => {
  // Known geometry:
  // STN(0, 0), FP1(0, 100) -> Calc Brg = 0°, HD = 100m
  // FP2(100, 0) -> Calc Brg = 90°, HD = 100m
  // True included angle FP1 -> FP2 = 90°00'00.0"
  const fps = E.parseFixedPointsText([
    'P E N RL',
    'STN 1000.000 2000.000 10.000',
    'FP1 1000.000 2100.000 10.000',
    'FP2 1100.000 2000.000 10.000'
  ].join('\n'));

  const dmsWord = (deg) => {
    let dNorm = ((deg % 360) + 360) % 360;
    const totalTenths = Math.round(dNorm * 36000);
    const d = Math.floor(totalTenths / 36000);
    const m = Math.floor((totalTenths % 36000) / 600);
    const s = Math.floor((totalTenths % 600) / 10);
    const t = totalTenths % 10;
    return `${String(d).padStart(3, '0')}${String(m).padStart(2, '0')}${String(s).padStart(2, '0')}${t}`;
  };

  let ln = 1;
  const obs = (t, hz, isFr) =>
    `11${String(ln++).padStart(4, '0')}+0000${String(ln).padStart(4, '0')} 21.104+${dmsWord(hz)} 22.104+${isFr ? '27000000' : '09000000'} 31..00+00100000 87...0+00001500 71....+${t.padStart(8, '0')} `;

  // Arbitrary zero starting at 37°, then shifted across 4 quadrants (+0°, +90°, +180°, +270°)
  // Inject +2.0" included angle error on every round
  const lines = ['410001+00000001 42....+00000STN 43....+00001500 44....+00001500 45....+00000FP1 '];
  for (const offset of [37, 127, 217, 307]) {
    const h1 = offset;
    const h2 = offset + 90 + 2 / 3600;
    lines.push(obs('FP1', h1, false), obs('FP1', h1, false), obs('FP1', h1 + 180, true), obs('FP1', h1 + 180, true));
    lines.push(obs('FP2', h2, false), obs('FP2', h2, false), obs('FP2', h2 + 180, true), obs('FP2', h2 + 180, true));
  }

  const parsed = G.parseGsiText(lines.join('\n'));
  const origin = E.evaluateOriginChecks(parsed, fps);
  assert.equal(origin.valid, true);
  assert.equal(origin.checks.length, 1);

  const chk = origin.checks[0];
  assert.equal(chk.isTrueBearingSetup, false);
  assert.equal(chk.hasCircleShift, true);
  assert.equal(chk.angleChecks[0].setChecks.length, 8);
  // Included angle error must be exact +2.0" (passes Primary ±5") despite 4-quadrant circle shifts
  assert.ok(Math.abs(chk.angleChecks[0].angleDiffSec - 2.0) < 0.05);
  assert.equal(chk.primaryPass, true);
  assert.equal(chk.secondaryPass, true);

  // Bearing check auto-oriented onto RO: RO base diff = 0.0", other ray diff = ±2.0" (NOT -37°!)
  const roRay = chk.rayChecks.find((r) => r.isRoBase);
  const otherRay = chk.rayChecks.find((r) => !r.isRoBase);
  assert.ok(roRay && Math.abs(roRay.brgDiffSec) < 0.05);
  assert.ok(otherRay && Math.abs(Math.abs(otherRay.brgDiffSec) - 2.0) < 0.05);
  assert.equal(otherRay.primaryBrgPass, true);
});


