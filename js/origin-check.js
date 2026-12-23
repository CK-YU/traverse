/**
 * Traverse Pro - Hong Kong ESPG (2025 Edition) Chapter 3
 * Fixed Point Origin Check & Dual-Grade (Primary / Secondary Traverse) Compliance Engine
 * Pure JavaScript, zero dependencies.
 *
 * Reference:
 * Engineering Survey Practice Guides for Works Projects (2025 Edition),
 * Chapter 3 "Survey Datum and Survey Control", Land and Engineering Survey Board, HKSAR.
 */
(function (global) {
  'use strict';

  const RAD2DEG = 180 / Math.PI;
  const DEG2RAD = Math.PI / 180;

  /**
   * Official Hong Kong ESPG (2025 Edition) Chapter 3 Traverse Survey Standards
   */
  const ESPG_STANDARDS = {
    primary: {
      key: 'primary',
      label: 'Primary Traverse',
      labelZh: '主导线 (Primary)',
      originAngleTolSec: () => 5, // §3.5.1: ±5"
      originDistTolMm: (distM) => 10 + 0.033 * distM, // §3.5.1: ±(10mm + 33ppm)
      originHeightTolMm: (legs = 1) => 10 + 10 * Math.sqrt(Math.max(1, legs)), // §3.3.4 & §3.5.2: ±(10 + 10√n) mm
      minArcs: 2, // §3.5.1(a): 2 arcs
      angleSpreadTolSec: 10, // §3.5.1(a): ≤ 10"
      distSpreadTolMm: 5, // §3.5.1(b): ≤ 5 mm
      recipDistDiffTolMm: 10, // §3.5.1(b): ≤ 10 mm
      bowditchAngleTolSec: (n) => 10 * Math.sqrt(Math.max(1, n)), // §3.3.3: ±10"√n
      bowditchLinearTolMm: (S) => 5 + S / 15, // §3.3.3: ±(5 + S/15) mm
      lsaAngleResidualSec: 10,
      lsaDistRatioDenom: 15000,
      lsaDistMinMm: 5,
      maxLengthM: 2500, // 2.5 km
      maxStationsBetweenControlBrg: 8
    },
    secondary: {
      key: 'secondary',
      label: 'Secondary Traverse',
      labelZh: '次导线 (Secondary)',
      originAngleTolSec: (maxRayDistM) => (Number.isFinite(maxRayDistM) && maxRayDistM > 100 ? 30 : 60), // §3.5.1: 60" (<100m), 30" (>100m)
      originDistTolMm: (distM) => 15 + 0.1 * distM, // §3.5.1: ±(15mm + 100ppm)
      originHeightTolMm: (legs = 1) => 10 + 10 * Math.sqrt(Math.max(1, legs)), // §3.3.4 & §3.5.2: ±(10 + 10√n) mm
      minArcs: 1, // §3.5.1(a): 1 arc
      angleSpreadTolSec: null, // §3.5.1(a): N.A.
      distSpreadTolMm: 5, // §3.5.1(b): ≤ 5 mm
      recipDistDiffTolMm: 10, // §3.5.1(b): ≤ 10 mm
      bowditchAngleTolSec: (n) => 20 * Math.sqrt(Math.max(1, n)), // §3.3.3: ±20"√n
      bowditchLinearTolMm: (S) => 10 + (2 * S) / 15, // §3.3.3: ±(10 + 2S/15) mm
      lsaAngleResidualSec: 20,
      lsaDistRatioDenom: 7500,
      lsaDistMinMm: 10,
      maxLengthM: 1000, // 1 km
      maxStationsBetweenControlBrg: 15
    }
  };

  function normalizeDeg(deg) {
    if (!Number.isFinite(deg)) return NaN;
    let r = deg % 360;
    if (r < 0) r += 360;
    if (Math.abs(r) < 1e-11 || Math.abs(r - 360) < 1e-11) return 0;
    return r;
  }

  function wrapSigned180(deg) {
    if (!Number.isFinite(deg)) return NaN;
    let r = ((deg + 180) % 360 + 360) % 360 - 180;
    if (Math.abs(r + 180) < 1e-11) return 180;
    if (Math.abs(r) < 1e-11) return 0;
    return r;
  }

  function bearingBetween(a, b) {
    if (!a || !b || !Number.isFinite(a.e) || !Number.isFinite(a.n) || !Number.isFinite(b.e) || !Number.isFinite(b.n)) {
      return NaN;
    }
    const dE = b.e - a.e;
    const dN = b.n - a.n;
    if (Math.hypot(dE, dN) < 1e-9) return NaN;
    return normalizeDeg(Math.atan2(dE, dN) * RAD2DEG);
  }

  function distBetween(a, b) {
    if (!a || !b || !Number.isFinite(a.e) || !Number.isFinite(a.n) || !Number.isFinite(b.e) || !Number.isFinite(b.n)) {
      return NaN;
    }
    return Math.hypot(b.e - a.e, b.n - a.n);
  }

  /**
   * Parse Fixed Point list text in flexible formats:
   *   P   E   N   [RL]
   * Supports tab, comma, or whitespace separation; skips header rows like "P E N RL" or "Point,Easting,Northing,RL".
   */
  function parseFixedPointsText(text) {
    const clean = String(text || '').replace(/^\uFEFF/, '');
    const lines = clean.split(/\r?\n/);
    const points = [];
    const seen = new Map();

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line.startsWith('#') || line.startsWith('//')) continue;

      const parts = line.split(/[\t,;]+|\s+/).map((s) => s.trim()).filter(Boolean);
      if (parts.length < 3) continue;

      const name = parts[0];
      const e = Number(parts[1].replace(/,/g, ''));
      const n = Number(parts[2].replace(/,/g, ''));
      const rlRaw = parts.length >= 4 ? parts[3].replace(/,/g, '') : '';
      const rl = rlRaw !== '' && Number.isFinite(Number(rlRaw)) ? Number(rlRaw) : null;

      // Skip header lines where E/N are non-numeric
      if (!Number.isFinite(e) || !Number.isFinite(n)) continue;

      const pt = { name, e, n, rl, lineNo: i + 1 };
      const key = name.toUpperCase();
      if (seen.has(key)) {
        points[seen.get(key)] = pt;
      } else {
        seen.set(key, points.length);
        points.push(pt);
      }
    }

    return points;
  }

  /**
   * Match a GSI point name (e.g. "N105") against Fixed Point list (e.g. "C7N105").
   * Priority: manual alias > exact (case-insensitive) > unique suffix match (len >= 3).
   */
  function matchFixedPointName(gsiName, fixedPoints, aliases = {}) {
    const raw = String(gsiName || '').trim();
    if (!raw || !Array.isArray(fixedPoints) || fixedPoints.length === 0) return null;

    // 1. Explicit manual alias
    if (aliases && Object.prototype.hasOwnProperty.call(aliases, raw)) {
      const targetFpName = aliases[raw];
      if (!targetFpName) return null; // explicitly unbound
      const found = fixedPoints.find((p) => p.name.toUpperCase() === String(targetFpName).toUpperCase());
      if (found) return { fp: found, matchType: 'manual' };
    }

    const upper = raw.toUpperCase();

    // 2. Exact match (case-insensitive)
    const exact = fixedPoints.find((p) => p.name.toUpperCase() === upper);
    if (exact) return { fp: exact, matchType: 'exact' };

    // 3. Unique suffix match (e.g. GSI "N105" -> FP "C7N105", or FP "N105" -> GSI "C7N105")
    if (upper.length >= 3) {
      const suffixMatches = fixedPoints.filter((p) => {
        const pu = p.name.toUpperCase();
        return (pu.length > upper.length && pu.endsWith(upper)) || (upper.length > pu.length && pu.length >= 3 && upper.endsWith(pu));
      });
      if (suffixMatches.length === 1) {
        return { fp: suffixMatches[0], matchType: 'suffix' };
      }
    }

    return null;
  }

  /**
   * Evaluate Fixed Point Origin Checks across all station blocks in parsed GSI data.
   * Focuses on Start Setup, End Setup, and any setup where occupied station + >= 2 targets match Fixed Points.
   */
  function evaluateOriginChecks(gsiParsed, fixedPoints, options = {}) {
    if (!gsiParsed || !gsiParsed.valid || !Array.isArray(gsiParsed.stationBlocks)) {
      return {
        valid: false,
        error: '请先导入有效的 Leica GSI 观测数据',
        checks: [],
        mappings: []
      };
    }

    const fps = Array.isArray(fixedPoints) ? fixedPoints : [];
    if (fps.length < 3) {
      return {
        valid: false,
        error: 'Fixed Point 列表至少需要 3 个已知控制点（1 个设站点 + 2 个检核定向点）',
        checks: [],
        mappings: []
      };
    }

    const G = global.LeicaGsi;
    if (!G || typeof G.reduceTargetInBlock !== 'function') {
      return {
        valid: false,
        error: '缺少 LeicaGsi 归算模块',
        checks: [],
        mappings: []
      };
    }

    const aliases = options.aliases || {};
    const scaleFactor = Number.isFinite(options.scaleFactor) && options.scaleFactor > 0 ? options.scaleFactor : 1.0;
    const blocks = gsiParsed.stationBlocks;

    // Collect mapping summary across all unique GSI names (stations + targets)
    const mappingMap = new Map();
    const resolveName = (gsiName) => {
      if (!mappingMap.has(gsiName)) {
        const hit = matchFixedPointName(gsiName, fps, aliases);
        mappingMap.set(gsiName, {
          gsiName,
          fpName: hit ? hit.fp.name : '',
          fp: hit ? hit.fp : null,
          matchType: hit ? hit.matchType : 'none'
        });
      }
      return mappingMap.get(gsiName);
    };

    const checks = [];

    blocks.forEach((blk, blkIdx) => {
      const stnMatch = resolveName(blk.station);
      const uniqueTargets = [];
      for (const o of blk.observations) {
        if (!uniqueTargets.includes(o.target)) uniqueTargets.push(o.target);
      }

      const matchedTargets = [];
      for (const t of uniqueTargets) {
        const tm = resolveName(t);
        if (tm.fp && (!stnMatch.fp || tm.fp.name !== stnMatch.fp.name)) {
          matchedTargets.push({ gsiTarget: t, fp: tm.fp, matchType: tm.matchType });
        }
      }

      if (!stnMatch.fp || matchedTargets.length < 2) return;

      const role =
        blkIdx === 0
          ? 'start'
          : blkIdx === blocks.length - 1
            ? 'end'
            : 'intermediate';
      const roleLabel =
        role === 'start'
          ? 'Start Setup（起算站）'
          : role === 'end'
            ? 'End Setup（闭合站）'
            : `Setup #${blkIdx + 1}（中间站）`;

      // Reduce each matched fixed-point target at this setup
      const rayChecks = matchedTargets.map((mt) => {
        const red = G.reduceTargetInBlock(blk, mt.gsiTarget);
        const calcBrgDeg = bearingBetween(stnMatch.fp, mt.fp);
        const calcGridHd = distBetween(stnMatch.fp, mt.fp);
        // Apply scaleFactor: Grid = Ground * SF => Expected Ground HD = Grid / SF (or obs * SF vs Grid).
        // Comparing Grid_obs = obsHd * scaleFactor against calcGridHd keeps all distances on HK1980 Grid.
        const obsHdRaw = red.meanHd;
        const obsHdGrid = Number.isFinite(obsHdRaw) ? obsHdRaw * scaleFactor : null;
        const distDiffMm = Number.isFinite(obsHdGrid) && Number.isFinite(calcGridHd) ? (obsHdGrid - calcGridHd) * 1000 : null;
        const distRelDenom =
          distDiffMm !== null && Math.abs(distDiffMm) > 1e-6 ? calcGridHd / (Math.abs(distDiffMm) / 1000) : Infinity;

        const primDistTolMm = ESPG_STANDARDS.primary.originDistTolMm(calcGridHd);
        const secDistTolMm = ESPG_STANDARDS.secondary.originDistTolMm(calcGridHd);
        const primaryDistPass = distDiffMm !== null ? Math.abs(distDiffMm) <= primDistTolMm + 1e-6 : true;
        const secondaryDistPass = distDiffMm !== null ? Math.abs(distDiffMm) <= secDistTolMm + 1e-6 : true;

        // Vertical height difference check when both RL and trig ΔH are available
        const calcDh =
          Number.isFinite(stnMatch.fp.rl) && Number.isFinite(mt.fp.rl) ? mt.fp.rl - stnMatch.fp.rl : null;
        const obsDh = red.meanDh;
        const heightDiffMm = calcDh !== null && Number.isFinite(obsDh) ? (obsDh - calcDh) * 1000 : null;
        const heightTolMm = ESPG_STANDARDS.primary.originHeightTolMm(1); // ±20 mm
        const heightPass = heightDiffMm !== null ? Math.abs(heightDiffMm) <= heightTolMm + 1e-6 : null;

        return {
          gsiTarget: mt.gsiTarget,
          fpName: mt.fp.name,
          fp: mt.fp,
          matchType: mt.matchType,
          flCount: red.flCount,
          frCount: red.frCount,
          skippedCheckCount: red.skippedCheckCount,
          pairs: red.pairs,
          obsHzDeg: red.meanHzDeg,
          max2CSec: red.max2CSec,
          calcBrgDeg,
          calcHd: calcGridHd,
          obsHdRaw,
          obsHd: obsHdGrid,
          hdSpreadMm: red.hdSpreadMm,
          distDiffMm,
          distRelDenom,
          primDistTolMm,
          secDistTolMm,
          primaryDistPass,
          secondaryDistPass,
          calcDh,
          obsDh,
          heightDiffMm,
          heightTolMm,
          heightPass
        };
      });

      // Build included angle checks for every pair of matched Fixed Point targets (usually 1 pair: FP1 -> Stn -> FP2)
      const angleChecks = [];
      for (let i = 0; i < rayChecks.length; i++) {
        for (let j = i + 1; j < rayChecks.length; j++) {
          const r1 = rayChecks[i];
          const r2 = rayChecks[j];
          const calcAngleDeg = normalizeDeg(r2.calcBrgDeg - r1.calcBrgDeg);
          const obsAngleDeg = normalizeDeg(r2.obsHzDeg - r1.obsHzDeg);
          const angleDiffSec = wrapSigned180(obsAngleDeg - calcAngleDeg) * 3600;

          // Per-set angle check for diagnosing field spread vs control point shift
          const setCount = Math.min(r1.pairs.length, r2.pairs.length);
          const setChecks = [];
          for (let k = 0; k < setCount; k++) {
            const p1 = r1.pairs[k];
            const p2 = r2.pairs[k];
            if (Number.isFinite(p1.meanHz) && Number.isFinite(p2.meanHz)) {
              const sAng = normalizeDeg(p2.meanHz - p1.meanHz);
              setChecks.push({
                setNo: k + 1,
                angleDeg: sAng,
                diffSec: wrapSigned180(sAng - calcAngleDeg) * 3600
              });
            }
          }
          let setSpreadSec = null;
          if (setChecks.length >= 2) {
            const vals = setChecks.map((s) => s.diffSec);
            setSpreadSec = Math.max(...vals) - Math.min(...vals);
          }

          const maxRayDist = Math.max(r1.calcHd || 0, r2.calcHd || 0);
          const minRayDist = Math.min(r1.calcHd || 0, r2.calcHd || 0);
          const lateralDispMinMm = Math.abs(angleDiffSec) * (DEG2RAD / 3600) * minRayDist * 1000;
          const lateralDispMaxMm = Math.abs(angleDiffSec) * (DEG2RAD / 3600) * maxRayDist * 1000;

          const primAngleTolSec = ESPG_STANDARDS.primary.originAngleTolSec(maxRayDist);
          const secAngleTolSec = ESPG_STANDARDS.secondary.originAngleTolSec(maxRayDist);
          const primaryAnglePass = Math.abs(angleDiffSec) <= primAngleTolSec + 1e-6;
          const secondaryAnglePass = Math.abs(angleDiffSec) <= secAngleTolSec + 1e-6;

          const max2CSec = Math.max(
            Number.isFinite(r1.max2CSec) ? r1.max2CSec : 0,
            Number.isFinite(r2.max2CSec) ? r2.max2CSec : 0
          );

          angleChecks.push({
            fromGsi: r1.gsiTarget,
            toGsi: r2.gsiTarget,
            fromFp: r1.fpName,
            toFp: r2.fpName,
            calcAngleDeg,
            obsAngleDeg,
            angleDiffSec,
            setChecks,
            setSpreadSec,
            max2CSec,
            maxRayDist,
            minRayDist,
            lateralDispMinMm,
            lateralDispMaxMm,
            primAngleTolSec,
            secAngleTolSec,
            primaryAnglePass,
            secondaryAnglePass
          });
        }
      }

      // Recommend best RO among matched Fixed Points at this setup:
      // Lower |distDiffMm| + longer ray length = better orientation reliability
      const rankedRays = [...rayChecks].sort((a, b) => {
        const errA = a.distDiffMm !== null ? Math.abs(a.distDiffMm) : 999;
        const errB = b.distDiffMm !== null ? Math.abs(b.distDiffMm) : 999;
        if (Math.abs(errA - errB) > 1.0) return errA - errB;
        return (b.calcHd || 0) - (a.calcHd || 0);
      });
      const recommendedRo = rankedRays[0] || null;

      const primaryAngleAllPass = angleChecks.every((a) => a.primaryAnglePass);
      const secondaryAngleAllPass = angleChecks.every((a) => a.secondaryAnglePass);
      const primaryDistAllPass = rayChecks.every((r) => r.primaryDistPass);
      const secondaryDistAllPass = rayChecks.every((r) => r.secondaryDistPass);
      const heightAllPass = rayChecks.every((r) => r.heightPass !== false);

      checks.push({
        blockId: blk.id,
        setupIndex: blkIdx + 1,
        role,
        roleLabel,
        gsiStation: blk.station,
        fpStation: stnMatch.fp.name,
        stnFp: stnMatch.fp,
        stnMatchType: stnMatch.matchType,
        hi: blk.hi,
        rayChecks,
        angleChecks,
        recommendedRo: recommendedRo
          ? {
              gsiTarget: recommendedRo.gsiTarget,
              fpName: recommendedRo.fpName,
              distDiffMm: recommendedRo.distDiffMm,
              calcHd: recommendedRo.calcHd
            }
          : null,
        primaryPass: primaryAngleAllPass && primaryDistAllPass && heightAllPass,
        secondaryPass: secondaryAngleAllPass && secondaryDistAllPass && heightAllPass,
        primaryAngleAllPass,
        secondaryAngleAllPass,
        primaryDistAllPass,
        secondaryDistAllPass,
        heightAllPass
      });
    });

    const overallPrimaryPass = checks.length > 0 && checks.every((c) => c.primaryPass);
    const overallSecondaryPass = checks.length > 0 && checks.every((c) => c.secondaryPass);

    return {
      valid: true,
      scaleFactor,
      fixedPointCount: fps.length,
      checks,
      mappings: Array.from(mappingMap.values()),
      overallPrimaryPass,
      overallSecondaryPass,
      achievedGrade: overallPrimaryPass ? 'Primary' : overallSecondaryPass ? 'Secondary' : 'Fail'
    };
  }

  /**
   * Evaluate complete Hong Kong ESPG (2025) Chapter 3 compliance (BOTH Primary & Secondary)
   * across Bowditch closure results, field observation QC, and optional Origin Check results.
   */
  function evaluateTraverseEspg(bowditchRes, stationRows = [], originCheckRes = null) {
    if (!bowditchRes || !bowditchRes.valid) return null;

    const n = bowditchRes.angleCount || 1;
    const S = bowditchRes.totalDistance || 0;
    const fBetaAbs = bowditchRes.hasAngularClosure ? Math.abs(bowditchRes.angularMisclosureSec) : 0;
    const fsMm = bowditchRes.linearMisclosure * 1000;

    // Field observation QC across traverse stations (only inspect rows that actually came from GSI/sets)
    const gsiRows = (stationRows || []).filter((r) => r && r.sets && r.sets.length > 0);
    const minArcsObs = gsiRows.length ? Math.min(...gsiRows.map((r) => r.flFrSetCount ?? r.sets.filter((s) => s.mode === 'FL+FR').length)) : null;
    const spreads = gsiRows.map((r) => r.setSpreadSec).filter((v) => Number.isFinite(v));
    const maxAngleSpreadSec = spreads.length ? Math.max(...spreads) : null;
    const hdSpreads = gsiRows.map((r) => r.maxHdSpreadMm).filter((v) => Number.isFinite(v));
    const maxHdSpreadMm = hdSpreads.length ? Math.max(...hdSpreads) : null;
    const recipDiffs = (stationRows || []).map((r) => r.recipDiffMm).filter((v) => Number.isFinite(v)).map((v) => Math.abs(v));
    const maxRecipDiffMm = recipDiffs.length ? Math.max(...recipDiffs) : null;

    const hasOriginCheck = Boolean(originCheckRes && originCheckRes.valid && originCheckRes.checks.length > 0);

    const evalGrade = (std) => {
      const angleTolSec = std.bowditchAngleTolSec(n);
      const linearTolMm = std.bowditchLinearTolMm(S);
      const anglePass = !bowditchRes.hasAngularClosure || fBetaAbs <= angleTolSec + 1e-6;
      const linearPass = fsMm <= linearTolMm + 1e-6;
      const lengthPass = S <= std.maxLengthM + 1e-6;
      const stationCountPass = n <= std.maxStationsBetweenControlBrg;

      const arcsPass = minArcsObs === null ? null : minArcsObs >= std.minArcs;
      const spreadPass =
        std.angleSpreadTolSec === null || maxAngleSpreadSec === null
          ? null
          : maxAngleSpreadSec <= std.angleSpreadTolSec + 1e-6;
      const hdSpreadPass = maxHdSpreadMm === null ? null : maxHdSpreadMm <= std.distSpreadTolMm + 1e-6;
      const recipPass = maxRecipDiffMm === null ? null : maxRecipDiffMm <= std.recipDistDiffTolMm + 1e-6;

      const fieldQcPass =
        arcsPass !== false && spreadPass !== false && hdSpreadPass !== false && recipPass !== false;

      const originPass = !hasOriginCheck
        ? null
        : std.key === 'primary'
          ? originCheckRes.overallPrimaryPass
          : originCheckRes.overallSecondaryPass;

      const closurePass = anglePass && linearPass && lengthPass && stationCountPass;
      const overallPass = closurePass && fieldQcPass && originPass !== false;

      return {
        grade: std.key,
        label: std.label,
        labelZh: std.labelZh,
        angleTolSec,
        anglePass,
        linearTolMm,
        linearPass,
        maxLengthM: std.maxLengthM,
        lengthPass,
        maxStations: std.maxStationsBetweenControlBrg,
        stationCountPass,
        minArcsReq: std.minArcs,
        minArcsObs,
        arcsPass,
        angleSpreadTolSec: std.angleSpreadTolSec,
        maxAngleSpreadSec,
        spreadPass,
        distSpreadTolMm: std.distSpreadTolMm,
        maxHdSpreadMm,
        hdSpreadPass,
        recipDistDiffTolMm: std.recipDistDiffTolMm,
        maxRecipDiffMm,
        recipPass,
        fieldQcPass,
        originPass,
        closurePass,
        overallPass
      };
    };

    const primary = evalGrade(ESPG_STANDARDS.primary);
    const secondary = evalGrade(ESPG_STANDARDS.secondary);

    return {
      n,
      totalLengthM: S,
      hasAngularClosure: bowditchRes.hasAngularClosure,
      angularMisclosureSec: bowditchRes.angularMisclosureSec,
      linearMisclosureMm: fsMm,
      hasOriginCheck,
      primary,
      secondary,
      achievedGrade: primary.overallPass ? 'Primary' : secondary.overallPass ? 'Secondary' : 'Fail',
      closureAchievedGrade: primary.closurePass ? 'Primary' : secondary.closurePass ? 'Secondary' : 'Fail'
    };
  }

  global.EspgControl = {
    ESPG_STANDARDS,
    parseFixedPointsText,
    matchFixedPointName,
    evaluateOriginChecks,
    evaluateTraverseEspg
  };
})(typeof window !== 'undefined' ? window : globalThis);
