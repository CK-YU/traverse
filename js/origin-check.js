/**
 * Traverse Pro - Hong Kong ESPG (2025 Edition) Chapter 3
 * Fixed Point Origin Check, Reciprocal Leg QC & Dual-Grade (Primary / Secondary Traverse) Engine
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

  function meanAnglesDeg(angles) {
    const valid = angles.filter((a) => Number.isFinite(a));
    if (!valid.length) return NaN;
    let sumSin = 0;
    let sumCos = 0;
    for (const deg of valid) {
      const rad = deg * DEG2RAD;
      sumSin += Math.sin(rad);
      sumCos += Math.cos(rad);
    }
    if (Math.hypot(sumSin, sumCos) < 1e-12) return NaN;
    return normalizeDeg(Math.atan2(sumSin, sumCos) * RAD2DEG);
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
   * Supports tab, comma, or whitespace separation; skips header rows.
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

    if (aliases && Object.prototype.hasOwnProperty.call(aliases, raw)) {
      const targetFpName = aliases[raw];
      if (!targetFpName) return null;
      const found = fixedPoints.find((p) => p.name.toUpperCase() === String(targetFpName).toUpperCase());
      if (found) return { fp: found, matchType: 'manual' };
    }

    const upper = raw.toUpperCase();

    const exact = fixedPoints.find((p) => p.name.toUpperCase() === upper);
    if (exact) return { fp: exact, matchType: 'exact' };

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
   * Build full point-mapping list (separated into OTSM fixed points vs NTSM new stations)
   * across all stations and observed targets in a parsed GSI file.
   */
  function buildPointMappings(gsiParsed, fixedPoints = [], aliases = {}) {
    if (!gsiParsed || !gsiParsed.valid || !Array.isArray(gsiParsed.stationBlocks)) {
      return { all: [], otsm: [], ntsm: [] };
    }
    const fps = Array.isArray(fixedPoints) ? fixedPoints : [];
    const seen = new Map();

    const register = (gsiName, isOccupied) => {
      if (!gsiName) return;
      if (!seen.has(gsiName)) {
        const hit = matchFixedPointName(gsiName, fps, aliases);
        seen.set(gsiName, {
          gsiName,
          fpName: hit ? hit.fp.name : '',
          fp: hit ? hit.fp : null,
          matchType: hit ? hit.matchType : 'none',
          mark: hit ? 'OTSM' : 'NTSM',
          isOccupied: Boolean(isOccupied)
        });
      } else if (isOccupied) {
        seen.get(gsiName).isOccupied = true;
      }
    };

    for (const blk of gsiParsed.stationBlocks) {
      register(blk.station, true);
      for (const o of blk.observations) {
        register(o.target, false);
      }
    }

    const all = Array.from(seen.values());
    const otsm = all.filter((m) => m.mark === 'OTSM');
    const ntsm = all.filter((m) => m.mark === 'NTSM');
    return { all, otsm, ntsm };
  }

  /**
   * Evaluate reciprocal (forward A->B vs backward B->A) observation checks across all station pairs
   * in parsed GSI data (e.g., WF72->WF182 vs WF182->WF72).
   * Used for field QC (ESPG §3.5.1(b) reciprocal HD diff ≤ 10 mm); does not alter Bowditch formula itself.
   */
  function evaluateReciprocalChecks(gsiParsed, fixedPoints = [], options = {}) {
    if (!gsiParsed || !gsiParsed.valid || !Array.isArray(gsiParsed.stationBlocks)) {
      return { valid: false, legs: [], allHdPass: true, maxHdDiffMm: null };
    }
    const G = global.LeicaGsi;
    if (!G || typeof G.reduceTargetInBlock !== 'function') {
      return { valid: false, legs: [], allHdPass: true, maxHdDiffMm: null };
    }

    const aliases = options.aliases || {};
    const scaleFactor = Number.isFinite(options.scaleFactor) && options.scaleFactor > 0 ? options.scaleFactor : 1.0;
    const blocks = gsiParsed.stationBlocks;
    const legs = [];
    const seenPairs = new Set();

    const displayPoint = (gsiName) => {
      const m = matchFixedPointName(gsiName, fixedPoints, aliases);
      return {
        gsiName,
        fpName: m ? m.fp.name : gsiName,
        mark: m ? 'OTSM' : 'NTSM'
      };
    };

    const aliasMatch = (a, b) =>
      typeof G.samePointAlias === 'function'
        ? G.samePointAlias(a, b)
        : String(a || '').trim().toUpperCase() === String(b || '').trim().toUpperCase();

    for (let i = 0; i < blocks.length; i++) {
      const blkA = blocks[i];
      for (let j = i + 1; j < blocks.length; j++) {
        const blkB = blocks[j];
        if (aliasMatch(blkA.station, blkB.station)) continue;

        const obsAtoB = blkA.observations.find((o) => !o.isOrientationCheck && aliasMatch(o.target, blkB.station));
        const obsBtoA = blkB.observations.find((o) => !o.isOrientationCheck && aliasMatch(o.target, blkA.station));
        if (!obsAtoB || !obsBtoA) continue;

        const pairKey = `${blkA.id}|${blkB.id}`;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);

        const redFwd = G.reduceTargetInBlock(blkA, obsAtoB.target);
        const redBwd = G.reduceTargetInBlock(blkB, obsBtoA.target);

        const fwdHd = Number.isFinite(redFwd.meanHd) ? redFwd.meanHd * scaleFactor : null;
        const bwdHd = Number.isFinite(redBwd.meanHd) ? redBwd.meanHd * scaleFactor : null;
        const meanHd = Number.isFinite(fwdHd) && Number.isFinite(bwdHd) ? (fwdHd + bwdHd) / 2 : null;
        const hdDiffMm = Number.isFinite(fwdHd) && Number.isFinite(bwdHd) ? (fwdHd - bwdHd) * 1000 : null;
        const hdTolMm = ESPG_STANDARDS.primary.recipDistDiffTolMm; // 10 mm for both Primary & Secondary
        const hdPass = hdDiffMm !== null ? Math.abs(hdDiffMm) <= hdTolMm + 1e-6 : null;

        // Reciprocal observed bearing difference: Hz(A->B) vs Hz(B->A) ± 180°
        const brgDiffSec =
          Number.isFinite(redFwd.meanHzDeg) && Number.isFinite(redBwd.meanHzDeg)
            ? wrapSigned180(redFwd.meanHzDeg - normalizeDeg(redBwd.meanHzDeg + 180)) * 3600
            : null;

        // Optional 2+1 reference: reciprocal trig height difference closure ΔH(A->B) + ΔH(B->A)
        const fwdDh = Number.isFinite(redFwd.meanDh) ? redFwd.meanDh : null;
        const bwdDh = Number.isFinite(redBwd.meanDh) ? redBwd.meanDh : null;
        const dhClosureMm = fwdDh !== null && bwdDh !== null ? (fwdDh + bwdDh) * 1000 : null;
        const meanDh = fwdDh !== null && bwdDh !== null ? (fwdDh - bwdDh) / 2 : null;
        const dhTolMm = ESPG_STANDARDS.primary.originHeightTolMm(1); // ±20 mm reference
        const dhPass = dhClosureMm !== null ? Math.abs(dhClosureMm) <= dhTolMm + 1e-6 : null;

        const fromInfo = displayPoint(blkA.station);
        const toInfo = displayPoint(blkB.station);

        legs.push({
          fromBlockId: blkA.id,
          toBlockId: blkB.id,
          fromSetupNo: i + 1,
          toSetupNo: j + 1,
          fromGsi: blkA.station,
          toGsi: blkB.station,
          fromLabel: fromInfo.fpName,
          toLabel: toInfo.fpName,
          fromMark: fromInfo.mark,
          toMark: toInfo.mark,
          fwdHd,
          bwdHd,
          meanHd,
          hdDiffMm,
          hdTolMm,
          hdPass,
          fwdHzDeg: redFwd.meanHzDeg,
          bwdHzDeg: redBwd.meanHzDeg,
          brgDiffSec,
          fwdDh,
          bwdDh,
          meanDh,
          dhClosureMm,
          dhTolMm,
          dhPass
        });
      }
    }

    const hdDiffs = legs.map((l) => l.hdDiffMm).filter((v) => Number.isFinite(v)).map((v) => Math.abs(v));
    const maxHdDiffMm = hdDiffs.length ? Math.max(...hdDiffs) : null;
    const allHdPass = legs.every((l) => l.hdPass !== false);

    return {
      valid: true,
      legs,
      maxHdDiffMm,
      allHdPass
    };
  }

  /**
   * Evaluate Fixed Point Origin Checks across all station blocks in parsed GSI data.
   * Includes:
   * - Included horizontal angle discrepancy (Obs - Calc)
   * - Individual ray bearing discrepancy (Obs Hz - Calc Bearing)
   * - Horizontal distance discrepancy (Obs HD - Calc HD)
   * - Optional 2+1 vertical height difference reference (does not block 2D plane pass by default)
   */
  function evaluateOriginChecks(gsiParsed, fixedPoints, options = {}) {
    if (!gsiParsed || !gsiParsed.valid || !Array.isArray(gsiParsed.stationBlocks)) {
      return {
        valid: false,
        error: '请先导入有效的 Leica GSI 观测数据',
        checks: [],
        mappings: [],
        mappingGroups: { all: [], otsm: [], ntsm: [] },
        reciprocal: { valid: false, legs: [], allHdPass: true, maxHdDiffMm: null }
      };
    }

    const fps = Array.isArray(fixedPoints) ? fixedPoints : [];
    const aliases = options.aliases || {};
    const scaleFactor = Number.isFinite(options.scaleFactor) && options.scaleFactor > 0 ? options.scaleFactor : 1.0;
    const includeHeightInPass = Boolean(options.includeHeightInPass);

    const mappingGroups = buildPointMappings(gsiParsed, fps, aliases);
    const reciprocal = evaluateReciprocalChecks(gsiParsed, fps, { aliases, scaleFactor });

    if (fps.length < 3) {
      return {
        valid: false,
        error: 'Fixed Point 列表至少需要 3 个已知控制点（1 个设站点 + 2 个检核定向点）',
        checks: [],
        mappings: mappingGroups.all,
        mappingGroups,
        reciprocal
      };
    }

    const G = global.LeicaGsi;
    if (!G || typeof G.reduceTargetInBlock !== 'function') {
      return {
        valid: false,
        error: '缺少 LeicaGsi 归算模块',
        checks: [],
        mappings: mappingGroups.all,
        mappingGroups,
        reciprocal
      };
    }

    const blocks = gsiParsed.stationBlocks;
    const mappingByGsi = new Map(mappingGroups.all.map((m) => [m.gsiName, m]));
    const checks = [];

    blocks.forEach((blk, blkIdx) => {
      const stnMatch = mappingByGsi.get(blk.station);
      const uniqueTargets = [];
      for (const o of blk.observations) {
        if (!uniqueTargets.includes(o.target)) uniqueTargets.push(o.target);
      }

      const matchedTargets = [];
      for (const t of uniqueTargets) {
        const tm = mappingByGsi.get(t);
        if (tm && tm.fp && (!stnMatch || !stnMatch.fp || tm.fp.name !== stnMatch.fp.name)) {
          matchedTargets.push({ gsiTarget: t, fp: tm.fp, matchType: tm.matchType });
        }
      }

      if (!stnMatch || !stnMatch.fp || matchedTargets.length < 2) return;

      const role =
        blkIdx === 0
          ? 'start'
          : blkIdx === blocks.length - 1
            ? 'end'
            : 'intermediate';
      const roleLabel =
        role === 'start'
          ? 'Start (起算)'
          : role === 'end'
            ? 'End (闭合)'
            : `Setup #${blkIdx + 1}`;

      // Reduce each matched fixed-point target at this setup (Bearing + Distance + optional RL)
      const rayChecks = matchedTargets.map((mt) => {
        const red = G.reduceTargetInBlock(blk, mt.gsiTarget);
        const calcBrgDeg = bearingBetween(stnMatch.fp, mt.fp);
        const calcGridHd = distBetween(stnMatch.fp, mt.fp);

        // Bearing discrepancy: Obs Hz - Calc Grid Bearing
        const brgDiffSec =
          Number.isFinite(red.meanHzDeg) && Number.isFinite(calcBrgDeg)
            ? wrapSigned180(red.meanHzDeg - calcBrgDeg) * 3600
            : null;
        const primBrgTolSec = ESPG_STANDARDS.primary.originAngleTolSec(calcGridHd);
        const secBrgTolSec = ESPG_STANDARDS.secondary.originAngleTolSec(calcGridHd);
        const primaryBrgPass = brgDiffSec !== null ? Math.abs(brgDiffSec) <= primBrgTolSec + 1e-6 : null;
        const secondaryBrgPass = brgDiffSec !== null ? Math.abs(brgDiffSec) <= secBrgTolSec + 1e-6 : null;

        const obsHdRaw = red.meanHd;
        const obsHdGrid = Number.isFinite(obsHdRaw) ? obsHdRaw * scaleFactor : null;
        const distDiffMm = Number.isFinite(obsHdGrid) && Number.isFinite(calcGridHd) ? (obsHdGrid - calcGridHd) * 1000 : null;
        const distRelDenom =
          distDiffMm !== null && Math.abs(distDiffMm) > 1e-6 ? calcGridHd / (Math.abs(distDiffMm) / 1000) : Infinity;

        const primDistTolMm = ESPG_STANDARDS.primary.originDistTolMm(calcGridHd);
        const secDistTolMm = ESPG_STANDARDS.secondary.originDistTolMm(calcGridHd);
        const primaryDistPass = distDiffMm !== null ? Math.abs(distDiffMm) <= primDistTolMm + 1e-6 : true;
        const secondaryDistPass = distDiffMm !== null ? Math.abs(distDiffMm) <= secDistTolMm + 1e-6 : true;

        // Optional 2+1 vertical reference
        const calcDh =
          Number.isFinite(stnMatch.fp.rl) && Number.isFinite(mt.fp.rl) ? mt.fp.rl - stnMatch.fp.rl : null;
        const obsDh = red.meanDh;
        const heightDiffMm = calcDh !== null && Number.isFinite(obsDh) ? (obsDh - calcDh) * 1000 : null;
        const heightTolMm = ESPG_STANDARDS.primary.originHeightTolMm(1);
        const heightPass = heightDiffMm !== null ? Math.abs(heightDiffMm) <= heightTolMm + 1e-6 : null;

        return {
          gsiTarget: mt.gsiTarget,
          fpName: mt.fp.name,
          fp: mt.fp,
          matchType: mt.matchType,
          flCount: red.flCount,
          frCount: red.frCount,
          skippedCheckCount: red.skippedCheckCount,
          hasCircleShift: Boolean(red.hasCircleShift),
          pairs: red.pairs,
          rawObsHzDeg: red.meanHzDeg,
          obsHzDeg: red.meanHzDeg,
          isOrientedByRo: false,
          isRoBase: false,
          max2CSec: red.max2CSec,
          calcBrgDeg,
          brgDiffSec,
          primBrgTolSec,
          secBrgTolSec,
          primaryBrgPass,
          secondaryBrgPass,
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

      const rankedRays = [...rayChecks].sort((a, b) => {
        const errA = a.distDiffMm !== null ? Math.abs(a.distDiffMm) : 999;
        const errB = b.distDiffMm !== null ? Math.abs(b.distDiffMm) : 999;
        if (Math.abs(errA - errB) > 1.0) return errA - errB;
        return (b.calcHd || 0) - (a.calcHd || 0);
      });
      const recommendedRo = rankedRays[0] || null;

      // Helper: compute clockwise horizontal angle from rayA to rayB per paired set (immune to circle zero shifts)
      const meanPerSetAngle = (rayA, rayB) => {
        const setCount = Math.min(rayA.pairs.length, rayB.pairs.length);
        const setAngles = [];
        for (let k = 0; k < setCount; k++) {
          const pA = rayA.pairs[k];
          const pB = rayB.pairs[k];
          if (Number.isFinite(pA.meanHz) && Number.isFinite(pB.meanHz)) {
            setAngles.push(normalizeDeg(pB.meanHz - pA.meanHz));
          }
        }
        if (setAngles.length > 0) return meanAnglesDeg(setAngles);
        if (Number.isFinite(rayA.rawObsHzDeg) && Number.isFinite(rayB.rawObsHzDeg)) {
          return normalizeDeg(rayB.rawObsHzDeg - rayA.rawObsHzDeg);
        }
        return NaN;
      };

      // Detect whether this setup used True Bearing or arbitrary-zero / circle-shifted multi-set readings
      const hasCircleShift = rayChecks.some((r) => r.hasCircleShift);
      const isTrueBearingSetup =
        !hasCircleShift && rayChecks.some((r) => r.brgDiffSec !== null && Math.abs(r.brgDiffSec) <= 300);

      if (!isTrueBearingSetup && recommendedRo && Number.isFinite(recommendedRo.calcBrgDeg)) {
        for (const r of rayChecks) {
          const isBase = r === recommendedRo;
          const relDeg = isBase ? 0 : meanPerSetAngle(recommendedRo, r);
          const orientedBrg = Number.isFinite(relDeg) ? normalizeDeg(recommendedRo.calcBrgDeg + relDeg) : NaN;
          const newDiffSec =
            Number.isFinite(orientedBrg) && Number.isFinite(r.calcBrgDeg)
              ? wrapSigned180(orientedBrg - r.calcBrgDeg) * 3600
              : null;
          r.obsHzDeg = orientedBrg;
          r.brgDiffSec = newDiffSec;
          r.primaryBrgPass = newDiffSec !== null ? Math.abs(newDiffSec) <= r.primBrgTolSec + 1e-6 : null;
          r.secondaryBrgPass = newDiffSec !== null ? Math.abs(newDiffSec) <= r.secBrgTolSec + 1e-6 : null;
          r.isOrientedByRo = true;
          r.isRoBase = isBase;
        }
      }

      // Included angle checks for every pair of matched Fixed Point targets (per-set mean immune to circle shifts)
      const angleChecks = [];
      for (let i = 0; i < rayChecks.length; i++) {
        for (let j = i + 1; j < rayChecks.length; j++) {
          const r1 = rayChecks[i];
          const r2 = rayChecks[j];
          const calcAngleDeg = normalizeDeg(r2.calcBrgDeg - r1.calcBrgDeg);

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
          const obsAngleDeg =
            setChecks.length > 0
              ? meanAnglesDeg(setChecks.map((s) => s.angleDeg))
              : normalizeDeg(r2.obsHzDeg - r1.obsHzDeg);
          const angleDiffSec = wrapSigned180(obsAngleDeg - calcAngleDeg) * 3600;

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

      const primaryAngleAllPass = angleChecks.every((a) => a.primaryAnglePass);
      const secondaryAngleAllPass = angleChecks.every((a) => a.secondaryAnglePass);
      const primaryDistAllPass = rayChecks.every((r) => r.primaryDistPass);
      const secondaryDistAllPass = rayChecks.every((r) => r.secondaryDistPass);
      const heightAllPass = rayChecks.every((r) => r.heightPass !== false);
      const heightGate = includeHeightInPass ? heightAllPass : true;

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
        isTrueBearingSetup,
        hasCircleShift,
        roBaseFpName: recommendedRo ? recommendedRo.fpName : null,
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
        primaryPass: primaryAngleAllPass && primaryDistAllPass && heightGate,
        secondaryPass: secondaryAngleAllPass && secondaryDistAllPass && heightGate,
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
      mappings: mappingGroups.all,
      mappingGroups,
      reciprocal,
      overallPrimaryPass,
      overallSecondaryPass,
      achievedGrade: overallPrimaryPass ? 'Primary' : overallSecondaryPass ? 'Secondary' : 'Fail'
    };
  }

  /**
   * Optional 2+1 helper: estimate adjusted RL along traverse legs via trig height traversing
   * (only used when user explicitly enables the optional RL estimation toggle).
   * Uses reciprocal mean ΔH when available, and falls back to one-way trig ΔH from gsiParsed
   * (e.g. when terminal station is not marked closing-only and includes a one-way leg to closing RO).
   */
  function estimateOptionalTrigHeights(bowditchRes, reciprocalRes, fixedPoints = [], aliases = {}, gsiParsed = null) {
    const rlMap = new Map();
    if (!bowditchRes || !bowditchRes.valid) return rlMap;

    const G = global.LeicaGsi;

    // Seed known OTSM RLs from fixedPoints
    for (const pt of bowditchRes.adjustedStations) {
      const m = matchFixedPointName(pt.name, fixedPoints, aliases);
      if (m && m.fp && Number.isFinite(m.fp.rl)) {
        rlMap.set(pt.name, m.fp.rl);
      }
    }

    const startName = bowditchRes.adjustedStations[0].name;
    const endName = bowditchRes.adjustedStations[bowditchRes.adjustedStations.length - 1].name;
    const startRl = rlMap.get(startName);
    const endRl = rlMap.get(endName);
    if (!Number.isFinite(startRl)) return rlMap;

    const recipLegs = (reciprocalRes && reciprocalRes.legs) || [];
    const blocks = gsiParsed && gsiParsed.valid && Array.isArray(gsiParsed.stationBlocks) ? gsiParsed.stationBlocks : [];

    const aliasMatch = (a, b) =>
      G && typeof G.samePointAlias === 'function'
        ? G.samePointAlias(a, b)
        : String(a || '').trim().toUpperCase() === String(b || '').trim().toUpperCase();

    const lookupOneWayDh = (fromName, toName) => {
      if (!G || typeof G.reduceTargetInBlock !== 'function' || !blocks.length) return null;
      for (const blk of blocks) {
        if (aliasMatch(blk.station, fromName)) {
          const hit = blk.observations.find((o) => !o.isOrientationCheck && aliasMatch(o.target, toName));
          if (hit) {
            const red = G.reduceTargetInBlock(blk, hit.target);
            if (Number.isFinite(red.meanDh)) return red.meanDh;
          }
        }
      }
      for (const blk of blocks) {
        if (aliasMatch(blk.station, toName)) {
          const hit = blk.observations.find((o) => !o.isOrientationCheck && aliasMatch(o.target, fromName));
          if (hit) {
            const red = G.reduceTargetInBlock(blk, hit.target);
            if (Number.isFinite(red.meanDh)) return -red.meanDh;
          }
        }
      }
      return null;
    };

    const legDhs = [];
    let totalDist = 0;

    for (const leg of bowditchRes.legResults) {
      let dh = null;
      const match = recipLegs.find(
        (r) =>
          (aliasMatch(r.fromGsi, leg.from) && aliasMatch(r.toGsi, leg.to)) ||
          (aliasMatch(r.fromGsi, leg.to) && aliasMatch(r.toGsi, leg.from))
      );
      if (match && Number.isFinite(match.meanDh)) {
        dh = aliasMatch(match.fromGsi, leg.from) ? match.meanDh : -match.meanDh;
      } else {
        dh = lookupOneWayDh(leg.from, leg.to);
      }
      if (!Number.isFinite(dh)) return rlMap;
      legDhs.push({ to: leg.to, dist: leg.distance, dh });
      totalDist += leg.distance;
    }

    if (!legDhs.length || totalDist <= 1e-9) return rlMap;

    // Distribute height misclosure proportionally to distance between known RL stations (or open-propagate if no end RL)
    let curRl = startRl;
    const rawRls = [startRl];
    for (const item of legDhs) {
      curRl += item.dh;
      rawRls.push(curRl);
    }

    // If intermediate or terminal stations have known RLs, adjust piecewise between known RLs
    const knownIndices = [0];
    for (let i = 0; i < legDhs.length; i++) {
      if (rlMap.has(legDhs[i].to)) knownIndices.push(i + 1);
    }

    if (knownIndices.length === 1) {
      // Only start RL is known -> unadjusted propagation
      for (let i = 0; i < legDhs.length; i++) {
        rlMap.set(legDhs[i].to, rawRls[i + 1]);
      }
      return rlMap;
    }

    for (let s = 0; s < knownIndices.length - 1; s++) {
      const aIdx = knownIndices[s];
      const bIdx = knownIndices[s + 1];
      const aName = aIdx === 0 ? startName : legDhs[aIdx - 1].to;
      const bName = legDhs[bIdx - 1].to;
      const aRl = rlMap.get(aName);
      const bRl = rlMap.get(bName);
      let segDist = 0;
      let segSumDh = 0;
      for (let k = aIdx; k < bIdx; k++) {
        segDist += legDhs[k].dist;
        segSumDh += legDhs[k].dh;
      }
      const misclosureH = aRl + segSumDh - bRl;
      let runRl = aRl;
      for (let k = aIdx; k < bIdx; k++) {
        const corrH = segDist > 1e-9 ? -misclosureH * (legDhs[k].dist / segDist) : 0;
        runRl += legDhs[k].dh + corrH;
        if (k === bIdx - 1) rlMap.set(legDhs[k].to, bRl);
        else rlMap.set(legDhs[k].to, runRl);
      }
    }

    // Any trailing stations after the last known RL
    const lastKnownIdx = knownIndices[knownIndices.length - 1];
    if (lastKnownIdx < legDhs.length) {
      let runRl = rlMap.get(legDhs[lastKnownIdx - 1].to);
      for (let k = lastKnownIdx; k < legDhs.length; k++) {
        runRl += legDhs[k].dh;
        rlMap.set(legDhs[k].to, runRl);
      }
    }
    return rlMap;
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

    const gsiRows = (stationRows || []).filter((r) => r && r.sets && r.sets.length > 0);
    const minArcsObs = gsiRows.length
      ? Math.min(...gsiRows.map((r) => r.flFrSetCount ?? r.sets.filter((s) => s.mode === 'FL+FR').length))
      : null;
    const spreads = gsiRows.map((r) => r.setSpreadSec).filter((v) => Number.isFinite(v));
    const maxAngleSpreadSec = spreads.length ? Math.max(...spreads) : null;
    const hdSpreads = gsiRows.map((r) => r.maxHdSpreadMm).filter((v) => Number.isFinite(v));
    const maxHdSpreadMm = hdSpreads.length ? Math.max(...hdSpreads) : null;
    const recipDiffs = (stationRows || [])
      .map((r) => r.recipDiffMm)
      .filter((v) => Number.isFinite(v))
      .map((v) => Math.abs(v));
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
    buildPointMappings,
    evaluateReciprocalChecks,
    evaluateOriginChecks,
    estimateOptionalTrigHeights,
    evaluateTraverseEspg
  };
})(typeof window !== 'undefined' ? window : globalThis);
