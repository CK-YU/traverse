/**
 * Traverse Pro - Leica Total Station GSI-8 / GSI-16 Parser & Multi-Set Reduction Engine
 * Pure JavaScript, zero dependencies.
 *
 * Supports:
 * - GSI-8 (16-char words) and GSI-16 (*-prefixed, 24-char words)
 * - Unit code decoding for angles (DMS, Deg, Gon, Mil) and distances/coords (mm, 0.1mm, 0.01mm, ft)
 * - Station setup detection (WI 41 code blocks, WI 84/85/88 station lines, standalone WI 11 header lines)
 * - Automatic Face I (FL) / Face II (FR) detection from Vertical Angle (WI 22) or 180° Hz pairing
 * - Flexible surveying methods: Single Face (FL only), 1 Set (FL+FR), Multi-Set / Multiple Rounds (N × FL+FR)
 * - Both observation orders: BS(FL)->FS(FL)->FS(FR)->BS(FR) and BS(FL)->BS(FR)->FS(FL)->FS(FR)
 * - 2C calculation, set-to-set spread check, and reciprocal leg distance averaging
 */
(function (global) {
  'use strict';

  const DEG2RAD = Math.PI / 180;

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
    const ref = normalizeDeg(valid[0]);
    let sumDiff = 0;
    for (const a of valid) {
      sumDiff += wrapSigned180(normalizeDeg(a) - ref);
    }
    return normalizeDeg(ref + sumDiff / valid.length);
  }

  function cleanPointId(rawData) {
    const s = String(rawData ?? '').trim();
    if (!s) return '';
    // Strip leading zeros while keeping meaningful IDs (e.g. "0000T101" -> "T101", "00000001" -> "1", "00000000" -> "0")
    const stripped = s.replace(/^0+/, '');
    if (!stripped) return '0';
    if (stripped.startsWith('.')) return `0${stripped}`;
    return stripped;
  }

  /**
   * Decode Leica GSI angle data field into decimal degrees according to WI unit code (info[3]).
   * Unit codes:
   *  0 = 400g gon (0.0001 gon)
   *  2 = sexagesimal DMS (DDDMMSS.t in GSI-8, or higher precision in GSI-16)
   *  3 = decimal degrees (0.0001 deg)
   *  4 = 400g gon (0.00001 gon)
   *  5 = 6400 mil (0.0001 mil)
   */
  function decodeGsiAngle(sign, rawData, unitCode) {
    const num = Number(rawData);
    if (!Number.isFinite(num)) return NaN;
    const sgn = sign === '-' ? -1 : 1;
    const absVal = Math.abs(num);

    if (unitCode === '2' || unitCode === '.' || !unitCode) {
      // Sexagesimal DMS:
      // Standard 8-digit (0.1"): DDDMMSSd <= 36000000 -> scale 10
      // 9-digit (0.01"): DDDMMSSdd <= 360000000 -> scale 100
      let secScale = 10;
      let tmp = absVal;
      while (tmp >= 36000000 && secScale <= 10000) {
        tmp /= 10;
        secScale *= 10;
      }
      const d = Math.floor(absVal / (10000 * secScale));
      const remD = absVal - d * 10000 * secScale;
      const m = Math.floor(remD / (100 * secScale));
      const sec = (remD - m * 100 * secScale) / secScale;
      return normalizeDeg(sgn * (d + m / 60 + sec / 3600));
    }

    if (unitCode === '3') {
      let scale = 1e4;
      while (absVal / scale >= 360 && scale <= 1e7) scale *= 10;
      return normalizeDeg(sgn * (absVal / scale));
    }

    if (unitCode === '0') {
      let scale = 1e4;
      while (absVal / scale >= 400 && scale <= 1e7) scale *= 10;
      return normalizeDeg(sgn * (absVal / scale) * 0.9);
    }

    if (unitCode === '4') {
      let scale = 1e5;
      while (absVal / scale >= 400 && scale <= 1e8) scale *= 10;
      return normalizeDeg(sgn * (absVal / scale) * 0.9);
    }

    if (unitCode === '5') {
      let scale = 1e4;
      while (absVal / scale >= 6400 && scale <= 1e7) scale *= 10;
      return normalizeDeg(sgn * (absVal / scale) * (360 / 6400));
    }

    return NaN;
  }

  /**
   * Decode Leica GSI distance / coordinate / height data field into meters.
   * Unit codes:
   *  0 = mm (1e-3 m)
   *  1 = 0.001 ft
   *  6 = 0.1 mm (1e-4 m)
   *  7 = 0.0001 ft
   *  8 = 0.01 mm (1e-5 m)
   */
  function decodeGsiMeters(sign, rawData, unitCode) {
    const num = Number(rawData);
    if (!Number.isFinite(num)) return NaN;
    const sgn = sign === '-' ? -1 : 1;
    const absVal = Math.abs(num);
    const FT_TO_M = 0.3048;

    switch (unitCode) {
      case '6':
        return sgn * absVal * 1e-4;
      case '8':
        return sgn * absVal * 1e-5;
      case '1':
        return sgn * absVal * 1e-3 * FT_TO_M;
      case '7':
        return sgn * absVal * 1e-4 * FT_TO_M;
      case '0':
      default:
        return sgn * absVal * 1e-3;
    }
  }

  /**
   * Parse a single GSI line into a map of word objects.
   */
  function parseGsiLine(rawLine, lineNo = 0) {
    const trimmed = String(rawLine || '').trim();
    if (!trimmed) return null;
    const isGsi16 = trimmed.startsWith('*');
    const body = isGsi16 ? trimmed.slice(1).trim() : trimmed;
    const tokens = body.split(/\s+/).filter(Boolean);
    const words = {};

    for (const tok of tokens) {
      const m = tok.match(/^(\d{2})([^\s+-]{4})([+-])(.+)$/);
      if (!m) continue;
      const wi = m[1];
      const info = m[2];
      const sign = m[3];
      const data = m[4];
      const unitCode = info[3] || '.';
      words[wi] = { wi, info, sign, data, unitCode, raw: tok };
    }

    if (Object.keys(words).length === 0) return null;

    const record = {
      lineNo,
      format: isGsi16 ? 'GSI-16' : 'GSI-8',
      words,
      pointId: words['11'] ? cleanPointId(words['11'].data) : '',
      code41: words['41'] ? cleanPointId(words['41'].data) : '',
      info42: words['42'] ? cleanPointId(words['42'].data) : '',
      hzDeg: words['21'] ? decodeGsiAngle(words['21'].sign, words['21'].data, words['21'].unitCode) : null,
      vDeg: words['22'] ? decodeGsiAngle(words['22'].sign, words['22'].data, words['22'].unitCode) : null,
      sd: words['31'] ? decodeGsiMeters(words['31'].sign, words['31'].data, words['31'].unitCode) : null,
      hd: words['32'] ? decodeGsiMeters(words['32'].sign, words['32'].data, words['32'].unitCode) : null,
      dh: words['33'] ? decodeGsiMeters(words['33'].sign, words['33'].data, words['33'].unitCode) : null,
      targetE: words['81'] ? decodeGsiMeters(words['81'].sign, words['81'].data, words['81'].unitCode) : null,
      targetN: words['82'] ? decodeGsiMeters(words['82'].sign, words['82'].data, words['82'].unitCode) : null,
      targetZ: words['83'] ? decodeGsiMeters(words['83'].sign, words['83'].data, words['83'].unitCode) : null,
      stnE: words['84'] ? decodeGsiMeters(words['84'].sign, words['84'].data, words['84'].unitCode) : null,
      stnN: words['85'] ? decodeGsiMeters(words['85'].sign, words['85'].data, words['85'].unitCode) : null,
      stnZ: words['86'] ? decodeGsiMeters(words['86'].sign, words['86'].data, words['86'].unitCode) : null,
      hr: words['87'] ? decodeGsiMeters(words['87'].sign, words['87'].data, words['87'].unitCode) : null,
      hi: words['88'] ? decodeGsiMeters(words['88'].sign, words['88'].data, words['88'].unitCode) : null
    };

    // Derive horizontal distance from slope distance & vertical angle when WI 32 is absent
    if (!Number.isFinite(record.hd) && Number.isFinite(record.sd) && Number.isFinite(record.vDeg)) {
      record.hd = Math.abs(record.sd * Math.sin(record.vDeg * DEG2RAD));
    }

    // Determine Face I (FL) vs Face II (FR) from zenith angle WI 22
    if (Number.isFinite(record.vDeg)) {
      const vNorm = normalizeDeg(record.vDeg);
      record.face = vNorm >= 180 ? 'FR' : 'FL';
    } else {
      record.face = null;
    }

    return record;
  }

  function isStationCode41(code) {
    const u = String(code || '').toUpperCase();
    return u === 'STN' || u === 'STATION' || u === 'SETUP' || u === 'OCC' || u === '1' || u === 'S' || u.startsWith('STN');
  }

  /**
   * Parse entire Leica GSI file text into station blocks and extracted known coordinates.
   */
  function parseGsiText(text) {
    const clean = String(text || '').replace(/^\uFEFF/, '');
    const rawLines = clean.split(/\r?\n/);
    const records = [];
    let gsi16Count = 0;
    let gsi8Count = 0;

    for (let i = 0; i < rawLines.length; i++) {
      const rec = parseGsiLine(rawLines[i], i + 1);
      if (!rec) continue;
      records.push(rec);
      if (rec.format === 'GSI-16') gsi16Count++;
      else gsi8Count++;
    }

    if (records.length === 0) {
      return {
        valid: false,
        error: '未解析出有效的 Leica GSI 记录，请确认文件内容包含标准 GSI-8 或 GSI-16 词段（如 11....+ / 21....+ / 32....+）。',
        stationBlocks: [],
        knownCoords: []
      };
    }

    const stationBlocks = [];
    const knownCoordsMap = new Map();
    let currentBlock = null;
    let pendingStationCode = false;

    const startBlock = (stnName, rec) => {
      const name = stnName || `STN-${stationBlocks.length + 1}`;
      // If current block has same station and no observations yet, merge metadata into it
      if (currentBlock && currentBlock.station === name && currentBlock.observations.length === 0) {
        if (Number.isFinite(rec.stnE) && Number.isFinite(rec.stnN)) {
          currentBlock.stnCoord = { e: rec.stnE, n: rec.stnN, z: rec.stnZ };
        }
        if (Number.isFinite(rec.hi)) currentBlock.hi = rec.hi;
        return;
      }
      currentBlock = {
        id: `blk_${stationBlocks.length + 1}`,
        station: name,
        lineNo: rec.lineNo,
        hi: Number.isFinite(rec.hi) ? rec.hi : null,
        stnCoord: Number.isFinite(rec.stnE) && Number.isFinite(rec.stnN)
          ? { e: rec.stnE, n: rec.stnN, z: rec.stnZ }
          : null,
        observations: []
      };
      stationBlocks.push(currentBlock);
    };

    for (const rec of records) {
      // Collect any embedded coordinates into knownCoordsMap
      if (rec.pointId && Number.isFinite(rec.stnE) && Number.isFinite(rec.stnN)) {
        knownCoordsMap.set(rec.pointId, {
          name: rec.pointId,
          e: rec.stnE,
          n: rec.stnN,
          z: Number.isFinite(rec.stnZ) ? rec.stnZ : null,
          source: 'GSI-84/85'
        });
      }
      if (rec.pointId && Number.isFinite(rec.targetE) && Number.isFinite(rec.targetN)) {
        if (!knownCoordsMap.has(rec.pointId)) {
          knownCoordsMap.set(rec.pointId, {
            name: rec.pointId,
            e: rec.targetE,
            n: rec.targetN,
            z: Number.isFinite(rec.targetZ) ? rec.targetZ : null,
            source: 'GSI-81/82'
          });
        }
      }

      const hasObsAngle = Number.isFinite(rec.hzDeg);
      const hasStnWords = Number.isFinite(rec.stnE) || Number.isFinite(rec.stnN) || Number.isFinite(rec.hi);

      // Case 1: WI 41 code line indicating a new station block
      if (rec.code41 && !hasObsAngle) {
        if (isStationCode41(rec.code41)) {
          if (rec.info42) {
            startBlock(rec.info42, rec);
            pendingStationCode = false;
          } else if (rec.pointId) {
            startBlock(rec.pointId, rec);
            pendingStationCode = false;
          } else {
            pendingStationCode = true;
          }
          continue;
        }
      }

      // Case 2: Station setup line (has 84/85/88 without Hz angle, OR follows a 41-STN code, OR standalone WI 11 without 21/31/32)
      const isStandaloneStationLine =
        !hasObsAngle &&
        !Number.isFinite(rec.hd) &&
        !Number.isFinite(rec.sd) &&
        (hasStnWords || pendingStationCode || (rec.pointId && !Number.isFinite(rec.targetE)));

      if (isStandaloneStationLine) {
        const stnName = rec.pointId || rec.info42 || `STN-${stationBlocks.length + 1}`;
        startBlock(stnName, rec);
        pendingStationCode = false;
        continue;
      }

      // Case 3: Pure coordinate-only record (81/82 without angles/distances) -> already added to knownCoordsMap
      if (!hasObsAngle && !Number.isFinite(rec.hd) && !Number.isFinite(rec.sd)) {
        continue;
      }

      // Case 4: Observation line (contains Hz angle or distance)
      if (!currentBlock) {
        startBlock('STN-1', rec);
      }

      // If observation line itself also carries a new station coordinate (84/85) distinct from currentBlock
      if (Number.isFinite(rec.stnE) && Number.isFinite(rec.stnN) && !currentBlock.stnCoord) {
        currentBlock.stnCoord = { e: rec.stnE, n: rec.stnN, z: rec.stnZ };
      }

      currentBlock.observations.push({
        lineNo: rec.lineNo,
        target: rec.pointId || `PT-${currentBlock.observations.length + 1}`,
        hzDeg: rec.hzDeg,
        vDeg: rec.vDeg,
        hd: Number.isFinite(rec.hd) ? rec.hd : null,
        sd: Number.isFinite(rec.sd) ? rec.sd : null,
        dh: Number.isFinite(rec.dh) ? rec.dh : null,
        face: rec.face, // 'FL' | 'FR' | null
        hr: rec.hr
      });
    }

    const nonEmptyBlocks = stationBlocks.filter((b) => b.observations.length > 0);
    if (nonEmptyBlocks.length === 0) {
      return {
        valid: false,
        error: 'GSI 文件中未找到包含水平角 (WI 21) 或平距 (WI 31/32) 的测站观测记录。',
        stationBlocks: [],
        knownCoords: Array.from(knownCoordsMap.values())
      };
    }

    // Infer faces for observations missing V angle (WI 22) using ~180 deg Hz jump on same target
    for (const blk of nonEmptyBlocks) {
      const firstHzByTarget = new Map();
      for (const obs of blk.observations) {
        if (obs.face) continue;
        if (!Number.isFinite(obs.hzDeg)) {
          obs.face = 'FL';
          continue;
        }
        if (!firstHzByTarget.has(obs.target)) {
          firstHzByTarget.set(obs.target, obs.hzDeg);
          obs.face = 'FL';
        } else {
          const diff = Math.abs(wrapSigned180(obs.hzDeg - firstHzByTarget.get(obs.target)));
          obs.face = Math.abs(diff - 180) < 5 ? 'FR' : 'FL';
        }
      }
    }

    return {
      valid: true,
      format: gsi16Count >= gsi8Count ? 'GSI-16' : 'GSI-8',
      totalLines: records.length,
      stationBlocks: nonEmptyBlocks,
      knownCoords: Array.from(knownCoordsMap.values())
    };
  }

  /**
   * Pair FL and FR readings for a single target at a station into ordered rounds/sets.
   * Works cleanly regardless of whether the surveyor observed:
   *  - BS(FL) -> FS(FL) -> FS(FR) -> BS(FR)  (standard full round)
   *  - BS(FL) -> BS(FR) -> FS(FL) -> FS(FR)  (target-by-target FL/FR)
   *  - BS(FL) -> FS(FL)                      (single-face FL only)
   */
  function pairTargetRounds(obsList) {
    const flList = obsList.filter((o) => o.face !== 'FR');
    const frList = obsList.filter((o) => o.face === 'FR');
    const count = Math.max(flList.length, frList.length);
    const pairs = [];

    for (let i = 0; i < count; i++) {
      const fl = flList[i] || null;
      const fr = frList[i] || null;
      let meanHz = NaN;
      let twoCSec = null;
      let mode = 'FL';

      if (fl && fr && Number.isFinite(fl.hzDeg) && Number.isFinite(fr.hzDeg)) {
        const frReduced = normalizeDeg(fr.hzDeg + 180);
        const diffDeg = wrapSigned180(fl.hzDeg - frReduced); // 2C = FL - (FR ± 180°)
        twoCSec = diffDeg * 3600;
        meanHz = meanAnglesDeg([fl.hzDeg, frReduced]);
        mode = 'FL+FR';
      } else if (fl && Number.isFinite(fl.hzDeg)) {
        meanHz = normalizeDeg(fl.hzDeg);
        mode = 'FL';
      } else if (fr && Number.isFinite(fr.hzDeg)) {
        meanHz = normalizeDeg(fr.hzDeg + 180);
        mode = 'FR';
      }

      const hds = [fl && fl.hd, fr && fr.hd].filter((v) => Number.isFinite(v) && v > 0);
      const meanHd = hds.length ? hds.reduce((a, b) => a + b, 0) / hds.length : null;

      pairs.push({
        setIndex: i + 1,
        fl,
        fr,
        mode,
        meanHz,
        twoCSec,
        meanHd
      });
    }
    return pairs;
  }

  /**
   * Reduce a station block for a chosen (bsTarget, fsTarget) pair across 1 or N sets.
   */
  function reduceStationBlock(block, bsTarget, fsTarget) {
    const targetNames = [];
    for (const o of block.observations) {
      if (!targetNames.includes(o.target)) targetNames.push(o.target);
    }

    const bs = bsTarget && targetNames.includes(bsTarget) ? bsTarget : targetNames[0] || '';
    const fs =
      fsTarget && targetNames.includes(fsTarget) && fsTarget !== bs
        ? fsTarget
        : targetNames.find((t) => t !== bs) || '';

    const bsObs = block.observations.filter((o) => o.target === bs);
    const fsObs = block.observations.filter((o) => o.target === fs);

    const bsPairs = pairTargetRounds(bsObs);
    const fsPairs = pairTargetRounds(fsObs);
    const setCount = Math.min(bsPairs.length, fsPairs.length);

    const sets = [];
    const setAngles = [];
    const bsHds = [];
    const fsHds = [];
    let max2CSec = 0;
    let has2C = false;
    let flFrCount = 0;
    let singleFaceCount = 0;

    for (let i = 0; i < setCount; i++) {
      const b = bsPairs[i];
      const f = fsPairs[i];
      const angleDeg =
        Number.isFinite(b.meanHz) && Number.isFinite(f.meanHz)
          ? normalizeDeg(f.meanHz - b.meanHz)
          : NaN;

      if (Number.isFinite(angleDeg)) setAngles.push(angleDeg);
      if (Number.isFinite(b.meanHd)) bsHds.push(b.meanHd);
      if (Number.isFinite(f.meanHd)) fsHds.push(f.meanHd);

      if (b.twoCSec !== null) {
        has2C = true;
        max2CSec = Math.max(max2CSec, Math.abs(b.twoCSec));
      }
      if (f.twoCSec !== null) {
        has2C = true;
        max2CSec = Math.max(max2CSec, Math.abs(f.twoCSec));
      }

      const setMode = b.mode === 'FL+FR' && f.mode === 'FL+FR' ? 'FL+FR' : 'FL';
      if (setMode === 'FL+FR') flFrCount++;
      else singleFaceCount++;

      sets.push({
        setNo: i + 1,
        mode: setMode,
        bsMeanHz: b.meanHz,
        fsMeanHz: f.meanHz,
        bs2CSec: b.twoCSec,
        fs2CSec: f.twoCSec,
        angleDeg,
        bsHd: b.meanHd,
        fsHd: f.meanHd
      });
    }

    // Collect any remaining HD readings even if one target had more distance shots
    if (!bsHds.length) {
      bsObs.forEach((o) => Number.isFinite(o.hd) && o.hd > 0 && bsHds.push(o.hd));
    }
    if (!fsHds.length) {
      fsObs.forEach((o) => Number.isFinite(o.hd) && o.hd > 0 && fsHds.push(o.hd));
    }

    const meanAngleDeg = meanAnglesDeg(setAngles);
    let setSpreadSec = 0;
    if (setAngles.length >= 2 && Number.isFinite(meanAngleDeg)) {
      const diffs = setAngles.map((a) => wrapSigned180(a - meanAngleDeg) * 3600);
      setSpreadSec = Math.max(...diffs) - Math.min(...diffs);
    }

    const meanDistBS = bsHds.length ? bsHds.reduce((a, b) => a + b, 0) / bsHds.length : null;
    const meanDistFS = fsHds.length ? fsHds.reduce((a, b) => a + b, 0) / fsHds.length : null;

    let methodLabel = '无有效观测';
    if (sets.length > 0) {
      if (flFrCount === sets.length) {
        methodLabel = sets.length === 1 ? '1 测回 (FL+FR)' : `${sets.length} 测回 (FL+FR)`;
      } else if (singleFaceCount === sets.length) {
        methodLabel = sets.length === 1 ? '单盘 (FL)' : `${sets.length} 套单盘 (FL)`;
      } else {
        methodLabel = `${sets.length} 测回 (混合)`;
      }
    }

    const sideShots = targetNames.filter((t) => t !== bs && t !== fs);

    return {
      blockId: block.id,
      station: block.station,
      targets: targetNames,
      bs,
      fs,
      sideShots,
      methodLabel,
      setCount: sets.length,
      sets,
      meanAngleDeg,
      meanDistBS,
      meanDistFS,
      has2C,
      max2CSec: has2C ? max2CSec : null,
      setSpreadSec: sets.length >= 2 ? setSpreadSec : null
    };
  }

  /**
   * Automatically choose BS and FS for each station block in a traverse chain,
   * reduce all stations, and merge reciprocal leg distances (forward FS + backward BS).
   */
  function buildTraverseFromGsi(gsiResult, overrides = {}) {
    if (!gsiResult || !gsiResult.valid) {
      return { valid: false, error: gsiResult ? gsiResult.error : '无效的 GSI 数据', stations: [] };
    }

    const blocks = gsiResult.stationBlocks;
    const reduced = blocks.map((blk, i) => {
      const ov = overrides[blk.id] || {};
      const prevStn = i > 0 ? blocks[i - 1].station : null;
      const nextStn = i < blocks.length - 1 ? blocks[i + 1].station : null;

      // Auto-guess BS/FS from chain neighbors when not overridden
      const targets = [];
      for (const o of blk.observations) {
        if (!targets.includes(o.target)) targets.push(o.target);
      }

      let autoBs = ov.bs;
      let autoFs = ov.fs;
      if (!autoBs) {
        if (prevStn && targets.includes(prevStn)) autoBs = prevStn;
        else autoBs = targets[0] || '';
      }
      if (!autoFs) {
        if (nextStn && targets.includes(nextStn) && nextStn !== autoBs) autoFs = nextStn;
        else autoFs = targets.find((t) => t !== autoBs) || '';
      }

      return reduceStationBlock(blk, autoBs, autoFs);
    });

    // Compute reciprocal leg distance between station i (i -> fs) and station i+1 (station' -> bs')
    for (let i = 0; i < reduced.length; i++) {
      const cur = reduced[i];
      const next = reduced[i + 1];
      let forwardHd = cur.meanDistFS;
      let backwardHd = null;

      if (next && next.station === cur.fs && next.bs === cur.station && Number.isFinite(next.meanDistBS)) {
        backwardHd = next.meanDistBS;
      } else if (
        i === reduced.length - 1 &&
        reduced.length >= 2 &&
        cur.fs === reduced[0].station &&
        reduced[0].bs === cur.station &&
        Number.isFinite(reduced[0].meanDistBS)
      ) {
        // Loop wrap-around reciprocal check
        backwardHd = reduced[0].meanDistBS;
      }

      if (Number.isFinite(forwardHd) && Number.isFinite(backwardHd)) {
        cur.legDist = (forwardHd + backwardHd) / 2;
        cur.recipDiffMm = (forwardHd - backwardHd) * 1000;
        cur.distSource = '往返平均';
      } else if (Number.isFinite(forwardHd)) {
        cur.legDist = forwardHd;
        cur.recipDiffMm = null;
        cur.distSource = '单向平距';
      } else if (Number.isFinite(backwardHd)) {
        cur.legDist = backwardHd;
        cur.recipDiffMm = null;
        cur.distSource = '返测平距';
      } else {
        cur.legDist = null;
        cur.recipDiffMm = null;
        cur.distSource = '无测距';
      }
    }

    return {
      valid: true,
      format: gsiResult.format,
      stations: reduced,
      knownCoords: gsiResult.knownCoords
    };
  }

  global.LeicaGsi = {
    parseGsiLine,
    parseGsiText,
    reduceStationBlock,
    buildTraverseFromGsi,
    decodeGsiAngle,
    decodeGsiMeters,
    cleanPointId
  };
})(typeof window !== 'undefined' ? window : globalThis);
