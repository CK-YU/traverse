/**
 * Traverse Pro - Bowditch (Compass Rule) Traverse Adjustment Engine
 * Pure functions, zero dependencies.
 * Canonical coordinates: { e (Easting, m), n (Northing, m) }
 * Whole-circle bearing: clockwise from North (+N), [0, 360) deg.
 * Station horizontal angle: clockwise angle from Backsight (BS) to Foresight (FS), [0, 360) deg.
 */
(function (global) {
  'use strict';

  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;

  function isFiniteNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function normalizeDeg(deg) {
    if (!isFiniteNum(deg)) return NaN;
    let r = deg % 360;
    if (r < 0) r += 360;
    if (Math.abs(r) < 1e-11 || Math.abs(r - 360) < 1e-11) return 0;
    return r;
  }

  /** Wrap angular difference into (-180, +180] degrees */
  function wrapSigned180(deg) {
    if (!isFiniteNum(deg)) return NaN;
    let r = ((deg + 180) % 360 + 360) % 360 - 180;
    if (Math.abs(r + 180) < 1e-11) return 180;
    if (Math.abs(r) < 1e-11) return 0;
    return r;
  }

  function formatDMS(deg, secDecimals = 1, wrap360 = true) {
    if (!isFiniteNum(deg)) return '—';
    const dDec = Math.max(0, Math.min(4, Math.floor(secDecimals)));
    const factor = Math.pow(10, dDec);
    let sign = '';
    let value = deg;
    if (wrap360) {
      value = normalizeDeg(value);
    } else if (value < 0) {
      sign = '-';
      value = Math.abs(value);
    }
    let totalScaledSec = Math.round(value * 3600 * factor);
    if (wrap360) {
      const full = 360 * 3600 * factor;
      totalScaledSec = ((totalScaledSec % full) + full) % full;
    }
    const secUnits = Math.floor(totalScaledSec / factor);
    const fracUnits = totalScaledSec % factor;
    const d = Math.floor(secUnits / 3600);
    const m = Math.floor((secUnits % 3600) / 60);
    const s = secUnits % 60;
    const mStr = String(m).padStart(2, '0');
    const sInt = String(s).padStart(2, '0');
    const sStr = dDec > 0 ? `${sInt}.${String(fracUnits).padStart(dDec, '0')}` : sInt;
    return `${sign}${d}°${mStr}′${sStr}″`;
  }

  function formatPackedDMS(deg, secDecimals = 0, wrap360 = true) {
    if (!isFiniteNum(deg)) return '—';
    const dDec = Math.max(0, Math.min(3, Math.floor(secDecimals)));
    const factor = Math.pow(10, dDec);
    let sign = '';
    let value = deg;
    if (wrap360) {
      value = normalizeDeg(value);
    } else if (value < 0) {
      sign = '-';
      value = Math.abs(value);
    }
    let totalScaledSec = Math.round(value * 3600 * factor);
    if (wrap360) {
      const full = 360 * 3600 * factor;
      totalScaledSec = ((totalScaledSec % full) + full) % full;
    }
    const secUnits = Math.floor(totalScaledSec / factor);
    const fracUnits = totalScaledSec % factor;
    const d = Math.floor(secUnits / 3600);
    const m = Math.floor((secUnits % 3600) / 60);
    const s = secUnits % 60;
    const fracStr = dDec > 0 ? String(fracUnits).padStart(dDec, '0') : '';
    return `${sign}${d}.${String(m).padStart(2, '0')}${String(s).padStart(2, '0')}${fracStr}`;
  }

  function parseAngleInput(raw) {
    const s = String(raw ?? '').trim();
    if (!s) return NaN;
    const sign = s.startsWith('-') ? -1 : 1;
    const body = s.replace(/^[+-]/, '').trim();
    // Explicit DMS with symbols or spaces
    if (/[°ºdD′’'mM″”"sS:\s]/.test(body)) {
      const nums = body.match(/\d+(\.\d+)?/g);
      if (!nums || !nums.length) return NaN;
      const d = Number(nums[0]) || 0;
      const m = Number(nums[1]) || 0;
      const sec = Number(nums[2]) || 0;
      return sign * (d + m / 60 + sec / 3600);
    }
    // Packed DDD.MMSS(.s)
    const parts = body.split('.');
    const d = Number(parts[0]);
    if (!Number.isFinite(d)) return NaN;
    if (parts.length === 1) return sign * d;
    const frac = parts[1].padEnd(4, '0');
    const m = Number(frac.slice(0, 2));
    const secInt = frac.slice(2, 4);
    const secFrac = frac.slice(4);
    const sec = Number(secFrac ? `${secInt}.${secFrac}` : secInt);
    if (!Number.isFinite(m) || !Number.isFinite(sec)) return NaN;
    return sign * (d + m / 60 + sec / 3600);
  }

  function bearingBetween(a, b) {
    if (!a || !b || !isFiniteNum(a.e) || !isFiniteNum(a.n) || !isFiniteNum(b.e) || !isFiniteNum(b.n)) {
      return NaN;
    }
    const dE = b.e - a.e;
    const dN = b.n - a.n;
    if (Math.hypot(dE, dN) < 1e-9) return NaN;
    return normalizeDeg(Math.atan2(dE, dN) * RAD2DEG);
  }

  /**
   * Compute Bowditch (Compass Rule) traverse adjustment.
   *
   * Supported modes:
   * - 'link': Closed Link Traverse (Start Known A + Start Orientation -> ... -> End Known B [+ Optional Closing Orientation])
   * - 'loop': Closed Loop Traverse (Start Known A + Start Orientation -> ... -> returns to A)
   *
   * Station setup chain (setups):
   * Each setup represents an occupied station in order along the traverse:
   *   {
   *     station: string,         // Occupied station ID
   *     bs: string,              // Backsight point ID
   *     fs: string,              // Foresight point ID (next station or closing RO)
   *     angleDeg: number,        // Clockwise horizontal angle (BS -> FS) in decimal degrees
   *     distToFs: number | null, // Horizontal distance from station to FS (m); null on final orientation-only setup
   *     hasClosingOnly?: boolean // True when occupied station is the closing known station measuring only closing angle to RO_end
   *   }
   *
   * Conventions:
   * - At setup 0 (occupied at startStation):
   *     Known BS bearing is startBsBearingDeg (from startStation -> startRo).
   *     First traverse leg bearing = normalizeDeg(startBsBearingDeg + setups[0].angleDeg).
   * - At subsequent setup i (occupied at leg i-1's FS):
   *     Back bearing of incoming leg = normalizeDeg(prevLegBearing + 180).
   *     Outgoing bearing = normalizeDeg(backBearing + setups[i].angleDeg).
   * - For angular closure:
   *     If closingKnownBearingDeg is provided (for link traverse: endStation -> endRo; for loop traverse: startStation -> startRo or first leg bearing):
   *       angularMisclosureDeg = wrapSigned180(computedClosingBearing - closingKnownBearingDeg)
   *       Equal correction (-misclosure / nAngles) is distributed to each measured angle.
   *     If loop traverse has no closing setup back at startStation, we still check/close coordinates to startStation
   *     and if closingKnownBearingDeg is omitted while all interior/exterior angles around the loop are given (n legs = n angles),
   *     the last setup turns onto the first leg so closing bearing equals first leg bearing!
   *
   * @param {Object} input
   */
  function solveBowditchTraverse(input) {
    const mode = input.mode === 'loop' ? 'loop' : 'link';
    const startPoint = input.startPoint;
    const endPoint = mode === 'loop' ? startPoint : input.endPoint;
    const startBsBearingDeg = input.startBsBearingDeg;
    const closingBearingDeg = isFiniteNum(input.closingBearingDeg) ? normalizeDeg(input.closingBearingDeg) : null;
    const angleTolCoeffSec = isFiniteNum(input.angleTolCoeffSec) ? input.angleTolCoeffSec : 20; // ±20" * sqrt(n)
    const minRatioDenom = isFiniteNum(input.minRatioDenom) ? input.minRatioDenom : 10000; // 1 : 10,000
    const setups = Array.isArray(input.setups) ? input.setups : [];

    if (!startPoint || !isFiniteNum(startPoint.e) || !isFiniteNum(startPoint.n)) {
      return { valid: false, error: '请输入有效的起算已知点坐标 (E, N)' };
    }
    if (!endPoint || !isFiniteNum(endPoint.e) || !isFiniteNum(endPoint.n)) {
      return { valid: false, error: '附合导线必须输入有效的终点已知坐标 (E, N)' };
    }
    if (!isFiniteNum(startBsBearingDeg)) {
      return { valid: false, error: '请输入有效的起始后视已知点或起始定向方位角' };
    }
    if (setups.length < 2) {
      return { valid: false, error: '导线至少需要 2 个有效测站记录才能进行平差' };
    }

    // Separate leg-bearing setups from an optional terminal orientation-only setup
    const normalizedSetups = setups.map((s, idx) => ({
      index: idx,
      station: String(s.station || '').trim(),
      bs: String(s.bs || '').trim(),
      fs: String(s.fs || '').trim(),
      angleDeg: Number(s.angleDeg),
      bsHzDeg: isFiniteNum(Number(s.bsHzDeg)) && s.bsHzDeg !== null && s.bsHzDeg !== '' ? normalizeDeg(Number(s.bsHzDeg)) : null,
      fsHzDeg: isFiniteNum(Number(s.fsHzDeg)) && s.fsHzDeg !== null && s.fsHzDeg !== '' ? normalizeDeg(Number(s.fsHzDeg)) : null,
      distToFs: s.distToFs === null || s.distToFs === undefined || s.distToFs === '' ? null : Number(s.distToFs),
      isClosingOrientation: Boolean(s.isClosingOrientation)
    }));

    for (let i = 0; i < normalizedSetups.length; i++) {
      const s = normalizedSetups[i];
      if (!s.station) return { valid: false, error: `第 ${i + 1} 行缺少测站名` };
      if (!isFiniteNum(s.angleDeg)) return { valid: false, error: `测站 ${s.station} 缺少有效水平角` };
      if (!s.isClosingOrientation && (!isFiniteNum(s.distToFs) || s.distToFs <= 0)) {
        return { valid: false, error: `测站 ${s.station} → ${s.fs || '?'} 缺少有效平距 (> 0 m)` };
      }
    }

    // Step 1: Forward unadjusted bearing propagation (with per-station back bearing & ORN Corr)
    const unadjBearings = [];
    const backOrientedBearings = [];
    const ornCorrs = [];
    let currentBackBearing = normalizeDeg(startBsBearingDeg);
    for (let i = 0; i < normalizedSetups.length; i++) {
      const s = normalizedSetups[i];
      const bsRead = isFiniteNum(s.bsHzDeg) ? s.bsHzDeg : 0;
      const ornCorr = wrapSigned180(currentBackBearing - bsRead);
      backOrientedBearings.push(currentBackBearing);
      ornCorrs.push(ornCorr);
      const outBrg = normalizeDeg(currentBackBearing + s.angleDeg);
      unadjBearings.push(outBrg);
      currentBackBearing = normalizeDeg(outBrg + 180);
    }

    // Step 2: Determine angular misclosure & angle adjustment
    // Case A: Explicit closingBearingDeg provided (standard Link traverse with closing RO, or Loop returning onto RO)
    // Case B: Loop traverse where last setup's FS is startStation and no closing RO setup -> no angular closure check unless closing orientation setup exists
    const lastSetup = normalizedSetups[normalizedSetups.length - 1];
    let hasAngularClosure = false;
    let targetClosingBearing = closingBearingDeg;
    let computedClosingBearing = unadjBearings[unadjBearings.length - 1];

    if (targetClosingBearing !== null) {
      hasAngularClosure = true;
    } else if (mode === 'loop' && lastSetup.isClosingOrientation) {
      // Loop closed back onto initial backsight direction
      targetClosingBearing = normalizeDeg(startBsBearingDeg);
      hasAngularClosure = true;
    }

    const angleCount = normalizedSetups.length;
    let angularMisclosureDeg = 0;
    let angularMisclosureSec = 0;
    let angleCorrPerStnDeg = 0;
    let angleToleranceSec = angleTolCoeffSec * Math.sqrt(angleCount);
    let angleWithinTol = true;

    if (hasAngularClosure) {
      angularMisclosureDeg = wrapSigned180(computedClosingBearing - targetClosingBearing);
      angularMisclosureSec = angularMisclosureDeg * 3600;
      angleCorrPerStnDeg = -angularMisclosureDeg / angleCount;
      angleWithinTol = Math.abs(angularMisclosureSec) <= angleToleranceSec + 1e-6;
    }

    // Step 3: Adjusted angles & adjusted bearings
    const adjBearings = [];
    const adjAngles = [];
    let adjBack = normalizeDeg(startBsBearingDeg);
    for (let i = 0; i < normalizedSetups.length; i++) {
      const s = normalizedSetups[i];
      const adjAng = normalizeDeg(s.angleDeg + angleCorrPerStnDeg);
      const adjOut = normalizeDeg(adjBack + adjAng);
      adjAngles.push(adjAng);
      adjBearings.push(adjOut);
      adjBack = normalizeDeg(adjOut + 180);
    }

    // Step 4: Collect traverse legs (all setups that are not closing-orientation-only)
    const legs = [];
    let totalDistance = 0;
    let sumRawDE = 0;
    let sumRawDN = 0;

    for (let i = 0; i < normalizedSetups.length; i++) {
      const s = normalizedSetups[i];
      if (s.isClosingOrientation) continue;
      const dist = s.distToFs;
      const brgRad = adjBearings[i] * DEG2RAD;
      const rawDE = dist * Math.sin(brgRad);
      const rawDN = dist * Math.cos(brgRad);
      totalDistance += dist;
      sumRawDE += rawDE;
      sumRawDN += rawDN;
      legs.push({
        setupIndex: i,
        from: s.station,
        to: s.fs || `P${i + 1}`,
        unadjBearingDeg: unadjBearings[i],
        adjBearingDeg: adjBearings[i],
        distance: dist,
        rawDE,
        rawDN
      });
    }

    if (legs.length === 0 || totalDistance <= 1e-9) {
      return { valid: false, error: '没有有效的导线边长用于 Bowditch 平差' };
    }

    // Step 5: Coordinate misclosure (fE, fN, fs) & Relative precision (1 : L/fs)
    const expectedDE = endPoint.e - startPoint.e;
    const expectedDN = endPoint.n - startPoint.n;
    const misclosureE = sumRawDE - expectedDE;
    const misclosureN = sumRawDN - expectedDN;
    const linearMisclosure = Math.hypot(misclosureE, misclosureN);
    const misclosureBearingDeg = linearMisclosure > 1e-12 ? normalizeDeg(Math.atan2(misclosureE, misclosureN) * RAD2DEG) : null;
    const precisionDenom = linearMisclosure > 1e-12 ? totalDistance / linearMisclosure : Infinity;
    const linearWithinTol = precisionDenom >= minRatioDenom;

    // Step 6: Bowditch (Compass Rule) distribution proportional to leg length
    let curRawE = startPoint.e;
    let curRawN = startPoint.n;
    let curAdjE = startPoint.e;
    let curAdjN = startPoint.n;

    const adjustedStations = [
      {
        name: normalizedSetups[0].station,
        role: 'start',
        rawE: startPoint.e,
        rawN: startPoint.n,
        e: startPoint.e,
        n: startPoint.n
      }
    ];

    const legResults = legs.map((leg, idx) => {
      const weight = leg.distance / totalDistance;
      const corrE = -misclosureE * weight;
      const corrN = -misclosureN * weight;
      const adjDE = leg.rawDE + corrE;
      const adjDN = leg.rawDN + corrN;

      curRawE += leg.rawDE;
      curRawN += leg.rawDN;
      curAdjE += adjDE;
      curAdjN += adjDN;

      const isTerminal = idx === legs.length - 1;
      const adjBearingFinal = normalizeDeg(Math.atan2(adjDE, adjDN) * RAD2DEG);
      const adjDistFinal = Math.hypot(adjDE, adjDN);

      adjustedStations.push({
        name: leg.to,
        role: isTerminal ? (mode === 'loop' ? 'close-start' : 'end') : 'traverse',
        rawE: curRawE,
        rawN: curRawN,
        e: curAdjE,
        n: curAdjN
      });

      return {
        ...leg,
        weight,
        corrE,
        corrN,
        adjDE,
        adjDN,
        adjBearingFinal,
        adjDistFinal,
        rawToE: curRawE,
        rawToN: curRawN,
        adjToE: curAdjE,
        adjToN: curAdjN
      };
    });

    const sumCorrE = legResults.reduce((acc, l) => acc + l.corrE, 0);
    const sumCorrN = legResults.reduce((acc, l) => acc + l.corrN, 0);
    const sumAdjDE = legResults.reduce((acc, l) => acc + l.adjDE, 0);
    const sumAdjDN = legResults.reduce((acc, l) => acc + l.adjDN, 0);

    // Station angle & bearing-sheet summary table
    const setupResults = normalizedSetups.map((s, i) => {
      const bsRead = isFiniteNum(s.bsHzDeg) ? s.bsHzDeg : 0;
      const fsRead = isFiniteNum(s.fsHzDeg) ? s.fsHzDeg : normalizeDeg(bsRead + s.angleDeg);
      const stepCorrSec = angleCorrPerStnDeg * 3600;
      return {
        ...s,
        bsHzDeg: bsRead,
        fsHzDeg: fsRead,
        backOrientedBrgDeg: backOrientedBearings[i],
        ornCorrDeg: ornCorrs[i],
        obsAngleDeg: s.angleDeg,
        angleCorrSec: stepCorrSec,
        cumAngleCorrSec: stepCorrSec * (i + 1),
        adjAngleDeg: adjAngles[i],
        unadjBearingDeg: unadjBearings[i],
        adjBearingDeg: adjBearings[i]
      };
    });

    // Unique adjusted points (unknown stations + start/end)
    const uniquePointsMap = new Map();
    for (const pt of adjustedStations) {
      if (!uniquePointsMap.has(pt.name)) {
        uniquePointsMap.set(pt.name, {
          name: pt.name,
          role: pt.role,
          e: pt.e,
          n: pt.n
        });
      }
    }

    // Hong Kong ESPG (2025) Chapter 3 §3.3.3 Dual-Grade Bowditch Closure Evaluation
    const linearMisclosureMm = linearMisclosure * 1000;
    const fBetaAbs = hasAngularClosure ? Math.abs(angularMisclosureSec) : 0;

    const espgPrimaryAngleTolSec = 10 * Math.sqrt(Math.max(1, angleCount));
    const espgPrimaryLinearTolMm = 5 + totalDistance / 15;
    const espgPrimary = {
      angleTolSec: espgPrimaryAngleTolSec,
      anglePass: !hasAngularClosure || fBetaAbs <= espgPrimaryAngleTolSec + 1e-6,
      linearTolMm: espgPrimaryLinearTolMm,
      linearPass: linearMisclosureMm <= espgPrimaryLinearTolMm + 1e-6,
      maxLengthM: 2500,
      lengthPass: totalDistance <= 2500 + 1e-6,
      maxStations: 8,
      stationPass: angleCount <= 8
    };
    espgPrimary.pass =
      espgPrimary.anglePass && espgPrimary.linearPass && espgPrimary.lengthPass && espgPrimary.stationPass;

    const espgSecondaryAngleTolSec = 20 * Math.sqrt(Math.max(1, angleCount));
    const espgSecondaryLinearTolMm = 10 + (2 * totalDistance) / 15;
    const espgSecondary = {
      angleTolSec: espgSecondaryAngleTolSec,
      anglePass: !hasAngularClosure || fBetaAbs <= espgSecondaryAngleTolSec + 1e-6,
      linearTolMm: espgSecondaryLinearTolMm,
      linearPass: linearMisclosureMm <= espgSecondaryLinearTolMm + 1e-6,
      maxLengthM: 1000,
      lengthPass: totalDistance <= 1000 + 1e-6,
      maxStations: 15,
      stationPass: angleCount <= 15
    };
    espgSecondary.pass =
      espgSecondary.anglePass && espgSecondary.linearPass && espgSecondary.lengthPass && espgSecondary.stationPass;

    return {
      valid: true,
      method: 'Bowditch (Compass Rule)',
      mode,
      startPoint: { ...startPoint },
      endPoint: { ...endPoint },
      startBsBearingDeg: normalizeDeg(startBsBearingDeg),
      hasAngularClosure,
      targetClosingBearing,
      computedClosingBearing,
      angleCount,
      angularMisclosureDeg,
      angularMisclosureSec,
      angleCorrPerStnSec: angleCorrPerStnDeg * 3600,
      totalAngleCorrSec: hasAngularClosure ? -angularMisclosureSec : 0,
      angleToleranceSec,
      angleWithinTol,
      totalDistance,
      sumRawDE,
      sumRawDN,
      expectedDE,
      expectedDN,
      misclosureE,
      misclosureN,
      sumCorrE,
      sumCorrN,
      sumAdjDE,
      sumAdjDN,
      linearMisclosure,
      linearMisclosureMm,
      misclosureBearingDeg,
      precisionDenom,
      minRatioDenom,
      linearWithinTol,
      overallPass: (!hasAngularClosure || angleWithinTol) && linearWithinTol,
      espg: {
        primary: espgPrimary,
        secondary: espgSecondary,
        achievedGrade: espgPrimary.pass ? 'Primary' : espgSecondary.pass ? 'Secondary' : 'Fail'
      },
      setupResults,
      legResults,
      adjustedStations,
      uniquePoints: Array.from(uniquePointsMap.values())
    };
  }

  global.BowditchEngine = {
    normalizeDeg,
    wrapSigned180,
    formatDMS,
    formatPackedDMS,
    parseAngleInput,
    bearingBetween,
    solveBowditchTraverse
  };
})(typeof window !== 'undefined' ? window : globalThis);
