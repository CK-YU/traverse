/**
 * Traverse Pro - Leica Total Station GSI-8 / GSI-16 Parser & Multi-Set Reduction Engine
 * Pure JavaScript, zero dependencies.
 *
 * Supports:
 * - Leica TS10 / FlexLine / Captivate GSI-8 (16-char words) and GSI-16 (*-prefixed, 24-char words)
 * - Official Leica GSI unit codes:
 *     Angles: 0/2 = 400g gon, 3 = 360° decimal, 4 = 360° sexagesimal DMS, 5 = 6400 mil
 *     Distances/Coords: 0 = mm, 1 = 0.001 ft, 6 = 0.1 mm, 7 = 0.0001 ft, 8 = 0.01 mm
 * - Job header parsing (WI 41=30 -> job name, date, time, instrument model e.g. "TS10 I 1")
 * - TS10 WI 71 code/point-name resolution & sequential WI 11 -> WI 71 reverse lookup for WI 42/45 setups
 * - Signless WI 88 HI fallback (e.g. "88..00000001535") & WI 43 HI fallback
 * - Automatic detection of WI 84/85/86 belonging to backsight (WI 45) vs occupied station (WI 42)
 * - Automatic detection & filtering of initial setup backsight orientation-check shots
 * - Automatic Face I (FL) / Face II (FR) detection from Vertical Angle (WI 22) or 180° Hz pairing
 * - Flexible surveying methods: Single Face (FL), 1 Set (FL+FR), Multi-Set (N × FL+FR)
 * - 2C calculation, set-to-set spread check, HD spread, reciprocal leg distance averaging, and trig ΔH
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
    const stripped = s.replace(/^0+/, '');
    if (!stripped) return '0';
    if (stripped.startsWith('.')) return `0${stripped}`;
    return stripped;
  }

  /**
   * Decode Leica GSI angle data field into decimal degrees according to official Leica WI unit code (info[3]):
   *  0 = 400g gon (0.0001 gon)
   *  2 = 400g gon (0.0001 gon / higher precision in GSI-16)
   *  3 = 360° decimal degrees (0.0001 deg)
   *  4 = 360° sexagesimal DMS (DDDMMSS.t in GSI-8, or higher precision in GSI-16)
   *  5 = 6400 mil (0.0001 mil)
   */
  function decodeGsiAngle(sign, rawData, unitCode) {
    const num = Number(rawData);
    if (!Number.isFinite(num)) return NaN;
    const sgn = sign === '-' ? -1 : 1;
    const absVal = Math.abs(num);

    if (unitCode === '4' || unitCode === '.' || !unitCode) {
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

    if (unitCode === '0' || unitCode === '2') {
      let scale = 1e4;
      while (absVal / scale >= 400 && scale <= 1e7) scale *= 10;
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
   * Tokenize a GSI line while keeping free-text words with internal spaces (e.g. "47....+TS10 I 1") intact.
   */
  function tokenizeGsiBody(body) {
    const rawParts = body.split(/\s+/).filter(Boolean);
    const tokens = [];
    const wordStartRe = /^(\d{2})([^\s+-]{4})([+-]|(?=\d{6,}$))/;

    for (const part of rawParts) {
      if (wordStartRe.test(part)) {
        tokens.push(part);
      } else if (tokens.length > 0) {
        // Continuation of previous alphanumeric/free-text GSI word (e.g. "TS10" + "I" + "1")
        tokens[tokens.length - 1] += ` ${part}`;
      }
    }
    return tokens;
  }

  /**
   * Parse a single GSI line into a structured record.
   */
  function parseGsiLine(rawLine, lineNo = 0) {
    const trimmed = String(rawLine || '').trim();
    if (!trimmed) return null;
    const isGsi16 = trimmed.startsWith('*');
    const body = isGsi16 ? trimmed.slice(1).trim() : trimmed;
    const tokens = tokenizeGsiBody(body);
    const words = {};

    for (const tok of tokens) {
      let m = tok.match(/^(\d{2})([^\s+-]{4})([+-])(.+)$/);
      let sign = '+';
      let data = '';
      if (m) {
        sign = m[3];
        data = m[4];
      } else {
        // Fallback for signless numeric words emitted by some Leica TS10 templates (e.g. "88..00000001535")
        m = tok.match(/^(\d{2})([^\s+-]{4})(\d{6,})$/);
        if (!m) continue;
        sign = '+';
        data = m[3];
      }
      const wi = m[1];
      const info = m[2];
      const unitCode = info[3] || '.';
      words[wi] = { wi, info, sign, data, unitCode, raw: tok };
    }

    if (Object.keys(words).length === 0) return null;

    const code71Raw = words['71'] ? cleanPointId(words['71'].data) : '';
    const record = {
      lineNo,
      format: isGsi16 ? 'GSI-16' : 'GSI-8',
      words,
      pointId: words['11'] ? cleanPointId(words['11'].data) : '',
      code71: code71Raw && code71Raw !== '0' ? code71Raw : '',
      code41: words['41'] ? cleanPointId(words['41'].data) : '',
      info42: words['42'] ? cleanPointId(words['42'].data) : '',
      info43: words['43'] ? cleanPointId(words['43'].data) : '',
      info44: words['44'] ? cleanPointId(words['44'].data) : '',
      info45: words['45'] ? cleanPointId(words['45'].data) : '',
      info46: words['46'] ? cleanPointId(words['46'].data) : '',
      info47: words['47'] ? String(words['47'].data).trim() : '',
      time19: words['19'] ? String(words['19'].data).trim() : '',
      ppm51: words['51'] ? String(words['51'].data).trim() : '',
      hzDeg: words['21'] ? decodeGsiAngle(words['21'].sign, words['21'].data, words['21'].unitCode) : null,
      vDeg: words['22'] ? decodeGsiAngle(words['22'].sign, words['22'].data, words['22'].unitCode) : null,
      sd: words['31'] ? decodeGsiMeters(words['31'].sign, words['31'].data, words['31'].unitCode) : null,
      hd: words['32'] ? decodeGsiMeters(words['32'].sign, words['32'].data, words['32'].unitCode) : null,
      dh: words['33'] ? decodeGsiMeters(words['33'].sign, words['33'].data, words['33'].unitCode) : null,
      targetE: words['81'] ? decodeGsiMeters(words['81'].sign, words['81'].data, words['81'].unitCode) : null,
      targetN: words['82'] ? decodeGsiMeters(words['82'].sign, words['82'].data, words['82'].unitCode) : null,
      targetZ: words['83'] ? decodeGsiMeters(words['83'].sign, words['83'].data, words['83'].unitCode) : null,
      targetE_len: words['81'] ? words['81'].data.length : 0,
      targetN_len: words['82'] ? words['82'].data.length : 0,
      stnE: words['84'] ? decodeGsiMeters(words['84'].sign, words['84'].data, words['84'].unitCode) : null,
      stnN: words['85'] ? decodeGsiMeters(words['85'].sign, words['85'].data, words['85'].unitCode) : null,
      stnZ: words['86'] ? decodeGsiMeters(words['86'].sign, words['86'].data, words['86'].unitCode) : null,
      stnE_len: words['84'] ? words['84'].data.length : 0,
      stnN_len: words['85'] ? words['85'].data.length : 0,
      hr: words['87'] ? decodeGsiMeters(words['87'].sign, words['87'].data, words['87'].unitCode) : null,
      hi: words['88'] ? decodeGsiMeters(words['88'].sign, words['88'].data, words['88'].unitCode) : null
    };

    // Derive horizontal distance and vertical component from slope distance & zenith angle
    if (Number.isFinite(record.sd) && Number.isFinite(record.vDeg)) {
      const vRad = record.vDeg * DEG2RAD;
      if (!Number.isFinite(record.hd)) {
        record.hd = Math.abs(record.sd * Math.sin(vRad));
      }
      // Zenith angle V: FL (0..180) and FR (180..360) both satisfy cos(360-V) === cos(V)
      record.dv = record.sd * Math.cos(vRad);
    } else {
      record.dv = Number.isFinite(record.dh) ? record.dh : null;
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

  function isJobHeaderCode41(code) {
    return String(code || '') === '30';
  }

  function matchesTruncatedCoord(fullVal, obsVal) {
    if (!Number.isFinite(fullVal) || !Number.isFinite(obsVal)) return false;
    if (Math.abs(fullVal - obsVal) < 1.0) return true;
    // Check 8-digit GSI-8 truncation (modulo 100,000 m, e.g. 843230.480 vs 43230.475)
    const modFull = ((fullVal % 100000) + 100000) % 100000;
    const modObs = ((obsVal % 100000) + 100000) % 100000;
    return Math.abs(modFull - modObs) < 1.0;
  }

  /**
   * Parse entire Leica GSI file text into station blocks, metadata, and extracted known coordinates.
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
        error: '未解析出有效的 Leica GSI 记录，请确认文件内容包含标准 GSI-8 或 GSI-16 词段（如 11....+ / 21....+ / 31....+ / 32....+）。',
        meta: {},
        stationBlocks: [],
        knownCoords: []
      };
    }

    const meta = {
      jobName: '',
      date: '',
      time: '',
      instrument: ''
    };
    const idToCode = new Map();
    const stationBlocks = [];
    const knownCoordsMap = new Map();
    let currentBlock = null;
    let pendingStationCode = false;

    const resolveName = (rawId) => {
      if (!rawId) return '';
      return idToCode.get(rawId) || rawId;
    };

    const startBlock = (rawStnName, rec) => {
      const resolvedName = resolveName(rawStnName) || `STN-${stationBlocks.length + 1}`;
      const rawBsName = rec.info45 || '';
      const resolvedBs = resolveName(rawBsName);

      // Instrument height: prefer explicit numeric WI 43 (mm) on TS10 setup blocks, else WI 88 (m)
      let hiVal = null;
      if (rec.code41 && rec.info43 && /^\d+$/.test(rec.info43)) {
        const hi43 = Number(rec.info43) / 1000;
        if (hi43 > 0 && hi43 < 10) hiVal = hi43;
      }
      if (!Number.isFinite(hiVal) && Number.isFinite(rec.hi)) {
        hiVal = rec.hi;
      }

      let bsHrVal = null;
      if (rec.code41 && rec.info44 && /^\d+$/.test(rec.info44)) {
        const hr44 = Number(rec.info44) / 1000;
        if (hr44 > 0 && hr44 < 10) bsHrVal = hr44;
      }

      const headerCoord =
        Number.isFinite(rec.stnE) && Number.isFinite(rec.stnN)
          ? { e: rec.stnE, n: rec.stnN, z: Number.isFinite(rec.stnZ) ? rec.stnZ : null }
          : null;

      // If current block has same station and no observations yet, merge metadata into it
      if (currentBlock && currentBlock.station === resolvedName && currentBlock.observations.length === 0) {
        if (headerCoord) currentBlock.headerCoord = headerCoord;
        if (Number.isFinite(hiVal)) currentBlock.hi = hiVal;
        if (Number.isFinite(bsHrVal)) currentBlock.bsHr = bsHrVal;
        if (resolvedBs) {
          currentBlock.rawBs = rawBsName;
          currentBlock.headerBs = resolvedBs;
        }
        return;
      }

      currentBlock = {
        id: `blk_${stationBlocks.length + 1}`,
        station: resolvedName,
        rawStation: rawStnName || resolvedName,
        rawBs: rawBsName,
        headerBs: resolvedBs,
        lineNo: rec.lineNo,
        hi: Number.isFinite(hiVal) ? hiVal : null,
        hi88: Number.isFinite(rec.hi) ? rec.hi : null,
        bsHr: Number.isFinite(bsHrVal) ? bsHrVal : null,
        headerCoord,
        stnCoord: headerCoord,
        bsCoord: null,
        observations: []
      };
      stationBlocks.push(currentBlock);
    };

    for (const rec of records) {
      const hasObsAngle = Number.isFinite(rec.hzDeg);
      const hasStnWords = Number.isFinite(rec.stnE) || Number.isFinite(rec.stnN) || Number.isFinite(rec.hi);

      // Case 0: Job header block (WI 41 = 30)
      if (rec.code41 && isJobHeaderCode41(rec.code41) && !hasObsAngle) {
        if (rec.info42) meta.jobName = rec.info42;
        if (rec.info44 && rec.info44.length === 8) {
          meta.date = `${rec.info44.slice(0, 2)}/${rec.info44.slice(2, 4)}/${rec.info44.slice(4, 8)}`;
        }
        if (rec.info45 && rec.info45.length >= 3) {
          const tPad = rec.info45.padStart(4, '0');
          meta.time = `${tPad.slice(0, 2)}:${tPad.slice(2, 4)}`;
        }
        if (rec.info47) meta.instrument = rec.info47;
        continue;
      }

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
        const rawStn = rec.pointId || rec.info42 || `STN-${stationBlocks.length + 1}`;
        startBlock(rawStn, rec);
        pendingStationCode = false;
        if (rec.pointId && Number.isFinite(rec.stnE) && Number.isFinite(rec.stnN)) {
          const stnResolved = resolveName(rec.pointId);
          knownCoordsMap.set(stnResolved, {
            name: stnResolved,
            e: rec.stnE,
            n: rec.stnN,
            z: Number.isFinite(rec.stnZ) ? rec.stnZ : null,
            source: 'GSI-84/85'
          });
        }
        continue;
      }

      // Case 3: Pure coordinate-only record (81/82 without angles/distances)
      if (!hasObsAngle && !Number.isFinite(rec.hd) && !Number.isFinite(rec.sd)) {
        const coordName = rec.code71 || rec.pointId;
        if (coordName && Number.isFinite(rec.targetE) && Number.isFinite(rec.targetN)) {
          knownCoordsMap.set(coordName, {
            name: coordName,
            e: rec.targetE,
            n: rec.targetN,
            z: Number.isFinite(rec.targetZ) ? rec.targetZ : null,
            source: 'GSI-81/82'
          });
        }
        continue;
      }

      // Case 4: Observation line (contains Hz angle or distance)
      if (!currentBlock) {
        startBlock('STN-1', rec);
      }

      // Update WI 11 -> WI 71 code lookup map
      if (rec.pointId && rec.code71) {
        idToCode.set(rec.pointId, rec.code71);
      }
      const targetName = rec.code71 || resolveName(rec.pointId) || `PT-${currentBlock.observations.length + 1}`;

      if (Number.isFinite(rec.stnE) && Number.isFinite(rec.stnN) && !currentBlock.headerCoord) {
        currentBlock.headerCoord = { e: rec.stnE, n: rec.stnN, z: Number.isFinite(rec.stnZ) ? rec.stnZ : null };
        currentBlock.stnCoord = currentBlock.headerCoord;
      }

      currentBlock.observations.push({
        lineNo: rec.lineNo,
        rawPointId: rec.pointId,
        code71: rec.code71,
        target: targetName,
        hzDeg: rec.hzDeg,
        vDeg: rec.vDeg,
        hd: Number.isFinite(rec.hd) ? rec.hd : null,
        sd: Number.isFinite(rec.sd) ? rec.sd : null,
        dv: Number.isFinite(rec.dv) ? rec.dv : null,
        dh: Number.isFinite(rec.dh) ? rec.dh : null,
        face: rec.face, // 'FL' | 'FR' | null
        hr: rec.hr,
        targetE: rec.targetE,
        targetN: rec.targetN,
        targetZ: rec.targetZ,
        time19: rec.time19,
        isOrientationCheck: false
      });
    }

    const nonEmptyBlocks = stationBlocks.filter((b) => b.observations.length > 0);
    if (nonEmptyBlocks.length === 0) {
      return {
        valid: false,
        error: 'GSI 文件中未找到包含水平角 (WI 21) 或斜距/平距 (WI 31/32) 的测站观测记录。',
        meta,
        stationBlocks: [],
        knownCoords: Array.from(knownCoordsMap.values())
      };
    }

    // Post-process each block:
    // 1. Infer missing faces from ~180° Hz jump
    // 2. Smart orientation-check detection (handles both True-Bearing setup check & direct observation habits)
    // 3. Determine whether header WI 84/85/86 belongs to BS (TS10 template) or occupied station
    let orientationCheckCount = 0;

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

      // Smart TS10 True-Bearing orientation-check detection:
      // Handles both:
      //   - Surveyors who shoot an initial backsight orientation check (e.g. 1 check FL + 2FL + 2FR -> auto-filter check shot, keeping exact 2FL+2FR)
      //   - Surveyors who observe directly without orientation check (e.g. 2FL + 2FR -> restFl !== restFr -> keep all shots untouched)
      // Also supports full vs abbreviated point names (e.g. WI 45="C7N35" vs WI 11="N35" with WI 71=0).
      const firstObs = blk.observations[0];
      if (firstObs && firstObs.face !== 'FR') {
        const sameTarget = blk.observations.filter((o) => samePointAlias(o.target, firstObs.target));
        const restFl = sameTarget.slice(1).filter((o) => o.face !== 'FR').length;
        const restFr = sameTarget.slice(1).filter((o) => o.face === 'FR').length;
        const rawIdMatchesBs = Boolean(
          blk.rawBs &&
            firstObs.rawPointId &&
            (firstObs.rawPointId === blk.rawBs || samePointAlias(firstObs.rawPointId, blk.rawBs))
        );
        const isZeroCodeCheck = !firstObs.code71 && sameTarget.slice(1).some((o) => Boolean(o.code71));
        const hasFollowingFl = sameTarget.length >= 3 && sameTarget[1].face !== 'FR';

        if ((rawIdMatchesBs || isZeroCodeCheck) && hasFollowingFl && restFl > 0 && restFr > 0 && restFl === restFr) {
          firstObs.isOrientationCheck = true;
          orientationCheckCount++;
        }
      }

      // Determine whether headerCoord (WI 84/85/86) belongs to headerBs (TS10 template) or to the station itself
      if (blk.headerCoord) {
        let isBsCoord = false;
        if (blk.headerBs) {
          const bsObsWithCoord = blk.observations.find(
            (o) =>
              samePointAlias(o.target, blk.headerBs) &&
              Number.isFinite(o.targetE) &&
              Number.isFinite(o.targetN)
          );
          if (
            bsObsWithCoord &&
            matchesTruncatedCoord(blk.headerCoord.e, bsObsWithCoord.targetE) &&
            matchesTruncatedCoord(blk.headerCoord.n, bsObsWithCoord.targetN)
          ) {
            isBsCoord = true;
          }
        }

        if (isBsCoord) {
          blk.bsCoord = blk.headerCoord;
          blk.stnCoord = null;
          knownCoordsMap.set(blk.headerBs, {
            name: blk.headerBs,
            e: blk.headerCoord.e,
            n: blk.headerCoord.n,
            z: blk.headerCoord.z,
            source: 'GSI-84/85 (BS)'
          });
        } else {
          blk.stnCoord = blk.headerCoord;
          knownCoordsMap.set(blk.station, {
            name: blk.station,
            e: blk.headerCoord.e,
            n: blk.headerCoord.n,
            z: blk.headerCoord.z,
            source: 'GSI-84/85'
          });
        }
      }
    }

    // Populate any non-truncated target coordinates (WI 81/82) only when no 9-digit truncation exists
    const hasLargeFullCoord = Array.from(knownCoordsMap.values()).some((c) => c.e >= 100000 || c.n >= 100000);
    for (const blk of nonEmptyBlocks) {
      for (const obs of blk.observations) {
        if (!Number.isFinite(obs.targetE) || !Number.isFinite(obs.targetN)) continue;
        if (knownCoordsMap.has(obs.target)) continue;
        if (hasLargeFullCoord && obs.targetE < 100000 && obs.targetN < 100000) continue;
        knownCoordsMap.set(obs.target, {
          name: obs.target,
          e: obs.targetE,
          n: obs.targetN,
          z: Number.isFinite(obs.targetZ) ? obs.targetZ : null,
          source: 'GSI-81/82'
        });
      }
    }

    // Backfill blk.stnCoord from knownCoordsMap (including suffix alias match)
    for (const blk of nonEmptyBlocks) {
      if (!blk.stnCoord) {
        const c =
          knownCoordsMap.get(blk.station) ||
          Array.from(knownCoordsMap.values()).find((x) => samePointAlias(x.name, blk.station));
        if (c) blk.stnCoord = { e: c.e, n: c.n, z: c.z };
      }
    }

    // Merge consecutive station blocks belonging to the same physical station
    // (e.g. Main Traverse: 1 manual setup establishing names/HI/HR followed by 3 robotic ATR sets without moving the instrument).
    // Orientation checks and faces were already resolved per raw block above.
    const mergedBlocks = [];
    let mergedStationBlockCount = 0;
    for (const blk of nonEmptyBlocks) {
      const prev = mergedBlocks.length ? mergedBlocks[mergedBlocks.length - 1] : null;
      if (prev && samePointAlias(prev.station, blk.station)) {
        const prevTargets = [];
        for (const o of prev.observations) {
          if (o.target && !prevTargets.includes(o.target)) prevTargets.push(o.target);
        }
        for (const o of blk.observations) {
          const canonical = prevTargets.find((t) => samePointAlias(t, o.target));
          if (canonical) {
            o.target = canonical;
          } else if (o.target) {
            prevTargets.push(o.target);
          }
          prev.observations.push(o);
        }
        if (!Number.isFinite(prev.hi) && Number.isFinite(blk.hi)) prev.hi = blk.hi;
        if (!prev.stnCoord && blk.stnCoord) prev.stnCoord = blk.stnCoord;
        prev.mergedSetupCount = (prev.mergedSetupCount || 1) + 1;
        mergedStationBlockCount++;
      } else {
        blk.mergedSetupCount = 1;
        mergedBlocks.push(blk);
      }
    }

    return {
      valid: true,
      format: gsi16Count >= gsi8Count ? 'GSI-16' : 'GSI-8',
      meta,
      orientationCheckCount,
      mergedStationBlockCount,
      totalLines: records.length,
      stationBlocks: mergedBlocks,
      knownCoords: Array.from(knownCoordsMap.values())
    };
  }

  /**
   * Check whether two point IDs refer to the same physical station (exact or abbreviated suffix, e.g. "C7N35" <-> "N35").
   */
  function samePointAlias(a, b) {
    const sa = String(a || '').trim().toUpperCase();
    const sb = String(b || '').trim().toUpperCase();
    if (!sa || !sb) return false;
    if (sa === sb) return true;
    const [shorter, longer] = sa.length <= sb.length ? [sa, sb] : [sb, sa];
    return shorter.length >= 3 && /[A-Z]/.test(shorter) && longer.endsWith(shorter);
  }

  /**
   * Pair FL and FR readings for a single target at a station into ordered rounds/sets.
   * When complete FL+FR pairs exist (e.g. 2FL+2FR), prefers complete FL+FR sets so any stray single-face
   * shot never skews the mean angle; falls back to single-face (FL-only) when no FR readings exist.
   */
  function pairTargetRounds(obsList, options = {}) {
    const excludeCheck = options.excludeOrientationCheck !== false;
    const active = excludeCheck ? obsList.filter((o) => !o.isOrientationCheck) : obsList;
    const flList = active.filter((o) => o.face !== 'FR');
    const frList = active.filter((o) => o.face === 'FR');

    const hasBothFaces = flList.length > 0 && frList.length > 0;
    const preferPaired = options.strictPairedWhenAvailable !== false;
    const count = hasBothFaces && preferPaired
      ? Math.min(flList.length, frList.length)
      : Math.max(flList.length, frList.length);
    const pairs = [];

    for (let i = 0; i < count; i++) {
      const fl = flList[i] || null;
      const fr = frList[i] || null;
      let meanHz = NaN;
      let twoCSec = null;
      let twoISec = null;
      let mode = 'FL';

      if (fl && fr && Number.isFinite(fl.hzDeg) && Number.isFinite(fr.hzDeg)) {
        const frReduced = normalizeDeg(fr.hzDeg + 180);
        const diffDeg = wrapSigned180(fl.hzDeg - frReduced); // 2C = FL - (FR ± 180°)
        twoCSec = diffDeg * 3600;
        meanHz = meanAnglesDeg([fl.hzDeg, frReduced]);
        mode = 'FL+FR';
        if (Number.isFinite(fl.vDeg) && Number.isFinite(fr.vDeg)) {
          twoISec = wrapSigned180(fl.vDeg + fr.vDeg - 360) * 3600;
        }
      } else if (fl && Number.isFinite(fl.hzDeg)) {
        meanHz = normalizeDeg(fl.hzDeg);
        mode = 'FL';
      } else if (fr && Number.isFinite(fr.hzDeg)) {
        meanHz = normalizeDeg(fr.hzDeg + 180);
        mode = 'FR';
      }

      const hds = [fl && fl.hd, fr && fr.hd].filter((v) => Number.isFinite(v) && v > 0);
      const meanHd = hds.length ? hds.reduce((a, b) => a + b, 0) / hds.length : null;

      const dvs = [fl && fl.dv, fr && fr.dv].filter((v) => Number.isFinite(v));
      const meanDv = dvs.length ? dvs.reduce((a, b) => a + b, 0) / dvs.length : null;
      const hrs = [fl && fl.hr, fr && fr.hr].filter((v) => Number.isFinite(v));
      const meanHr = hrs.length ? hrs.reduce((a, b) => a + b, 0) / hrs.length : null;

      pairs.push({
        setIndex: i + 1,
        fl,
        fr,
        mode,
        meanHz,
        twoCSec,
        twoISec,
        meanHd,
        meanDv,
        meanHr
      });
    }
    return pairs;
  }

  /**
   * Reduce all observations to a single target within a station block.
   */
  function reduceTargetInBlock(block, targetName, options = {}) {
    const allObs = block.observations.filter((o) => o.target === targetName);
    const excludeCheck = options.excludeOrientationCheck !== false;
    const activeObs = excludeCheck ? allObs.filter((o) => !o.isOrientationCheck) : allObs;
    const skippedCheckCount = allObs.length - activeObs.length;

    const pairs = pairTargetRounds(allObs, options);
    const hzVals = pairs.map((p) => p.meanHz).filter((v) => Number.isFinite(v));
    const hasCircleShift =
      hzVals.length >= 2 && hzVals.slice(1).some((v) => Math.abs(wrapSigned180(v - hzVals[0])) > 1.0);
    const meanHzDeg = hasCircleShift ? hzVals[0] : meanAnglesDeg(hzVals);

    // Use observations belonging to the active paired sets when FL+FR pairs exist
    const usedObs = pairs.length
      ? pairs.flatMap((p) => [p.fl, p.fr].filter(Boolean))
      : activeObs;
    const hds = usedObs.map((o) => o.hd).filter((v) => Number.isFinite(v) && v > 0);
    const meanHd = hds.length ? hds.reduce((a, b) => a + b, 0) / hds.length : null;
    const hdSpreadMm = hds.length >= 2 ? (Math.max(...hds) - Math.min(...hds)) * 1000 : 0;

    // Trig elevation difference ΔH = meanDv + HI - HR (paired FL+FR cancels vertical index error 2i)
    let meanDh = null;
    if (Number.isFinite(block.hi)) {
      const pairDhs = pairs
        .filter((p) => Number.isFinite(p.meanDv) && Number.isFinite(p.meanHr))
        .map((p) => p.meanDv + block.hi - p.meanHr);
      if (pairDhs.length) {
        meanDh = pairDhs.reduce((a, b) => a + b, 0) / pairDhs.length;
      }
    }

    const twoCs = pairs.map((p) => p.twoCSec).filter((v) => v !== null && Number.isFinite(v));
    const max2CSec = twoCs.length ? Math.max(...twoCs.map((v) => Math.abs(v))) : null;

    return {
      target: targetName,
      obsCount: usedObs.length,
      flCount: usedObs.filter((o) => o.face !== 'FR').length,
      frCount: usedObs.filter((o) => o.face === 'FR').length,
      skippedCheckCount,
      hasCircleShift,
      pairs,
      meanHzDeg,
      meanHd,
      hdSpreadMm,
      meanDh,
      max2CSec
    };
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

    const bsReduced = reduceTargetInBlock(block, bs);
    const fsReduced = reduceTargetInBlock(block, fs);

    const bsPairs = bsReduced.pairs;
    const fsPairs = fsReduced.pairs;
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

    const meanAngleDeg = meanAnglesDeg(setAngles);
    let setSpreadSec = 0;
    if (setAngles.length >= 2 && Number.isFinite(meanAngleDeg)) {
      const diffs = setAngles.map((a) => wrapSigned180(a - meanAngleDeg) * 3600);
      setSpreadSec = Math.max(...diffs) - Math.min(...diffs);
    }

    const hasCircleShift = Boolean(bsReduced.hasCircleShift || fsReduced.hasCircleShift);
    let bsMeanHzDeg = bsReduced.meanHzDeg;
    let fsMeanHzDeg = fsReduced.meanHzDeg;
    if (hasCircleShift && bsPairs.length && Number.isFinite(bsPairs[0].meanHz) && Number.isFinite(meanAngleDeg)) {
      bsMeanHzDeg = bsPairs[0].meanHz;
      fsMeanHzDeg = normalizeDeg(bsMeanHzDeg + meanAngleDeg);
    }

    const meanDistBS = bsReduced.meanHd;
    const meanDistFS = fsReduced.meanHd;
    const maxHdSpreadMm = Math.max(bsReduced.hdSpreadMm || 0, fsReduced.hdSpreadMm || 0);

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
      hi: block.hi,
      mergedSetupCount: block.mergedSetupCount || 1,
      hasCircleShift,
      targets: targetNames,
      bs,
      fs,
      sideShots,
      methodLabel,
      setCount: sets.length,
      flFrSetCount: flFrCount,
      sets,
      meanAngleDeg,
      bsMeanHzDeg,
      fsMeanHzDeg,
      meanDistBS,
      meanDistFS,
      bsHdSpreadMm: bsReduced.hdSpreadMm,
      fsHdSpreadMm: fsReduced.hdSpreadMm,
      maxHdSpreadMm,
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
    const findTargetMatch = (targets, candidate) => {
      if (!candidate) return '';
      if (targets.includes(candidate)) return candidate;
      return targets.find((t) => samePointAlias(t, candidate)) || '';
    };

    const reduced = blocks.map((blk, i) => {
      const ov = overrides[blk.id] || {};
      const prevStn = i > 0 ? blocks[i - 1].station : null;
      const nextStn = i < blocks.length - 1 ? blocks[i + 1].station : null;

      const targets = [];
      for (const o of blk.observations) {
        if (!targets.includes(o.target)) targets.push(o.target);
      }

      let autoBs = ov.bs;
      let autoFs = ov.fs;
      if (!autoBs) {
        autoBs =
          findTargetMatch(targets, prevStn) ||
          findTargetMatch(targets, blk.headerBs) ||
          targets[0] ||
          '';
      }
      if (!autoFs) {
        const nextHit = findTargetMatch(targets, nextStn);
        if (nextHit && nextHit !== autoBs) autoFs = nextHit;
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

      if (
        next &&
        samePointAlias(next.station, cur.fs) &&
        samePointAlias(next.bs, cur.station) &&
        Number.isFinite(next.meanDistBS)
      ) {
        backwardHd = next.meanDistBS;
      } else if (
        i === reduced.length - 1 &&
        reduced.length >= 2 &&
        samePointAlias(cur.fs, reduced[0].station) &&
        samePointAlias(reduced[0].bs, cur.station) &&
        Number.isFinite(reduced[0].meanDistBS)
      ) {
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
      meta: gsiResult.meta || {},
      orientationCheckCount: gsiResult.orientationCheckCount || 0,
      stations: reduced,
      knownCoords: gsiResult.knownCoords
    };
  }

  global.LeicaGsi = {
    parseGsiLine,
    parseGsiText,
    samePointAlias,
    pairTargetRounds,
    reduceTargetInBlock,
    reduceStationBlock,
    buildTraverseFromGsi,
    decodeGsiAngle,
    decodeGsiMeters,
    cleanPointId
  };
})(typeof window !== 'undefined' ? window : globalThis);
