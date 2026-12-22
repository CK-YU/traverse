/**
 * Traverse Pro - Main UI Controller
 */
(function () {
  'use strict';

  const B = window.BowditchEngine;
  const G = window.LeicaGsi;
  const D = window.TraverseDiagram;

  const $ = (id) => document.getElementById(id);

  let mode = 'link'; // 'link' | 'loop'
  let gsiParsed = null;
  let stationOverrides = {};
  let expandedRows = new Set();
  let rows = []; // editable station setup rows feeding BowditchEngine
  let lastResult = null;
  let toastTimer = null;
  let waitingSW = null;

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(msg, ms = 2200) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  function numVal(id) {
    const raw = String($(id).value ?? '').replace(/,/g, '').trim();
    if (raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : NaN;
  }

  function coordDec() {
    return Number($('coord-decimals').value) || 3;
  }

  function readFileAutoEncoding(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const buf = reader.result;
          let txt = new TextDecoder('utf-8', { fatal: false }).decode(buf);
          if (txt.includes('\uFFFD')) {
            try { txt = new TextDecoder('gbk').decode(buf); } catch {}
          }
          resolve(txt);
        } catch (err) {
          reject(err);
        }
      };
      reader.onerror = () => reject(new Error('文件读取失败'));
      reader.readAsArrayBuffer(file);
    });
  }

  function triggerDownload(content, filename, mime = 'text/csv;charset=utf-8;') {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /* ==================== Built-in Sample Leica GSI Data ==================== */
  const SAMPLES = {
    // Sample 1: Closed Link Traverse (GSI-16, 2 Sets FL+FR per station)
    // Known Start: ST1(843000.000, 832000.000), Start RO: RO1(843000.000, 832100.000) -> Brg ST1->RO1 = 0°
    // Traverse: ST1 -> T1(843100, 832000) -> T2(843180, 832060) -> ST2(843260, 832040), Closing RO: RO2(843260, 832140) -> Brg ST2->RO2 = 0°
    // Small realistic field errors (+3" on angles, +3mm on legs) included to demonstrate Bowditch adjustment
    link2: {
      mode: 'link',
      text: [
        '*410001+0000000000000STN 42....+0000000000000ST1',
        '*110002+0000000000000ST1 84..10+0000000843000000 85..10+0000000832000000 88..10+0000000000001520',
        '*110003+0000000000000RO1 81..10+0000000843000000 82..10+0000000832100000',
        '*110004+0000000000000ST2 81..10+0000000843260000 82..10+0000000832040000',
        '*110005+0000000000000RO2 81..10+0000000843260000 82..10+0000000832140000',
        '*110006+0000000000000RO1 21.322+0000000000000000 22.322+0000000009000000 32..10+0000000000100000',
        '*110007+00000000000000T1 21.322+0000000009000020 22.322+0000000008955000 32..10+0000000000100002',
        '*110008+00000000000000T1 21.322+0000000027000050 22.322+0000000027005000 32..10+0000000000100004',
        '*110009+0000000000000RO1 21.322+0000000018000030 22.322+0000000027000000 32..10+0000000000100001',
        '*110010+0000000000000RO1 21.322+0000000009000000 22.322+0000000009000000 32..10+0000000000100000',
        '*110011+00000000000000T1 21.322+0000000018000030 22.322+0000000008955000 32..10+0000000000100003',
        '*110012+00000000000000T1 21.322+0000000000000040 22.322+0000000027005000 32..10+0000000000100001',
        '*110013+0000000000000RO1 21.322+0000000027000010 22.322+0000000027000000 32..10+0000000000099999',
        '*410014+0000000000000STN 42....+00000000000000T1',
        '*110015+0000000000000ST1 21.322+0000000000000000 22.322+0000000009005000 32..10+0000000000100000',
        '*110016+00000000000000T2 21.322+0000000014307500 22.322+0000000009010000 32..10+0000000000100004',
        '*110017+00000000000000T2 21.322+0000000032307540 22.322+0000000026950000 32..10+0000000000100002',
        '*110018+0000000000000ST1 21.322+0000000018000020 22.322+0000000026955000 32..10+0000000000100002',
        '*110019+0000000000000ST1 21.322+0000000009000000 22.322+0000000009005000 32..10+0000000000100001',
        '*110020+00000000000000T2 21.322+0000000023307510 22.322+0000000009010000 32..10+0000000000100003',
        '*110021+00000000000000T2 21.322+0000000005307530 22.322+0000000026950000 32..10+0000000000100005',
        '*110022+0000000000000ST1 21.322+0000000027000020 22.322+0000000026955000 32..10+0000000000099999',
        '*410023+0000000000000STN 42....+00000000000000T2',
        '*110024+00000000000000T1 21.322+0000000000000000 22.322+0000000008950000 32..10+0000000000100001',
        '*110025+0000000000000ST2 21.322+0000000023054250 22.322+0000000009000000 32..10+0000000000082464',
        '*110026+0000000000000ST2 21.322+0000000005054290 22.322+0000000027000000 32..10+0000000000082466',
        '*110027+00000000000000T1 21.322+0000000018000020 22.322+0000000027010000 32..10+0000000000100003',
        '*110028+00000000000000T1 21.322+0000000009000000 22.322+0000000008950000 32..10+0000000000100002',
        '*110029+0000000000000ST2 21.322+0000000032054260 22.322+0000000009000000 32..10+0000000000082465',
        '*110030+0000000000000ST2 21.322+0000000014054280 22.322+0000000027000000 32..10+0000000000082463',
        '*110031+00000000000000T1 21.322+0000000027000010 22.322+0000000027010000 32..10+0000000000100000',
        '*410032+0000000000000STN 42....+0000000000000ST2',
        '*110033+00000000000000T2 21.322+0000000000000000 22.322+0000000009000000 32..10+0000000000082462',
        '*110034+0000000000000RO2 21.322+0000000007557530 22.322+0000000009000000 32..10+0000000000100000',
        '*110035+0000000000000RO2 21.322+0000000025557570 22.322+0000000027000000 32..10+0000000000100000',
        '*110036+00000000000000T2 21.322+0000000018000020 22.322+0000000027000000 32..10+0000000000082460'
      ].join('\n')
    },

    // Sample 2: Closed Loop Traverse (GSI-8, 1 Set FL+FR per station)
    // Rectangle loop: CP1(843100, 832200) -> P1(843100, 832280) -> P2(843190, 832280) -> P3(843190, 832200) -> CP1
    // Start RO: RO_N(843100, 832300) (Due North, 0°)
    loop1: {
      mode: 'loop',
      text: [
        '110001+00000CP1 84..10+84310000 85..10+83220000 88..10+00001500',
        '110002+0000RO_N 81..10+84310000 82..10+83230000',
        '110003+0000RO_N 21.322+00000000 22.322+09000000 32..10+00100000',
        '110004+000000P1 21.322+00000020 22.322+09000000 32..10+00080002',
        '110005+000000P1 21.322+18000040 22.322+27000000 32..10+00080004',
        '110006+0000RO_N 21.322+18000010 22.322+27000000 32..10+00100000',
        '110007+000000P1',
        '110008+00000CP1 21.322+00000000 22.322+09000000 32..10+00080000',
        '110009+000000P2 21.322+27000030 22.322+09000000 32..10+00090003',
        '110010+000000P2 21.322+09000050 22.322+27000000 32..10+00090001',
        '110011+00000CP1 21.322+18000010 22.322+27000000 32..10+00080002',
        '110012+000000P2',
        '110013+000000P1 21.322+00000000 22.322+09000000 32..10+00090002',
        '110014+000000P3 21.322+27000020 22.322+09000000 32..10+00080001',
        '110015+000000P3 21.322+09000040 22.322+27000000 32..10+00079999',
        '110016+000000P1 21.322+18000010 22.322+27000000 32..10+00090000',
        '110017+000000P3',
        '110018+000000P2 21.322+00000000 22.322+09000000 32..10+00080000',
        '110019+00000CP1 21.322+27000030 22.322+09000000 32..10+00090004',
        '110020+00000CP1 21.322+09000050 22.322+27000000 32..10+00090002',
        '110021+000000P2 21.322+18000010 22.322+27000000 32..10+00080001',
        '110022+00000CP1',
        '110023+000000P3 21.322+00000000 22.322+09000000 32..10+00090001',
        '110024+0000RO_N 21.322+27000020 22.322+09000000 32..10+00100000',
        '110025+0000RO_N 21.322+09000040 22.322+27000000 32..10+00100000',
        '110026+000000P3 21.322+18000010 22.322+27000000 32..10+00090003'
      ].join('\n')
    },

    // Sample 3: Single-Face (FL only) Quick Closed Loop Traverse (GSI-8)
    // Triangle loop: A1(1000, 2000) -> B1(1060, 2000) -> C1(1030, 2051.962) -> A1
    singleFl: {
      mode: 'loop',
      text: [
        '110001+000000A1 84..10+01000000 85..10+02000000',
        '110002+000000RO 81..10+01000000 82..10+02100000',
        '110003+000000RO 21.322+00000000 22.322+09000000 32..10+00100000',
        '110004+000000B1 21.322+09000040 22.322+09000000 32..10+00060003',
        '110005+000000B1',
        '110006+000000A1 21.322+00000000 22.322+09000000 32..10+00060001',
        '110007+000000C1 21.322+06000050 22.322+09000000 32..10+00060002',
        '110008+000000C1',
        '110009+000000B1 21.322+00000000 22.322+09000000 32..10+00059998',
        '110010+000000A1 21.322+06000030 22.322+09000000 32..10+00060004',
        '110011+000000A1',
        '110012+000000C1 21.322+00000000 22.322+09000000 32..10+00060000',
        '110013+000000RO 21.322+33000030 22.322+09000000 32..10+00100000'
      ].join('\n')
    }
  };

  /* ==================== Mode & Control Point Sync ==================== */
  function setMode(nextMode) {
    mode = nextMode === 'loop' ? 'loop' : 'link';
    $('traverseModeGroup').querySelectorAll('.seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === mode);
    });
    const isLoop = mode === 'loop';
    $('closingControlTitle').textContent = isLoop
      ? '闭合控制（闭合导线自动闭合回起算站，可选闭合定向方位角）'
      : '闭合控制（End Known Station & Closing RO）';
    $('ctrl-end-e').disabled = isLoop;
    $('ctrl-end-n').disabled = isLoop;
    if (isLoop) {
      $('ctrl-end-e').value = $('ctrl-start-e').value;
      $('ctrl-end-n').value = $('ctrl-start-n').value;
    }
  }

  function autoCalcOrientationFromRO(isStart) {
    const sE = numVal(isStart ? 'ctrl-start-e' : 'ctrl-end-e');
    const sN = numVal(isStart ? 'ctrl-start-n' : 'ctrl-end-n');
    const rE = numVal(isStart ? 'ctrl-ro-start-e' : 'ctrl-ro-end-e');
    const rN = numVal(isStart ? 'ctrl-ro-start-n' : 'ctrl-ro-end-n');
    if (Number.isFinite(sE) && Number.isFinite(sN) && Number.isFinite(rE) && Number.isFinite(rN)) {
      const brg = B.bearingBetween({ e: sE, n: sN }, { e: rE, n: rN });
      if (Number.isFinite(brg)) {
        $(isStart ? 'ctrl-start-brg' : 'ctrl-end-brg').value = B.formatPackedDMS(brg, 1, true);
      }
    }
  }

  function autoFillControlsFromGsi(built) {
    if (!built || !built.stations.length) return;
    const coordByName = new Map();
    for (const c of built.knownCoords || []) {
      coordByName.set(c.name, c);
    }

    const first = built.stations[0];
    const last = built.stations[built.stations.length - 1];

    const startC = coordByName.get(first.station);
    const roStartC = coordByName.get(first.bs);
    const dec = coordDec();

    if (startC) {
      $('ctrl-start-e').value = startC.e.toFixed(dec);
      $('ctrl-start-n').value = startC.n.toFixed(dec);
    }
    if (roStartC) {
      $('ctrl-ro-start-e').value = roStartC.e.toFixed(dec);
      $('ctrl-ro-start-n').value = roStartC.n.toFixed(dec);
    }
    autoCalcOrientationFromRO(true);

    // Detect if last station is closing orientation only (its station is known OR equals start station in a loop)
    const lastIsClosing =
      (mode === 'loop' && last.station === first.station) ||
      (mode === 'link' && coordByName.has(last.station) && built.stations.length >= 3);

    rows = built.stations.map((st, idx) => ({
      blockId: st.blockId,
      station: st.station,
      bs: st.bs,
      fs: st.fs,
      targets: st.targets,
      methodLabel: st.methodLabel,
      sets: st.sets,
      max2CSec: st.max2CSec,
      setSpreadSec: st.setSpreadSec,
      angleDeg: st.meanAngleDeg,
      legDist: st.legDist,
      recipDiffMm: st.recipDiffMm,
      distSource: st.distSource,
      isClosingOrientation: idx === built.stations.length - 1 ? lastIsClosing : false
    }));

    if (mode === 'link') {
      const endStnName = lastIsClosing ? last.station : last.fs;
      const endC = coordByName.get(endStnName);
      const roEndC = lastIsClosing ? coordByName.get(last.fs) : null;
      if (endC) {
        $('ctrl-end-e').value = endC.e.toFixed(dec);
        $('ctrl-end-n').value = endC.n.toFixed(dec);
      }
      if (roEndC) {
        $('ctrl-ro-end-e').value = roEndC.e.toFixed(dec);
        $('ctrl-ro-end-n').value = roEndC.n.toFixed(dec);
        autoCalcOrientationFromRO(false);
      }
    } else {
      $('ctrl-end-e').value = $('ctrl-start-e').value;
      $('ctrl-end-n').value = $('ctrl-start-n').value;
      if (lastIsClosing && last.fs === first.bs) {
        $('ctrl-end-brg').value = $('ctrl-start-brg').value;
      }
    }
  }

  /* ==================== GSI Load & Station Table ==================== */
  function loadGsiText(text, forceMode = null) {
    const parsed = G.parseGsiText(text);
    if (!parsed.valid) {
      $('gsiSummaryBox').innerHTML = `<div class="notice err">${esc(parsed.error)}</div>`;
      showToast(parsed.error, 3200);
      return;
    }

    gsiParsed = parsed;
    stationOverrides = {};
    expandedRows.clear();

    const built = G.buildTraverseFromGsi(parsed, stationOverrides);
    // Auto-detect loop vs link when not forced
    if (forceMode) {
      setMode(forceMode);
    } else if (built.stations.length >= 3) {
      const firstStn = built.stations[0].station;
      const last = built.stations[built.stations.length - 1];
      const looksLoop = last.station === firstStn || last.fs === firstStn;
      setMode(looksLoop ? 'loop' : 'link');
    }

    autoFillControlsFromGsi(built);
    const methods = Array.from(new Set(built.stations.map((s) => s.methodLabel))).join(' / ');
    $('gsiSummaryBox').innerHTML = `
      <div class="notice ok">
        已解析 <b>${esc(parsed.format)}</b>（共 ${parsed.totalLines} 行 · <b>${built.stations.length}</b> 个测站 · 识别方式：<b>${esc(methods)}</b> · 自动提取内置坐标 <b>${parsed.knownCoords.length}</b> 个）
      </div>
    `;
    renderStationTable();
    runBowditch();
  }

  function rebuildFromOverrides() {
    if (!gsiParsed) return;
    const prevClosing = new Map(rows.map((r) => [r.blockId, r.isClosingOrientation]));
    const built = G.buildTraverseFromGsi(gsiParsed, stationOverrides);
    rows = built.stations.map((st) => ({
      blockId: st.blockId,
      station: st.station,
      bs: st.bs,
      fs: st.fs,
      targets: st.targets,
      methodLabel: st.methodLabel,
      sets: st.sets,
      max2CSec: st.max2CSec,
      setSpreadSec: st.setSpreadSec,
      angleDeg: st.meanAngleDeg,
      legDist: st.legDist,
      recipDiffMm: st.recipDiffMm,
      distSource: st.distSource,
      isClosingOrientation: prevClosing.get(st.blockId) || false
    }));
    renderStationTable();
    runBowditch();
  }

  function renderStationTable() {
    const tbody = $('stationTableBody');
    $('stationCountHint').textContent = rows.length ? `共 ${rows.length} 个测站（点击「明细」查看每测回盘左/盘右与 2C）` : '尚未导入测站';

    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="11" style="text-align:center; color:var(--text-muted); padding:14px;">请点击上方导入 .GSI 文件或加载内置示范样例</td></tr>';
      return;
    }

    const html = [];
    rows.forEach((r, idx) => {
      const targetOpts = (curVal) =>
        r.targets && r.targets.length
          ? r.targets.map((t) => `<option value="${esc(t)}"${t === curVal ? ' selected' : ''}>${esc(t)}</option>`).join('')
          : `<option value="${esc(curVal)}" selected>${esc(curVal)}</option>`;

      const methodCls = r.methodLabel.includes('FL+FR') ? 'tag-green' : r.methodLabel.includes('单盘') ? 'tag-amber' : 'tag-blue';
      const twoCTxt = r.max2CSec !== null ? `2C≤${r.max2CSec.toFixed(1)}″` : '—';
      const spreadTxt = r.setSpreadSec !== null ? ` · 差${r.setSpreadSec.toFixed(1)}″` : '';
      const qcWarn = (r.max2CSec !== null && r.max2CSec > 20) || (r.setSpreadSec !== null && r.setSpreadSec > 15);
      const recipTxt = r.recipDiffMm !== null ? `${r.recipDiffMm >= 0 ? '+' : ''}${r.recipDiffMm.toFixed(1)}mm` : r.distSource || '—';
      const recipWarn = r.recipDiffMm !== null && Math.abs(r.recipDiffMm) > 10;

      const bsControl = r.targets && r.targets.length
        ? `<select class="table-select" data-row="${idx}" data-field="bs">${targetOpts(r.bs)}</select>`
        : `<input class="table-input" style="width:68px;" data-row="${idx}" data-field="bs" value="${esc(r.bs)}" />`;
      const fsControl = r.targets && r.targets.length
        ? `<select class="table-select" data-row="${idx}" data-field="fs">${targetOpts(r.fs)}</select>`
        : `<input class="table-input" style="width:68px;" data-row="${idx}" data-field="fs" value="${esc(r.fs)}" />`;

      html.push(`
        <tr>
          <td class="mono">${idx + 1}</td>
          <td><input class="table-input" style="width:68px; font-weight:700;" data-row="${idx}" data-field="station" value="${esc(r.station)}" /></td>
          <td><span class="tag ${methodCls}">${esc(r.methodLabel)}</span></td>
          <td>${bsControl}</td>
          <td>${fsControl}</td>
          <td class="mono">
            <input class="table-input" style="width:88px;" data-row="${idx}" data-field="angle" value="${Number.isFinite(r.angleDeg) ? B.formatPackedDMS(r.angleDeg, 1, true) : ''}" />
            <div style="font-size:10.5px; color:var(--text-muted);">${B.formatDMS(r.angleDeg, 1, true)}</div>
          </td>
          <td class="mono">${qcWarn ? `<span class="tag tag-amber">${esc(twoCTxt + spreadTxt)}</span>` : esc(twoCTxt + spreadTxt)}</td>
          <td class="mono">
            <input class="table-input" style="width:82px;" data-row="${idx}" data-field="dist" ${r.isClosingOrientation ? 'disabled placeholder="仅定向"' : ''} value="${!r.isClosingOrientation && Number.isFinite(r.legDist) ? r.legDist.toFixed(3) : ''}" />
          </td>
          <td class="mono">${recipWarn ? `<span class="tag tag-amber">${esc(recipTxt)}</span>` : esc(recipTxt)}</td>
          <td style="text-align:center;">
            <input type="checkbox" data-row="${idx}" data-field="closing" ${r.isClosingOrientation ? 'checked' : ''} title="勾选表示此站仅测闭合定向角，不新增导线边" />
          </td>
          <td>
            <div class="btn-row" style="gap:4px;">
              ${r.sets && r.sets.length ? `<button class="btn btn-sm" data-act="detail" data-row="${idx}">${expandedRows.has(idx) ? '收起' : '明细'}</button>` : ''}
              <button class="btn btn-sm" data-act="swap" data-row="${idx}" title="互换 BS 与 FS">⇄</button>
              <button class="btn btn-sm btn-danger" data-act="del" data-row="${idx}">删</button>
            </div>
          </td>
        </tr>
      `);

      if (expandedRows.has(idx) && r.sets && r.sets.length) {
        const pills = r.sets
          .map((s) => {
            const c2b = s.bs2CSec !== null ? `BS 2C:${s.bs2CSec.toFixed(1)}″` : 'BS:FL';
            const c2f = s.fs2CSec !== null ? `FS 2C:${s.fs2CSec.toFixed(1)}″` : 'FS:FL';
            const hdF = Number.isFinite(s.fsHd) ? ` · FS平距:${s.fsHd.toFixed(3)}m` : '';
            return `<div class="set-pill"><b>第${s.setNo}测回 (${s.mode})</b>：右角 ${B.formatDMS(s.angleDeg, 1)} · ${c2b} / ${c2f}${hdF}</div>`;
          })
          .join('');
        html.push(`<tr class="detail-row"><td colspan="11"><div class="set-pill-list">${pills}</div></td></tr>`);
      }
    });

    tbody.innerHTML = html.join('');
  }

  /* ==================== Bowditch Solver & Results ==================== */
  function runBowditch() {
    const msgBox = $('solveMsgBox');
    msgBox.innerHTML = '';

    const startE = numVal('ctrl-start-e');
    const startN = numVal('ctrl-start-n');
    const startBrg = B.parseAngleInput($('ctrl-start-brg').value);
    const endE = mode === 'loop' ? startE : numVal('ctrl-end-e');
    const endN = mode === 'loop' ? startN : numVal('ctrl-end-n');
    const endBrgRaw = $('ctrl-end-brg').value.trim();
    const endBrg = endBrgRaw ? B.parseAngleInput(endBrgRaw) : null;
    const tolC = numVal('tol-angle-c') || 20;
    const minRatio = numVal('tol-ratio-n') || 10000;

    const res = B.solveBowditchTraverse({
      mode,
      startPoint: { e: startE, n: startN },
      endPoint: { e: endE, n: endN },
      startBsBearingDeg: startBrg,
      closingBearingDeg: Number.isFinite(endBrg) ? endBrg : null,
      angleTolCoeffSec: tolC,
      minRatioDenom: minRatio,
      setups: rows.map((r) => ({
        station: r.station,
        bs: r.bs,
        fs: r.fs,
        angleDeg: r.angleDeg,
        distToFs: r.isClosingOrientation ? null : r.legDist,
        isClosingOrientation: r.isClosingOrientation
      }))
    });

    if (!res.valid) {
      lastResult = null;
      msgBox.innerHTML = `<div class="notice warn">${esc(res.error)}</div>`;
      renderResults(null);
      return;
    }

    lastResult = res;
    renderResults(res);
  }

  function renderResults(res) {
    const dec = coordDec();
    if (!res) {
      ['kpi-ang', 'kpi-en', 'kpi-fs', 'kpi-ratio', 'kpi-len'].forEach((id) => {
        $(id).textContent = '—';
        $(id).className = 'kpi-v';
      });
      $('resultTableBody').innerHTML = '<tr><td colspan="9" style="text-align:center; color:var(--text-muted); padding:14px;">请完善测站与控制点参数后计算</td></tr>';
      D.drawTraverse($('traverseCanvas'), null);
      return;
    }

    // KPI 1: Angular misclosure
    if (res.hasAngularClosure) {
      const sign = res.angularMisclosureSec >= 0 ? '+' : '';
      $('kpi-ang').textContent = `${sign}${res.angularMisclosureSec.toFixed(1)}″`;
      $('kpi-ang').className = `kpi-v ${res.angleWithinTol ? 'ok' : 'err'}`;
      $('kpi-ang-sub').textContent = `限差 ±${res.angleToleranceSec.toFixed(1)}″ · 每站 ${res.angleCorrPerStnSec >= 0 ? '+' : ''}${res.angleCorrPerStnSec.toFixed(1)}″`;
    } else {
      $('kpi-ang').textContent = '未闭合角';
      $('kpi-ang').className = 'kpi-v warn';
      $('kpi-ang-sub').textContent = '无闭合定向边（仅坐标平差）';
    }

    // KPI 2: fE / fN
    const fEmm = res.misclosureE * 1000;
    const fNmm = res.misclosureN * 1000;
    $('kpi-en').textContent = `${fEmm >= 0 ? '+' : ''}${fEmm.toFixed(1)} / ${fNmm >= 0 ? '+' : ''}${fNmm.toFixed(1)} mm`;
    $('kpi-en').className = 'kpi-v';
    $('kpi-en-sub').textContent = `fE=${res.misclosureE.toFixed(4)}m · fN=${res.misclosureN.toFixed(4)}m`;

    // KPI 3: fs
    $('kpi-fs').textContent = `${(res.linearMisclosure * 1000).toFixed(1)} mm`;
    $('kpi-fs').className = `kpi-v ${res.linearWithinTol ? 'ok' : 'err'}`;
    $('kpi-fs-sub').textContent = res.misclosureBearingDeg !== null ? `闭合差方位 ${B.formatDMS(res.misclosureBearingDeg, 0)}` : '零误差闭合';

    // KPI 4: Relative Precision
    const ratioStr = Number.isFinite(res.precisionDenom) ? `1 : ${Math.round(res.precisionDenom).toLocaleString()}` : '1 : ∞';
    $('kpi-ratio').textContent = ratioStr;
    $('kpi-ratio').className = `kpi-v ${res.linearWithinTol ? 'ok' : 'err'}`;
    $('kpi-ratio-sub').textContent = `标准 ≥ 1 : ${Math.round(res.minRatioDenom).toLocaleString()}`;

    // KPI 5: Total Length & Overall Status
    $('kpi-len').textContent = `${res.totalDistance.toFixed(3)} m`;
    $('kpi-len').className = `kpi-v ${res.overallPass ? 'ok' : 'err'}`;
    $('kpi-status-sub').textContent = res.overallPass ? '✓ 闭合检核合格 (PASS)' : '⚠ 存在超限项，请复核';

    // Adjustment Table
    const rowsHtml = [
      `<tr style="background:var(--surface-alt);">
        <td class="mono"><b>${esc(res.adjustedStations[0].name)}</b> <span class="tag tag-amber">起算</span></td>
        <td class="mono" colspan="6" style="color:var(--text-muted);">起始后视方位角：${B.formatDMS(res.startBsBearingDeg, 1)}</td>
        <td class="mono"><b>${res.startPoint.e.toFixed(dec)}</b></td>
        <td class="mono"><b>${res.startPoint.n.toFixed(dec)}</b></td>
      </tr>`
    ];

    for (const leg of res.legResults) {
      rowsHtml.push(`
        <tr>
          <td class="mono"><b>${esc(leg.from)} → ${esc(leg.to)}</b></td>
          <td class="mono">${B.formatDMS(leg.adjBearingDeg, 1)}</td>
          <td class="mono">${leg.distance.toFixed(3)}</td>
          <td class="mono">${leg.rawDE >= 0 ? '+' : ''}${leg.rawDE.toFixed(dec)}</td>
          <td class="mono">${leg.rawDN >= 0 ? '+' : ''}${leg.rawDN.toFixed(dec)}</td>
          <td class="mono" style="color:var(--accent);">${leg.corrE >= 0 ? '+' : ''}${(leg.corrE * 1000).toFixed(1)}</td>
          <td class="mono" style="color:var(--accent);">${leg.corrN >= 0 ? '+' : ''}${(leg.corrN * 1000).toFixed(1)}</td>
          <td class="mono"><b>${leg.adjToE.toFixed(dec)}</b></td>
          <td class="mono"><b>${leg.adjToN.toFixed(dec)}</b></td>
        </tr>
      `);
    }

    $('resultTableBody').innerHTML = rowsHtml.join('');
    D.drawTraverse($('traverseCanvas'), res);
  }

  /* ==================== Exports ==================== */
  function exportBowditchCSV() {
    if (!lastResult) return showToast('请先执行 Bowditch 平差');
    const dec = coordDec();
    const lines = [
      ['Leg', 'Adjusted_Bearing', 'HD(m)', 'Raw_dE(m)', 'Raw_dN(m)', 'Bowditch_vE(m)', 'Bowditch_vN(m)', 'Adj_E(m)', 'Adj_N(m)'].join(',')
    ];
    for (const leg of lastResult.legResults) {
      lines.push([
        `${leg.from}->${leg.to}`,
        B.formatDMS(leg.adjBearingDeg, 1),
        leg.distance.toFixed(3),
        leg.rawDE.toFixed(dec + 1),
        leg.rawDN.toFixed(dec + 1),
        leg.corrE.toFixed(dec + 1),
        leg.corrN.toFixed(dec + 1),
        leg.adjToE.toFixed(dec),
        leg.adjToN.toFixed(dec)
      ].join(','));
    }
    triggerDownload('\uFEFF' + lines.join('\r\n'), `bowditch_report_${new Date().toISOString().slice(0, 10)}.csv`);
    showToast('已导出 Bowditch 平差计算表 CSV');
  }

  function exportStationsForKsheet(delim) {
    if (!lastResult) return showToast('请先执行 Bowditch 平差');
    const dec = coordDec();
    const header = ['Station', 'X(Easting)', 'Y(Northing)', 'Z(Reduced Level)', 'Note'].join(delim);
    const lines = [header];
    for (const pt of lastResult.uniquePoints) {
      const note = pt.role === 'start' ? '导线起算点' : pt.role === 'end' ? '导线终点' : 'Bowditch平差导线点';
      lines.push([pt.name, pt.e.toFixed(dec), pt.n.toFixed(dec), '', note].join(delim));
    }
    const isTab = delim === '\t';
    triggerDownload(
      '\uFEFF' + lines.join('\r\n'),
      `traverse_stations_${new Date().toISOString().slice(0, 10)}.${isTab ? 'txt' : 'csv'}`,
      isTab ? 'text/plain;charset=utf-8;' : 'text/csv;charset=utf-8;'
    );
    showToast(isTab ? '已导出 Tab 分隔 TXT（可直接导入 Ksheet）' : '已导出 CSV 站库（可直接导入 Ksheet）');
  }

  /* ==================== Init ==================== */
  function init() {
    // Theme toggle
    $('themeToggleBtn').addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', next);
      $('themeToggleBtn').textContent = next === 'dark' ? '☀' : '◐';
      if (lastResult) D.drawTraverse($('traverseCanvas'), lastResult);
    });

    // Mode toggle
    $('traverseModeGroup').addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn[data-mode]');
      if (!btn) return;
      setMode(btn.dataset.mode);
      if (rows.length) runBowditch();
    });

    // RO coordinate auto-orientation listeners
    ['ctrl-start-e', 'ctrl-start-n', 'ctrl-ro-start-e', 'ctrl-ro-start-n'].forEach((id) => {
      $(id).addEventListener('input', () => {
        autoCalcOrientationFromRO(true);
        if (mode === 'loop') {
          $('ctrl-end-e').value = $('ctrl-start-e').value;
          $('ctrl-end-n').value = $('ctrl-start-n').value;
        }
      });
    });
    ['ctrl-end-e', 'ctrl-end-n', 'ctrl-ro-end-e', 'ctrl-ro-end-n'].forEach((id) => {
      $(id).addEventListener('input', () => autoCalcOrientationFromRO(false));
    });

    // GSI file upload
    $('gsiFileInput').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await readFileAutoEncoding(file);
        loadGsiText(text);
        showToast(`已导入 ${file.name}`);
      } catch (err) {
        showToast(err.message || '读取 GSI 文件失败', 3000);
      }
    });

    // GSI paste panel
    $('toggleGsiPasteBtn').addEventListener('click', () => $('gsiPastePanel').classList.toggle('hidden'));
    $('cancelGsiPasteBtn').addEventListener('click', () => $('gsiPastePanel').classList.add('hidden'));
    $('parseGsiPasteBtn').addEventListener('click', () => {
      loadGsiText($('gsiPasteArea').value);
      $('gsiPastePanel').classList.add('hidden');
    });

    // Built-in samples
    $('sampleLink2Btn').addEventListener('click', () => {
      loadGsiText(SAMPLES.link2.text, SAMPLES.link2.mode);
      showToast('已加载：附合导线 (2测回 FL+FR, GSI-16)');
    });
    $('sampleLoop1Btn').addEventListener('click', () => {
      loadGsiText(SAMPLES.loop1.text, SAMPLES.loop1.mode);
      showToast('已加载：闭合导线 (1测回 FL+FR, GSI-8)');
    });
    $('sampleSingleFlBtn').addEventListener('click', () => {
      loadGsiText(SAMPLES.singleFl.text, SAMPLES.singleFl.mode);
      showToast('已加载：快速导线 (单盘 FL, GSI-8)');
    });

    $('addManualRowBtn').addEventListener('click', () => {
      const prev = rows[rows.length - 1];
      rows.push({
        blockId: `manual_${Date.now()}`,
        station: prev ? prev.fs || `T${rows.length + 1}` : 'ST1',
        bs: prev ? prev.station : 'RO1',
        fs: `T${rows.length + 2}`,
        targets: [],
        methodLabel: '手动输入',
        sets: [],
        max2CSec: null,
        setSpreadSec: null,
        angleDeg: 180,
        legDist: 50,
        recipDiffMm: null,
        distSource: '手动',
        isClosingOrientation: false
      });
      renderStationTable();
    });

    $('clearAllBtn').addEventListener('click', () => {
      gsiParsed = null;
      stationOverrides = {};
      expandedRows.clear();
      rows = [];
      lastResult = null;
      $('gsiSummaryBox').innerHTML = '';
      $('solveMsgBox').innerHTML = '';
      renderStationTable();
      renderResults(null);
    });

    // Station table edits & actions
    $('stationTableBody').addEventListener('change', (e) => {
      const el = e.target;
      const idx = Number(el.dataset.row);
      const field = el.dataset.field;
      if (!Number.isInteger(idx) || !rows[idx] || !field) return;

      const r = rows[idx];
      if (field === 'bs' || field === 'fs') {
        if (gsiParsed && r.blockId && r.targets.length) {
          stationOverrides[r.blockId] = {
            bs: field === 'bs' ? el.value : r.bs,
            fs: field === 'fs' ? el.value : r.fs
          };
          rebuildFromOverrides();
        } else {
          r[field] = el.value.trim();
          runBowditch();
        }
      } else if (field === 'station') {
        r.station = el.value.trim();
        runBowditch();
      } else if (field === 'angle') {
        const parsed = B.parseAngleInput(el.value);
        if (Number.isFinite(parsed)) {
          r.angleDeg = parsed;
          renderStationTable();
          runBowditch();
        }
      } else if (field === 'dist') {
        const v = Number(el.value);
        r.legDist = Number.isFinite(v) ? v : null;
        r.distSource = '手动修改';
        runBowditch();
      } else if (field === 'closing') {
        r.isClosingOrientation = el.checked;
        renderStationTable();
        runBowditch();
      }
    });

    $('stationTableBody').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const idx = Number(btn.dataset.row);
      const act = btn.dataset.act;
      if (!Number.isInteger(idx) || !rows[idx]) return;
      const r = rows[idx];

      if (act === 'detail') {
        if (expandedRows.has(idx)) expandedRows.delete(idx);
        else expandedRows.add(idx);
        renderStationTable();
      } else if (act === 'swap') {
        if (gsiParsed && r.blockId && r.targets.length) {
          stationOverrides[r.blockId] = { bs: r.fs, fs: r.bs };
          rebuildFromOverrides();
        } else {
          const tmp = r.bs;
          r.bs = r.fs;
          r.fs = tmp;
          renderStationTable();
          runBowditch();
        }
      } else if (act === 'del') {
        rows.splice(idx, 1);
        expandedRows.clear();
        renderStationTable();
        runBowditch();
      }
    });

    $('runBowditchBtn').addEventListener('click', runBowditch);
    $('coord-decimals').addEventListener('change', () => lastResult && renderResults(lastResult));
    $('exportReportCsvBtn').addEventListener('click', exportBowditchCSV);
    $('exportKsheetCsvBtn').addEventListener('click', () => exportStationsForKsheet(','));
    $('exportKsheetTxtBtn').addEventListener('click', () => exportStationsForKsheet('\t'));

    $('diagZoomInBtn').addEventListener('click', () => D.zoomBy($('traverseCanvas'), 1.25));
    $('diagZoomOutBtn').addEventListener('click', () => D.zoomBy($('traverseCanvas'), 0.8));
    $('diagResetBtn').addEventListener('click', () => D.resetView($('traverseCanvas')));
    window.addEventListener('resize', () => lastResult && D.drawTraverse($('traverseCanvas'), lastResult));

    // Preload Sample 1 (Closed Link Traverse · 2 Sets GSI-16) on first open so user sees live results immediately
    loadGsiText(SAMPLES.link2.text, SAMPLES.link2.mode);

    // Service Worker registration + smooth update banner
    const swBanner = $('swUpdateBanner');
    const swApplyBtn = $('swApplyUpdateBtn');
    if (swApplyBtn) {
      swApplyBtn.addEventListener('click', () => {
        if (waitingSW) waitingSW.postMessage({ type: 'SKIP_WAITING' });
        else location.reload();
      });
    }
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      let refreshing = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (refreshing) return;
        refreshing = true;
        location.reload();
      });
      navigator.serviceWorker.register('./sw.js').then((reg) => {
        $('pwaStatus').textContent = 'OFFLINE';
        const showPrompt = (w) => { waitingSW = w; swBanner.classList.remove('hidden'); };
        if (reg.waiting && navigator.serviceWorker.controller) showPrompt(reg.waiting);
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) showPrompt(nw);
          });
        });
      }).catch(() => {});
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
