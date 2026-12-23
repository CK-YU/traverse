/**
 * Traverse Pro - Main UI Controller
 * Leica TS10 GSI-8/16 + Hong Kong ESPG (2025) Chapter 3 Origin Check & Bowditch Adjustment
 */
(function () {
  'use strict';

  const B = window.BowditchEngine;
  const G = window.LeicaGsi;
  const E = window.EspgControl;
  const D = window.TraverseDiagram;

  const $ = (id) => document.getElementById(id);

  let mode = 'link'; // 'link' | 'loop'
  let gsiParsed = null;
  let fixedPoints = [];
  let fpAliases = {};
  let originCheckRes = null;
  let stationOverrides = {};
  let expandedRows = new Set();
  let rows = []; // editable station setup rows feeding BowditchEngine
  let lastResult = null;
  let lastEspgEval = null;
  let toastTimer = null;
  let waitingSW = null;

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(msg, ms = 2400) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  function numVal(id) {
    const el = $(id);
    if (!el) return null;
    const raw = String(el.value ?? '').replace(/,/g, '').trim();
    if (raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : NaN;
  }

  function coordDec() {
    return Number($('coord-decimals').value) || 3;
  }

  function passTag(pass, passText = 'PASS', failText = 'FAIL', naText = 'N.A.') {
    if (pass === null || pass === undefined) return `<span class="tag tag-blue">${esc(naText)}</span>`;
    return pass
      ? `<span class="tag tag-green">✓ ${esc(passText)}</span>`
      : `<span class="tag tag-red">✕ ${esc(failText)}</span>`;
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

  /* ==================== Built-in Sample Leica GSI & Fixed Point Data ==================== */
  const SAMPLES = {
    // Sample 0: Real Leica TS10 GSI-8 Field Traverse (20261012.GSI) with HK1980 Fixed Points
    ts10Real: {
      mode: 'link',
      fixedPointsText: [
        'P\tE\tN\tRL',
        'WF71\t843230.480\t832268.170\t12.251',
        'WF72\t843178.423\t832273.915\t9.722',
        'WF73\t843114.927\t832263.004\t9.036',
        'WF106\t842977.018\t832154.378\t12.810',
        'C7N104\t843003.239\t832257.471\t10.048',
        'C7N105\t843001.461\t832225.552\t10.832'
      ].join('\n'),
      text: [
        '410001+00000030 42....+20261012 43....+00000000 44....+12102026 45....+00000942 46....+00000000 47....+TS10 I 1 ',
        '410002+00000001 42....+0000WF72 43....+00001536 44....+00001672 45....+0000WF71 84..00+843230480 85..00+832268170 86..00+00012251 88..00000001535 ',
        '110003+0000WF71 21.104+09617520 22.104+08705130 31..00+00052437 51....+0014+000 87...0+00001672 71....+00000000 81..00+43230475 82..00+32268170 83..00+00012250 19..00+10120949 ',
        '110004+00000001 21.104+09617490 22.104+08705140 31..00+00052437 51....+0014+000 87...0+00001672 71....+0000WF71 81..00+43230475 82..00+32268171 83..00+00012250 19..00+10120950 ',
        '110005+00000002 21.104+09617500 22.104+08705140 31..00+00052437 51....+0014+000 87...0+00001672 71....+0000WF71 81..00+43230476 82..00+32268170 83..00+00012250 19..00+10120950 ',
        '110006+00000003 21.104+27617490 22.104+27254510 31..00+00052437 51....+0014+000 87...0+00001672 71....+0000WF71 81..00+43230475 82..00+32268171 83..00+00012251 19..00+10120950 ',
        '110007+00000004 21.104+27617490 22.104+27254510 31..00+00052437 51....+0014+000 87...0+00001672 71....+0000WF71 81..00+43230475 82..00+32268171 83..00+00012251 19..00+10120950 ',
        '110008+00000005 21.104+26014400 22.104+09028170 31..00+00064429 51....+0014+000 87...0+00001692 71....+0000WF73 81..00+43114927 82..00+32262998 83..00+00009035 19..00+10120951 ',
        '110009+00000006 21.104+26014410 22.104+09028180 31..00+00064429 51....+0014+000 87...0+00001692 71....+0000WF73 81..00+43114927 82..00+32262998 83..00+00009035 19..00+10120952 ',
        '110010+00000007 21.104+08014400 22.104+26931410 31..00+00064429 51....+0014+000 87...0+00001692 71....+0000WF73 81..00+43114927 82..00+32262998 83..00+00009035 19..00+10120952 ',
        '110011+00000008 21.104+08014400 22.104+26931410 31..00+00064429 51....+0014+000 87...0+00001692 71....+0000WF73 81..00+43114927 82..00+32262998 83..00+00009035 19..00+10120952 ',
        '110012+00000009 21.104+25750030 22.104+09007230 31..00+00058394 51....+0014+000 87...0+00001618 71....+000WF182 81..00+43121340 82..00+32261609 83..00+00009514 19..00+10120959 ',
        '110013+00000010 21.104+25750030 22.104+09007230 31..00+00058394 51....+0014+000 87...0+00001618 71....+000WF182 81..00+43121340 82..00+32261609 83..00+00009514 19..00+10120959 ',
        '110014+00000011 21.104+07750060 22.104+26952380 31..00+00058394 51....+0014+000 87...0+00001618 71....+000WF182 81..00+43121340 82..00+32261609 83..00+00009514 19..00+10121000 ',
        '110015+00000012 21.104+07750060 22.104+26952380 31..00+00058394 51....+0014+000 87...0+00001618 71....+000WF182 81..00+43121340 82..00+32261609 83..00+00009514 19..00+10121000 ',
        '410016+00000001 42....+00000009 43....+00001620 44....+00001533 45....+0000WF72 84..00+843178423 85..00+832273915 86..00+00009722 88..00000001620 ',
        '110017+0000WF72 21.104+07750030 22.104+08952430 31..00+00058395 51....+0014+000 87...0+00001533 71....+00000000 81..00+43178423 82..00+32273915 83..00+00009725 19..00+10121010 ',
        '110018+00000013 21.104+07750020 22.104+08952430 31..00+00058395 51....+0014+000 87...0+00001533 71....+0000WF72 81..00+43178423 82..00+32273915 83..00+00009725 19..00+10121011 ',
        '110019+00000014 21.104+07750030 22.104+08952420 31..00+00058395 51....+0014+000 87...0+00001533 71....+0000WF72 81..00+43178423 82..00+32273915 83..00+00009725 19..00+10121011 ',
        '110020+00000015 21.104+25749600 22.104+27007170 31..00+00058395 51....+0014+000 87...0+00001533 71....+0000WF72 81..00+43178423 82..00+32273916 83..00+00009725 19..00+10121011 ',
        '110021+00000016 21.104+25750000 22.104+27007170 31..00+00058395 51....+0014+000 87...0+00001533 71....+0000WF72 81..00+43178423 82..00+32273916 83..00+00009725 19..00+10121011 ',
        '110022+00000017 21.104+24700020 22.104+08959250 31..00+00062473 51....+0014+000 87...0+00001659 71....+000WF183 81..00+43063834 82..00+32237199 83..00+00009486 19..00+10121013 ',
        '110023+00000018 21.104+24700020 22.104+08959250 31..00+00062473 51....+0014+000 87...0+00001659 71....+000WF183 81..00+43063833 82..00+32237199 83..00+00009486 19..00+10121013 ',
        '110024+00000019 21.104+06700080 22.104+27000330 31..00+00062473 51....+0014+000 87...0+00001659 71....+000WF183 81..00+43063832 82..00+32237201 83..00+00009485 19..00+10121013 ',
        '110025+00000020 21.104+06700070 22.104+27000330 31..00+00062473 51....+0014+000 87...0+00001659 71....+000WF183 81..00+43063833 82..00+32237200 83..00+00009485 19..00+10121013 ',
        '410026+00000001 42....+00000017 43....+00001467 44....+00001617 45....+00000010 84..00+843121341 85..00+832261609 86..00+00009515 88..00000001467 ',
        '110027+00000010 21.104+06700020 22.104+08950110 31..00+00062473 51....+0014+000 87...0+00001617 71....+000WF182 81..00+43121340 82..00+32261609 83..00+00009515 19..00+10121022 ',
        '110028+00000021 21.104+06700020 22.104+08950110 31..00+00062473 51....+0014+000 87...0+00001617 71....+000WF182 81..00+43121340 82..00+32261609 83..00+00009515 19..00+10121022 ',
        '110029+00000022 21.104+06700030 22.104+08950110 31..00+00062473 51....+0014+000 87...0+00001617 71....+000WF182 81..00+43121341 82..00+32261608 83..00+00009515 19..00+10121022 ',
        '110030+00000023 21.104+24700040 22.104+27009450 31..00+00062473 51....+0014+000 87...0+00001617 71....+000WF182 81..00+43121341 82..00+32261608 83..00+00009514 19..00+10121022 ',
        '110031+00000024 21.104+24700050 22.104+27009450 31..00+00062473 51....+0014+000 87...0+00001617 71....+000WF182 81..00+43121341 82..00+32261608 83..00+00009514 19..00+10121022 ',
        '110032+00000025 21.104+08116140 22.104+27146460 31..00+00019193 51....+0014+000 87...0+00001609 71....+000WF184 81..00+43044872 82..00+32234288 83..00+00009940 19..00+10121025 ',
        '110033+00000026 21.104+08116130 22.104+27146470 31..00+00019193 51....+0014+000 87...0+00001609 71....+000WF184 81..00+43044872 82..00+32234288 83..00+00009940 19..00+10121025 ',
        '110034+00000027 21.104+26116090 22.104+08813140 31..00+00019192 51....+0014+000 87...0+00001609 71....+000WF184 81..00+43044873 82..00+32234287 83..00+00009940 19..00+10121025 ',
        '110035+00000028 21.104+26116080 22.104+08813140 31..00+00019193 51....+0014+000 87...0+00001609 71....+000WF184 81..00+43044873 82..00+32234287 83..00+00009940 19..00+10121025 ',
        '410038+00000001 42....+00000027 43....+00001463 44....+00001467 45....+00000018 84..00+843063834 85..00+832237200 86..00+00009486 88..00000001462 ',
        '110039+00000018 21.104+08116080 22.104+09121090 31..00+00019190 51....+0014+000 87...0+00001467 71....+000WF183 81..00+43063835 82..00+32237199 83..00+00009483 19..00+10121038 ',
        '110040+00000029 21.104+08116070 22.104+09121110 31..00+00019190 51....+0014+000 87...0+00001467 71....+000WF183 81..00+43063835 82..00+32237199 83..00+00009483 19..00+10121038 ',
        '110041+00000030 21.104+08116080 22.104+09121110 31..00+00019189 51....+0014+000 87...0+00001467 71....+000WF183 81..00+43063835 82..00+32237199 83..00+00009483 19..00+10121039 ',
        '110042+00000031 21.104+26115580 22.104+26838480 31..00+00019190 51....+0014+000 87...0+00001467 71....+000WF183 81..00+43063835 82..00+32237200 83..00+00009483 19..00+10121039 ',
        '110043+00000032 21.104+26115590 22.104+26838480 31..00+00019190 51....+0014+000 87...0+00001467 71....+000WF183 81..00+43063835 82..00+32237200 83..00+00009483 19..00+10121039 ',
        '110044+00000033 21.104+25835100 22.104+08840410 31..00+00044287 51....+0014+000 87...0+00001598 71....+0000N105 81..00+43001474 82..00+32225525 83..00+00010827 19..00+10121041 ',
        '110045+00000034 21.104+25835110 22.104+08840410 31..00+00044287 51....+0014+000 87...0+00001598 71....+0000N105 81..00+43001474 82..00+32225526 83..00+00010827 19..00+10121041 ',
        '110046+00000035 21.104+07835070 22.104+27119280 31..00+00044287 51....+0014+000 87...0+00001598 71....+0000N105 81..00+43001474 82..00+32225525 83..00+00010829 19..00+10121041 ',
        '110047+00000036 21.104+07835080 22.104+27119280 31..00+00044287 51....+0014+000 87...0+00001598 71....+0000N105 81..00+43001474 82..00+32225525 83..00+00010829 19..00+10121041 ',
        '410048+00000001 42....+00000033 43....+00001601 44....+00001461 45....+00000025 84..00+843044873 85..00+832234288 86..00+00009941 88..00000001601 ',
        '110049+00000025 21.104+07835070 22.104+09119370 31..00+00044285 51....+0014+000 87...0+00001461 71....+000WF184 81..00+43044871 82..00+32234287 83..00+00009942 19..00+10121050 ',
        '110050+00000037 21.104+07835070 22.104+09119360 31..00+00044285 51....+0014+000 87...0+00001461 71....+000WF184 81..00+43044871 82..00+32234287 83..00+00009942 19..00+10121051 ',
        '110051+00000038 21.104+07835100 22.104+09119360 31..00+00044285 51....+0014+000 87...0+00001461 71....+000WF184 81..00+43044871 82..00+32234287 83..00+00009942 19..00+10121051 ',
        '110052+00000039 21.104+25835150 22.104+26840200 31..00+00044286 51....+0014+000 87...0+00001461 71....+000WF184 81..00+43044872 82..00+32234286 83..00+00009941 19..00+10121051 ',
        '110053+00000040 21.104+25835160 22.104+26840200 31..00+00044286 51....+0014+000 87...0+00001461 71....+000WF184 81..00+43044872 82..00+32234286 83..00+00009941 19..00+10121051 ',
        '110054+00000041 21.104+00311180 22.104+09123530 31..00+00031984 51....+0014+000 87...0+00001602 71....+0000N104 81..00+43003252 82..00+32257450 83..00+00010046 19..00+10121056 ',
        '110055+00000042 21.104+00311140 22.104+09123540 31..00+00031984 51....+0014+000 87...0+00001602 71....+0000N104 81..00+43003251 82..00+32257450 83..00+00010046 19..00+10121056 ',
        '110056+00000043 21.104+18311190 22.104+26836100 31..00+00031984 51....+0014+000 87...0+00001602 71....+0000N104 81..00+43003252 82..00+32257450 83..00+00010046 19..00+10121056 ',
        '110057+00000044 21.104+18311200 22.104+26836100 31..00+00031984 51....+0014+000 87...0+00001602 71....+0000N104 81..00+43003252 82..00+32257450 83..00+00010046 19..00+10121056 ',
        '110058+00000045 21.104+19856530 22.104+08830400 31..00+00075280 51....+0014+000 87...0+00001577 71....+000WF106 81..00+42977037 82..00+32154349 83..00+00012807 19..00+10121059 ',
        '110059+00000046 21.104+19856590 22.104+08830390 31..00+00075280 51....+0014+000 87...0+00001577 71....+000WF106 81..00+42977036 82..00+32154349 83..00+00012808 19..00+10121059 ',
        '110060+00000047 21.104+01856510 22.104+27129280 31..00+00075280 51....+0014+000 87...0+00001577 71....+000WF106 81..00+42977038 82..00+32154348 83..00+00012810 19..00+10121100 ',
        '110061+00000048 21.104+01856510 22.104+27129280 31..00+00075280 51....+0014+000 87...0+00001577 71....+000WF106 81..00+42977038 82..00+32154348 83..00+00012810 19..00+10121100 '
      ].join('\n')
    },

    // Sample 1: Closed Link Traverse (GSI-16, 2 Sets FL+FR per station, official DMS unit code 4)
    link2: {
      mode: 'link',
      fixedPointsText: '',
      text: [
        '*410001+0000000000000STN 42....+0000000000000ST1',
        '*110002+0000000000000ST1 84..10+0000000843000000 85..10+0000000832000000 88..10+0000000000001520',
        '*110003+0000000000000RO1 81..10+0000000843000000 82..10+0000000832100000',
        '*110004+0000000000000ST2 81..10+0000000843260000 82..10+0000000832040000',
        '*110005+0000000000000RO2 81..10+0000000843260000 82..10+0000000832140000',
        '*110006+0000000000000RO1 21.324+0000000000000000 22.324+0000000009000000 32..10+0000000000100000',
        '*110007+00000000000000T1 21.324+0000000009000020 22.324+0000000008955000 32..10+0000000000100002',
        '*110008+00000000000000T1 21.324+0000000027000050 22.324+0000000027005000 32..10+0000000000100004',
        '*110009+0000000000000RO1 21.324+0000000018000030 22.324+0000000027000000 32..10+0000000000100001',
        '*110010+0000000000000RO1 21.324+0000000009000000 22.324+0000000009000000 32..10+0000000000100000',
        '*110011+00000000000000T1 21.324+0000000018000030 22.324+0000000008955000 32..10+0000000000100003',
        '*110012+00000000000000T1 21.324+0000000000000040 22.324+0000000027005000 32..10+0000000000100001',
        '*110013+0000000000000RO1 21.324+0000000027000010 22.324+0000000027000000 32..10+0000000000099999',
        '*410014+0000000000000STN 42....+00000000000000T1',
        '*110015+0000000000000ST1 21.324+0000000000000000 22.324+0000000009005000 32..10+0000000000100000',
        '*110016+00000000000000T2 21.324+0000000014307500 22.324+0000000009010000 32..10+0000000000100004',
        '*110017+00000000000000T2 21.324+0000000032307540 22.324+0000000026950000 32..10+0000000000100002',
        '*110018+0000000000000ST1 21.324+0000000018000020 22.324+0000000026955000 32..10+0000000000100002',
        '*110019+0000000000000ST1 21.324+0000000009000000 22.324+0000000009005000 32..10+0000000000100001',
        '*110020+00000000000000T2 21.324+0000000023307510 22.324+0000000009010000 32..10+0000000000100003',
        '*110021+00000000000000T2 21.324+0000000005307530 22.324+0000000026950000 32..10+0000000000100005',
        '*110022+0000000000000ST1 21.324+0000000027000020 22.324+0000000026955000 32..10+0000000000099999',
        '*410023+0000000000000STN 42....+00000000000000T2',
        '*110024+00000000000000T1 21.324+0000000000000000 22.324+0000000008950000 32..10+0000000000100001',
        '*110025+0000000000000ST2 21.324+0000000023054250 22.324+0000000009000000 32..10+0000000000082464',
        '*110026+0000000000000ST2 21.324+0000000005054290 22.324+0000000027000000 32..10+0000000000082466',
        '*110027+00000000000000T1 21.324+0000000018000020 22.324+0000000027010000 32..10+0000000000100003',
        '*110028+00000000000000T1 21.324+0000000009000000 22.324+0000000008950000 32..10+0000000000100002',
        '*110029+0000000000000ST2 21.324+0000000032054260 22.324+0000000009000000 32..10+0000000000082465',
        '*110030+0000000000000ST2 21.324+0000000014054280 22.324+0000000027000000 32..10+0000000000082463',
        '*110031+00000000000000T1 21.324+0000000027000010 22.324+0000000027010000 32..10+0000000000100000',
        '*410032+0000000000000STN 42....+0000000000000ST2',
        '*110033+00000000000000T2 21.324+0000000000000000 22.324+0000000009000000 32..10+0000000000082462',
        '*110034+0000000000000RO2 21.324+0000000007557530 22.324+0000000009000000 32..10+0000000000100000',
        '*110035+0000000000000RO2 21.324+0000000025557570 22.324+0000000027000000 32..10+0000000000100000',
        '*110036+00000000000000T2 21.324+0000000018000020 22.324+0000000027000000 32..10+0000000000082460'
      ].join('\n')
    },

    // Sample 2: Closed Loop Traverse (GSI-8, 1 Set FL+FR per station)
    loop1: {
      mode: 'loop',
      fixedPointsText: '',
      text: [
        '110001+00000CP1 84..10+84310000 85..10+83220000 88..10+00001500',
        '110002+0000RO_N 81..10+84310000 82..10+83230000',
        '110003+0000RO_N 21.324+00000000 22.324+09000000 32..10+00100000',
        '110004+000000P1 21.324+00000020 22.324+09000000 32..10+00080002',
        '110005+000000P1 21.324+18000040 22.324+27000000 32..10+00080004',
        '110006+0000RO_N 21.324+18000010 22.324+27000000 32..10+00100000',
        '110007+000000P1',
        '110008+00000CP1 21.324+00000000 22.324+09000000 32..10+00080000',
        '110009+000000P2 21.324+27000030 22.324+09000000 32..10+00090003',
        '110010+000000P2 21.324+09000050 22.324+27000000 32..10+00090001',
        '110011+00000CP1 21.324+18000010 22.324+27000000 32..10+00080002',
        '110012+000000P2',
        '110013+000000P1 21.324+00000000 22.324+09000000 32..10+00090002',
        '110014+000000P3 21.324+27000020 22.324+09000000 32..10+00080001',
        '110015+000000P3 21.324+09000040 22.324+27000000 32..10+00079999',
        '110016+000000P1 21.324+18000010 22.324+27000000 32..10+00090000',
        '110017+000000P3',
        '110018+000000P2 21.324+00000000 22.324+09000000 32..10+00080000',
        '110019+00000CP1 21.324+27000030 22.324+09000000 32..10+00090004',
        '110020+00000CP1 21.324+09000050 22.324+27000000 32..10+00090002',
        '110021+000000P2 21.324+18000010 22.324+27000000 32..10+00080001',
        '110022+00000CP1',
        '110023+000000P3 21.324+00000000 22.324+09000000 32..10+00090001',
        '110024+0000RO_N 21.324+27000020 22.324+09000000 32..10+00100000',
        '110025+0000RO_N 21.324+09000040 22.324+27000000 32..10+00100000',
        '110026+000000P3 21.324+18000010 22.324+27000000 32..10+00090003'
      ].join('\n')
    },

    // Sample 3: Single-Face (FL only) Quick Closed Loop Traverse (GSI-8)
    singleFl: {
      mode: 'loop',
      fixedPointsText: '',
      text: [
        '110001+000000A1 84..10+01000000 85..10+02000000',
        '110002+000000RO 81..10+01000000 82..10+02100000',
        '110003+000000RO 21.324+00000000 22.324+09000000 32..10+00100000',
        '110004+000000B1 21.324+09000040 22.324+09000000 32..10+00060003',
        '110005+000000B1',
        '110006+000000A1 21.324+00000000 22.324+09000000 32..10+00060001',
        '110007+000000C1 21.324+06000050 22.324+09000000 32..10+00060002',
        '110008+000000C1',
        '110009+000000B1 21.324+00000000 22.324+09000000 32..10+00059998',
        '110010+000000A1 21.324+06000030 22.324+09000000 32..10+00060004',
        '110011+000000A1',
        '110012+000000C1 21.324+00000000 22.324+09000000 32..10+00060000',
        '110013+000000RO 21.324+33000030 22.324+09000000 32..10+00100000'
      ].join('\n')
    }
  };

  /* ==================== Control Lookup Helpers ==================== */
  function lookupKnownCoord(pointName, gsiKnownCoords = []) {
    if (!pointName) return null;
    // 1. Prefer verified Fixed Point table (with suffix/manual alias matching)
    if (fixedPoints.length) {
      const m = E.matchFixedPointName(pointName, fixedPoints, fpAliases);
      if (m && m.fp) return { name: m.fp.name, e: m.fp.e, n: m.fp.n, z: m.fp.rl, source: 'Fixed Point' };
    }
    // 2. Fallback to embedded GSI coordinates
    const upper = String(pointName).toUpperCase();
    const gHit = (gsiKnownCoords || []).find((c) => String(c.name).toUpperCase() === upper);
    return gHit || null;
  }

  function updateAdvControlSummary() {
    const el = $('advControlSummary');
    if (!el) return;
    const modeTxt = mode === 'loop' ? '闭合导线' : '附合导线';
    const sE = $('ctrl-start-e').value.trim();
    const sN = $('ctrl-start-n').value.trim();
    const eE = $('ctrl-end-e').value.trim();
    const eN = $('ctrl-end-n').value.trim();
    const dec = coordDec();
    const startPart = sE && sN ? `起算(${sE}, ${sN})` : '起算待填';
    const endPart = mode === 'loop' ? '闭合回起算站' : eE && eN ? `闭合(${eE}, ${eN})` : '闭合待填';
    el.textContent = `${modeTxt} · ${startPart} → ${endPart} · ${dec}位小数`;
  }

  function setMode(nextMode) {
    mode = nextMode === 'loop' ? 'loop' : 'link';
    $('traverseModeGroup').querySelectorAll('.seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === mode);
    });
    const isLoop = mode === 'loop';
    $('closingControlTitle').textContent = isLoop
      ? '闭合控制（闭合导线自动闭合回起算站，可选闭合方位角）'
      : '闭合控制（End Known Station & Closing RO）';
    $('ctrl-end-e').disabled = isLoop;
    $('ctrl-end-n').disabled = isLoop;
    if (isLoop) {
      $('ctrl-end-e').value = $('ctrl-start-e').value;
      $('ctrl-end-n').value = $('ctrl-start-n').value;
    }
    updateAdvControlSummary();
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

  function syncControlInputsFromRows(gsiKnownCoords = []) {
    if (!rows.length) {
      updateAdvControlSummary();
      return;
    }
    const dec = coordDec();
    const first = rows[0];
    const last = rows[rows.length - 1];

    const startC = lookupKnownCoord(first.station, gsiKnownCoords);
    const roStartC = lookupKnownCoord(first.bs, gsiKnownCoords);
    if (startC) {
      $('ctrl-start-e').value = startC.e.toFixed(dec);
      $('ctrl-start-n').value = startC.n.toFixed(dec);
    }
    if (roStartC) {
      $('ctrl-ro-start-e').value = roStartC.e.toFixed(dec);
      $('ctrl-ro-start-n').value = roStartC.n.toFixed(dec);
    }
    autoCalcOrientationFromRO(true);

    if (mode === 'link') {
      const endStnName = last.isClosingOrientation ? last.station : last.fs;
      const endC = lookupKnownCoord(endStnName, gsiKnownCoords);
      const roEndC = last.isClosingOrientation ? lookupKnownCoord(last.fs, gsiKnownCoords) : null;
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
      if (last.isClosingOrientation && last.fs === first.bs) {
        $('ctrl-end-brg').value = $('ctrl-start-brg').value;
      }
    }
    updateAdvControlSummary();
  }

  function autoFillControlsFromGsi(built) {
    if (!built || !built.stations.length) return;
    const first = built.stations[0];
    const last = built.stations[built.stations.length - 1];

    const endStationKnown = Boolean(lookupKnownCoord(last.station, built.knownCoords));
    const lastIsClosing =
      (mode === 'loop' && last.station === first.station) ||
      (mode === 'link' && endStationKnown && built.stations.length >= 3);

    rows = built.stations.map((st, idx) => ({
      blockId: st.blockId,
      station: st.station,
      bs: st.bs,
      fs: st.fs,
      targets: st.targets,
      methodLabel: st.methodLabel,
      sets: st.sets,
      flFrSetCount: st.flFrSetCount,
      max2CSec: st.max2CSec,
      setSpreadSec: st.setSpreadSec,
      maxHdSpreadMm: st.maxHdSpreadMm,
      angleDeg: st.meanAngleDeg,
      bsMeanHzDeg: st.bsMeanHzDeg,
      fsMeanHzDeg: st.fsMeanHzDeg,
      legDist: st.legDist,
      recipDiffMm: st.recipDiffMm,
      distSource: st.distSource,
      isClosingOrientation: idx === built.stations.length - 1 ? lastIsClosing : false
    }));

    syncControlInputsFromRows(built.knownCoords);
  }

  /* ==================== STEP 2: Fixed Point Origin Check & Reciprocal QC ==================== */
  function isGlobalHeightEnabled() {
    return Boolean($('optGlobalHeight') && $('optGlobalHeight').checked);
  }

  function updateWorkspaceStatusBar() {
    const setupBadge = $('tabBadge-setup');
    const checkBadge = $('tabBadge-check');
    const resultBadge = $('tabBadge-result');
    const liveStrip = $('liveSummaryStrip');

    if (setupBadge) setupBadge.textContent = `${rows.length}站`;

    if (checkBadge) {
      if (originCheckRes && originCheckRes.valid && originCheckRes.checks.length) {
        if (originCheckRes.overallPrimaryPass) {
          checkBadge.textContent = 'P✓';
          checkBadge.className = 'tab-badge ok';
        } else if (originCheckRes.overallSecondaryPass) {
          checkBadge.textContent = 'S✓';
          checkBadge.className = 'tab-badge warn';
        } else {
          checkBadge.textContent = '超限';
          checkBadge.className = 'tab-badge err';
        }
      } else if (originCheckRes && originCheckRes.reciprocal && originCheckRes.reciprocal.legs.length) {
        const ok = originCheckRes.reciprocal.allHdPass;
        checkBadge.textContent = ok ? `往返${originCheckRes.reciprocal.legs.length}✓` : '往返超限';
        checkBadge.className = `tab-badge ${ok ? 'ok' : 'err'}`;
      } else {
        checkBadge.textContent = '待检';
        checkBadge.className = 'tab-badge';
      }
    }

    if (resultBadge) {
      if (lastResult && lastResult.valid) {
        const ratio = Number.isFinite(lastResult.precisionDenom)
          ? `1:${Math.round(lastResult.precisionDenom).toLocaleString()}`
          : '1:∞';
        resultBadge.textContent = ratio;
        const cls =
          lastEspgEval && lastEspgEval.primary.overallPass
            ? 'ok'
            : lastEspgEval && lastEspgEval.secondary.overallPass
              ? 'warn'
              : 'err';
        resultBadge.className = `tab-badge ${cls}`;
      } else {
        resultBadge.textContent = '—';
        resultBadge.className = 'tab-badge';
      }
    }

    if (liveStrip) {
      if (lastResult && lastResult.valid && lastEspgEval) {
        const ang = lastResult.hasAngularClosure
          ? `fβ ${lastResult.angularMisclosureSec >= 0 ? '+' : ''}${lastResult.angularMisclosureSec.toFixed(1)}″`
          : '未闭合角';
        const fs = `fs ${(lastResult.linearMisclosure * 1000).toFixed(1)}mm`;
        const pTag = passTag(lastEspgEval.primary.overallPass, 'Primary', 'Primary');
        const sTag = passTag(lastEspgEval.secondary.overallPass, 'Secondary', 'Secondary');
        liveStrip.innerHTML = `<span>${esc(ang)}</span><span>·</span><span>${esc(fs)}</span>${pTag}${sTag}`;
      } else if (gsiParsed && gsiParsed.valid) {
        liveStrip.textContent = `已导入 ${gsiParsed.stationBlocks.length} 站 · 请完善固定点或控制点以执行平差`;
      } else {
        liveStrip.textContent = '导入 Leica GSI 与固定点即可自动检核并平差';
      }
    }
  }

  function renderPointMappingSidebar(mappingGroups) {
    const mapBox = $('fpMappingBox');
    const badge = $('mappingCountBadge');
    if (!gsiParsed || !gsiParsed.valid || !mappingGroups || !mappingGroups.all.length) {
      if (badge) badge.textContent = '0 / 0';
      mapBox.innerHTML =
        '<div class="notice info" style="margin-top:0;">导入 GSI 与固定点后自动区分 OTSM（旧控制点）与 NTSM（新测站）。</div>';
      return;
    }

    if (badge) badge.textContent = `O:${mappingGroups.otsm.length} · N:${mappingGroups.ntsm.length}`;

    const fpOptions = (sel) =>
      `<option value="">— NTSM —</option>` +
      fixedPoints
        .map((p) => `<option value="${esc(p.name)}"${p.name === sel ? ' selected' : ''}>${esc(p.name)}</option>`)
        .join('');

    const buildRows = (list) => {
      if (!list.length) {
        return '<div style="font-size:11px; color:var(--text-muted); padding:4px 2px;">暂无点位</div>';
      }
      return list
        .map((m) => {
          const tag =
            m.matchType === 'suffix'
              ? '<span class="tag tag-amber" title="自动后缀匹配">后缀</span>'
              : m.matchType === 'manual'
                ? '<span class="tag tag-blue" title="手动绑定">手动</span>'
                : m.matchType === 'exact'
                  ? '<span class="tag tag-green" title="精确匹配">精确</span>'
                  : '<span class="tag tag-blue" title="新建导线点">新点</span>';
          return `
            <div class="mapping-row-item">
              <span class="gsi-pt" title="${esc(m.gsiName)}">${esc(m.gsiName)}</span>
              <span style="color:var(--text-muted); text-align:center;">→</span>
              <select class="table-select" data-fp-alias="${esc(m.gsiName)}">
                ${fpOptions(m.fpName)}
              </select>
              ${tag}
            </div>
          `;
        })
        .join('');
    };

    mapBox.innerHTML = `
      <div class="mapping-group-box otsm">
        <div class="mapping-group-head">
          <span style="color:var(--success);">Fixed Point (OTSM)</span>
          <span class="tag tag-green">${mappingGroups.otsm.length} 点</span>
        </div>
        <div class="mapping-col-list">${buildRows(mappingGroups.otsm)}</div>
      </div>
      <div class="mapping-group-box ntsm">
        <div class="mapping-group-head">
          <span style="color:var(--accent);">新测站 (NTSM)</span>
          <span class="tag tag-blue">${mappingGroups.ntsm.length} 点</span>
        </div>
        <div class="mapping-col-list">${buildRows(mappingGroups.ntsm)}</div>
      </div>
    `;
  }

  function runOriginCheck(silent = false) {
    fixedPoints = E.parseFixedPointsText($('fixedPointsArea').value);
    const sfRaw = numVal('originScaleFactor');
    const scaleFactor = Number.isFinite(sfRaw) && sfRaw > 0 ? sfRaw : 1.0;

    if (!gsiParsed || !gsiParsed.valid) {
      originCheckRes = null;
      renderPointMappingSidebar(null);
      $('originCheckResultBox').innerHTML = fixedPoints.length
        ? `<div class="notice warn">已识别 ${fixedPoints.length} 个固定点，请先点击顶部「📂 导入 GSI」后再执行检核。</div>`
        : '<div class="notice info">导入 GSI 并输入固定点后，自动检验起闭夹角、方位角差、边长误差及相邻测站往返平距差。</div>';
      updateWorkspaceStatusBar();
      return;
    }

    const mappingGroups = E.buildPointMappings(gsiParsed, fixedPoints, fpAliases);
    renderPointMappingSidebar(mappingGroups);

    if (!fixedPoints.length) {
      const reciprocal = E.evaluateReciprocalChecks(gsiParsed, [], { aliases: fpAliases, scaleFactor });
      originCheckRes = {
        valid: false,
        noFixedPoints: true,
        checks: [],
        mappings: mappingGroups.all,
        mappingGroups,
        reciprocal,
        scaleFactor
      };
      renderOriginCheckResults();
      if (lastResult) renderEspgCompliancePanel();
      updateWorkspaceStatusBar();
      return;
    }

    originCheckRes = E.evaluateOriginChecks(gsiParsed, fixedPoints, {
      aliases: fpAliases,
      scaleFactor,
      includeHeightInPass: false // HK 2+1 convention: 2D plane control does not fail on trig height
    });

    renderOriginCheckResults();

    // Update last station closing-orientation status & control coords from newly matched Fixed Points
    if (rows.length >= 3 && mode === 'link') {
      const lastRow = rows[rows.length - 1];
      if (!lastRow.isClosingOrientation && lookupKnownCoord(lastRow.station, gsiParsed.knownCoords)) {
        lastRow.isClosingOrientation = true;
        renderStationTable();
      }
    }
    syncControlInputsFromRows(gsiParsed.knownCoords);
    runBowditch();
    updateWorkspaceStatusBar();

    if (!silent) {
      const cnt = originCheckRes.valid ? originCheckRes.checks.length : 0;
      const rCnt = originCheckRes.reciprocal ? originCheckRes.reciprocal.legs.length : 0;
      showToast(cnt ? `已完成 ${cnt} 站固定点检核 & ${rCnt} 条往返边检核` : `已完成 ${rCnt} 条往返边检核（未检测到固定点夹角站）`);
    }
  }

  function buildReciprocalTableHtml(reciprocal, showHeight) {
    if (!reciprocal || !reciprocal.valid || !reciprocal.legs.length) return '';
    const rowsHtml = reciprocal.legs
      .map((l) => {
        const dSign = l.hdDiffMm !== null && l.hdDiffMm >= 0 ? '+' : '';
        const bSign = l.brgDiffSec !== null && l.brgDiffSec >= 0 ? '+' : '';
        const hSign = l.dhClosureMm !== null && l.dhClosureMm >= 0 ? '+' : '';
        const fromBadge = `<span class="tag ${l.fromMark === 'OTSM' ? 'tag-green' : 'tag-blue'}" style="font-size:9.5px;">${l.fromMark}</span>`;
        const toBadge = `<span class="tag ${l.toMark === 'OTSM' ? 'tag-green' : 'tag-blue'}" style="font-size:9.5px;">${l.toMark}</span>`;
        return `
          <tr>
            <td class="mono"><b>${esc(l.fromLabel)}</b> ${fromBadge} ↔ <b>${esc(l.toLabel)}</b> ${toBadge}</td>
            <td class="mono" style="color:var(--text-muted);">#${l.fromSetupNo} ↔ #${l.toSetupNo}</td>
            <td class="mono">${Number.isFinite(l.fwdHd) ? l.fwdHd.toFixed(4) : '—'}</td>
            <td class="mono">${Number.isFinite(l.bwdHd) ? l.bwdHd.toFixed(4) : '—'}</td>
            <td class="mono"><b>${Number.isFinite(l.meanHd) ? l.meanHd.toFixed(4) : '—'}</b></td>
            <td class="mono" style="font-weight:800; color:${l.hdPass ? 'var(--success)' : 'var(--danger)'};">
              ${l.hdDiffMm !== null ? `${dSign}${l.hdDiffMm.toFixed(1)} mm` : '—'}
            </td>
            <td class="mono" title="ESPG §3.5.1(b) 限差 ≤ 10 mm">${passTag(l.hdPass, 'OK', '超限')}</td>
            <td class="mono">${l.brgDiffSec !== null ? `${bSign}${l.brgDiffSec.toFixed(1)}″` : '—'}</td>
            ${showHeight ? `<td class="mono">${l.dhClosureMm !== null ? `${hSign}${l.dhClosureMm.toFixed(1)} mm` : '—'}</td>` : ''}
          </tr>
        `;
      })
      .join('');

    return `
      <div class="sub-section-title">
        <span>3) 相邻测站往返观测互差（Reciprocal Check · ESPG §3.5.1b ≤10mm）</span>
        <span style="font-size:11px; color:var(--text-muted); font-weight:500;">共 ${reciprocal.legs.length} 条往返边 · 往返平均平距进入平面平差</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>互测测站边</th>
              <th>站对</th>
              <th>去测 (m)</th>
              <th>返测 (m)</th>
              <th>平均 (m)</th>
              <th>往返差 ΔHD</th>
              <th>≤10mm</th>
              <th>方位角差</th>
              ${showHeight ? '<th>高差闭差 (2+1)</th>' : ''}
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  }

  function renderOriginCheckResults() {
    const outBox = $('originCheckResultBox');
    const showHeight = isGlobalHeightEnabled();

    if (!originCheckRes) {
      outBox.innerHTML = '<div class="notice info">请先导入 GSI 与固定点坐标表。</div>';
      return;
    }

    const recipHtml = buildReciprocalTableHtml(originCheckRes.reciprocal, showHeight);

    if (!originCheckRes.valid) {
      const msg = originCheckRes.noFixedPoints
        ? '尚未输入 Fixed Point 坐标表（在「① 数据与设站」粘贴 <code>P E N [RL]</code> 后可进行起闭固定点检核）。下方已先行列出相邻测站往返平距互差：'
        : esc(originCheckRes.error || '请先输入固定点列表');
      outBox.innerHTML = `<div class="notice ${originCheckRes.noFixedPoints ? 'info' : 'warn'}">${msg}</div>${recipHtml}`;
      return;
    }

    if (!originCheckRes.checks.length) {
      outBox.innerHTML =
        `<div class="notice warn">未在 GSI 中找到「设站点 + 至少 2 个观测目标」均匹配 Fixed Point 的测站，可点击顶部「🏷 点名映射」核对 OTSM 绑定。</div>${recipHtml}`;
      return;
    }

    const primPass = originCheckRes.overallPrimaryPass;
    const secPass = originCheckRes.overallSecondaryPass;

    // Top dual-grade summary cards
    const summaryHtml = `
      <div class="espg-summary-bar">
        <div class="espg-grade-card ${primPass ? 'pass' : 'fail'}">
          <div>
            <div class="espg-grade-title">ESPG Primary（主导线 2D Origin Check）</div>
            <div class="espg-grade-desc">夹角 ±5″ · 平距 ±(10mm + 33ppm)</div>
          </div>
          ${passTag(primPass, '符合 Primary', '超出 Primary')}
        </div>
        <div class="espg-grade-card ${secPass ? 'pass' : 'fail'}">
          <div>
            <div class="espg-grade-title">ESPG Secondary（次导线 2D Origin Check）</div>
            <div class="espg-grade-desc">夹角 ±60″ (&lt;100m) / ±30″ (&gt;100m) · 平距 ±(15mm + 100ppm)</div>
          </div>
          ${passTag(secPass, '符合 Secondary', '超出 Secondary')}
        </div>
      </div>
    `;

    // Table 1: Included Angle Check (compact: merged P/S badge column)
    const angleRows = [];
    for (const chk of originCheckRes.checks) {
      const stnTitle =
        chk.gsiStation === chk.fpStation
          ? `<b>${esc(chk.fpStation)}</b>`
          : `<b>${esc(chk.fpStation)}</b> <span style="color:var(--text-muted);">(${esc(chk.gsiStation)})</span>`;
      for (const a of chk.angleChecks) {
        const sign = a.angleDiffSec >= 0 ? '+' : '';
        const fullSetTxt = a.setChecks.length
          ? a.setChecks.map((s) => `S${s.setNo}:${s.diffSec >= 0 ? '+' : ''}${s.diffSec.toFixed(1)}″`).join(' / ')
          : '—';
        const setDisplayTxt =
          a.setChecks.length > 4
            ? `共 ${a.setChecks.length} 测回 · 较差 ${a.setSpreadSec !== null ? a.setSpreadSec.toFixed(1) : '0.0'}″`
            : fullSetTxt;
        const setTip = `max 2C: ${a.max2CSec.toFixed(1)}″${a.setChecks.length > 4 ? ' · ' + fullSetTxt : ''}`;
        const tolTitle = `Primary ±${a.primAngleTolSec}″ / Secondary ±${a.secAngleTolSec}″ · 横向≈${a.lateralDispMaxMm.toFixed(1)}mm`;
        angleRows.push(`
          <tr>
            <td><span class="tag ${chk.role === 'start' ? 'tag-amber' : chk.role === 'end' ? 'tag-blue' : 'tag-green'}">${esc(chk.roleLabel)}</span></td>
            <td class="mono">${stnTitle}</td>
            <td class="mono">${esc(a.fromFp)} → ${esc(a.toFp)}</td>
            <td class="mono">${B.formatDMS(a.calcAngleDeg, 1)}</td>
            <td class="mono">${B.formatDMS(a.obsAngleDeg, 1)}</td>
            <td class="mono" style="font-weight:800; color:${a.primaryAnglePass ? 'var(--success)' : a.secondaryAnglePass ? 'var(--amber)' : 'var(--danger)'};" title="${esc(tolTitle)}">
              ${sign}${a.angleDiffSec.toFixed(1)}″
            </td>
            <td class="mono" style="font-size:11px; color:var(--text-muted);" title="${esc(setTip)}">${esc(setDisplayTxt)}</td>
            <td class="mono" title="${esc(tolTitle)}">
              ${passTag(a.primaryAnglePass, 'P', 'P')} ${passTag(a.secondaryAnglePass, 'S', 'S')}
            </td>
          </tr>
        `);
      }
    }

    // Table 2: Bearing Discrepancy + Distance Check (compact: merged P/S badge column)
    const anyRoOriented = originCheckRes.checks.some((c) => !c.isTrueBearingSetup);
    const rayRows = [];
    for (const chk of originCheckRes.checks) {
      for (const r of chk.rayChecks) {
        const isRec = chk.recommendedRo && chk.recommendedRo.fpName === r.fpName;
        const bSign = r.brgDiffSec !== null && r.brgDiffSec >= 0 ? '+' : '';
        const dSign = r.distDiffMm !== null && r.distDiffMm >= 0 ? '+' : '';
        const hSign = r.heightDiffMm !== null && r.heightDiffMm >= 0 ? '+' : '';
        const relTxt = Number.isFinite(r.distRelDenom) ? `1:${Math.round(r.distRelDenom).toLocaleString()}` : '1:∞';
        const brgColor = r.primaryBrgPass ? 'var(--success)' : r.secondaryBrgPass ? 'var(--amber)' : 'var(--danger)';
        const brgTip = r.isRoBase
          ? '非 True Bearing / 移度盘模式：以此推荐 RO 为定向基准归算其他固定点方位角'
          : `Primary ±${r.primBrgTolSec}″ / Secondary ±${r.secBrgTolSec}″`;
        const distTip = `相对精度 ${relTxt} · Primary ±${r.primDistTolMm.toFixed(1)}mm / Secondary ±${r.secDistTolMm.toFixed(1)}mm`;
        const brgDiffHtml = r.isRoBase
          ? '<span class="tag tag-green">RO 基准</span>'
          : r.brgDiffSec !== null
            ? `${bSign}${r.brgDiffSec.toFixed(1)}″`
            : '—';
        rayRows.push(`
          <tr>
            <td class="mono"><b>${esc(chk.fpStation)} → ${esc(r.fpName)}</b> ${isRec ? '<span class="tag tag-green">推荐 RO</span>' : ''}</td>
            <td class="mono">${B.formatDMS(r.calcBrgDeg, 1)}</td>
            <td class="mono"><b>${B.formatDMS(r.obsHzDeg, 1)}</b></td>
            <td class="mono" style="font-weight:800; color:${brgColor};" title="${esc(brgTip)}">
              ${brgDiffHtml}
            </td>
            <td class="mono">${r.calcHd.toFixed(4)}</td>
            <td class="mono">${Number.isFinite(r.obsHd) ? r.obsHd.toFixed(4) : '—'}</td>
            <td class="mono" style="font-weight:700;" title="${esc(distTip)}">
              ${r.distDiffMm !== null ? `${dSign}${r.distDiffMm.toFixed(1)} mm` : '—'}
            </td>
            <td class="mono" title="${esc(distTip)}">
              ${passTag(r.primaryDistPass, 'P', 'P')} ${passTag(r.secondaryDistPass, 'S', 'S')}
            </td>
            ${
              showHeight
                ? `<td class="mono">${r.heightDiffMm !== null ? `${hSign}${r.heightDiffMm.toFixed(1)} mm` : '—'}</td>`
                : ''
            }
          </tr>
        `);
      }
    }

    const bearingSubtitle = anyRoOriented
      ? '非 True Bearing / 移度盘模式（已按推荐 RO 逐测回归算方位角）'
      : '方位角差 = Obs Hz − Calc Brg';

    outBox.innerHTML = `
      ${summaryHtml}
      <div class="sub-section-title">
        <span>1) 起闭固定点夹角检核（Included Angle · ESPG §3.5.1）</span>
        <span style="font-size:11px; color:var(--text-muted); font-weight:500;">SF = ${originCheckRes.scaleFactor.toFixed(6)} · 悬停徽章看限差</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>位置</th>
              <th>设站点</th>
              <th>顺时针夹角</th>
              <th>计算夹角</th>
              <th>观测夹角</th>
              <th>夹角误差</th>
              <th>测回分项</th>
              <th>P / S 判定</th>
            </tr>
          </thead>
          <tbody>${angleRows.join('')}</tbody>
        </table>
      </div>

      <div class="sub-section-title">
        <span>2) 固定点方位角差与边长检核（Bearing &amp; Distance · ESPG §3.5.1）</span>
        <span style="font-size:11px; color:var(--text-muted); font-weight:500;">${esc(bearingSubtitle)}</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>检核边</th>
              <th>计算方位角</th>
              <th>观测方位角</th>
              <th>方位角差</th>
              <th>计算平距 (m)</th>
              <th>观测平距 (m)</th>
              <th>平距误差</th>
              <th>平距 P / S</th>
              ${showHeight ? '<th>ΔH−ΔRL (2+1)</th>' : ''}
            </tr>
          </thead>
          <tbody>${rayRows.join('')}</tbody>
        </table>
      </div>

      ${recipHtml}
    `;
  }

  function applyRecommendedRoToTraverse() {
    if (!originCheckRes || !originCheckRes.valid || !originCheckRes.checks.length || !gsiParsed) {
      return showToast('请先完成 Fixed Point 固定点检核');
    }

    const startChk = originCheckRes.checks.find((c) => c.role === 'start');
    const endChk = originCheckRes.checks.find((c) => c.role === 'end');
    const appliedNotes = [];

    if (startChk && startChk.recommendedRo) {
      const blk = gsiParsed.stationBlocks[0];
      const curRow = rows[0];
      stationOverrides[blk.id] = {
        bs: startChk.recommendedRo.gsiTarget,
        fs: curRow ? curRow.fs : undefined
      };
      appliedNotes.push(`起算 RO=${startChk.recommendedRo.fpName}`);
    }

    if (endChk && endChk.recommendedRo && gsiParsed.stationBlocks.length >= 2) {
      const lastBlk = gsiParsed.stationBlocks[gsiParsed.stationBlocks.length - 1];
      const lastRow = rows[rows.length - 1];
      stationOverrides[lastBlk.id] = {
        bs: lastRow ? lastRow.bs : undefined,
        fs: endChk.recommendedRo.gsiTarget
      };
      appliedNotes.push(`闭合 RO=${endChk.recommendedRo.fpName}`);
    }

    rebuildFromOverrides(true);
    showToast(`已同步推荐 RO：${appliedNotes.join(' · ')}`);
  }

  /* ==================== GSI Load & Station Table ==================== */
  function loadGsiText(text, forceMode = null, presetFixedPointsText = null) {
    const parsed = G.parseGsiText(text);
    if (!parsed.valid) {
      $('gsiSummaryBox').innerHTML = `<div class="notice err">${esc(parsed.error)}</div>`;
      showToast(parsed.error, 3200);
      return;
    }

    gsiParsed = parsed;
    stationOverrides = {};
    fpAliases = {};
    expandedRows.clear();

    if (presetFixedPointsText !== null) {
      $('fixedPointsArea').value = presetFixedPointsText;
    }
    fixedPoints = E.parseFixedPointsText($('fixedPointsArea').value);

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
    const instBadge = parsed.meta && parsed.meta.instrument ? ` · 仪器：<b>${esc(parsed.meta.instrument)}</b>` : '';
    const dateBadge = parsed.meta && parsed.meta.date ? ` (${esc(parsed.meta.date)})` : '';
    const checkBadge =
      parsed.orientationCheckCount > 0 ? ` · 已自动过滤设站定向核对 <b>${parsed.orientationCheckCount}</b> 笔` : '';
    const mergedBadge =
      parsed.mergedStationBlockCount > 0 ? ` · 已自动合并同站多套 <b>${parsed.mergedStationBlockCount}</b> 组` : '';
    const shiftBadge = built.stations.some((s) => s.hasCircleShift) ? ' · 已识别多套移度盘观测' : '';

    $('gsiSummaryBox').innerHTML = `
      <div class="notice ok">
        已解析 <b>${esc(parsed.format)}</b>${instBadge}${dateBadge}（共 ${parsed.totalLines} 行 · <b>${built.stations.length}</b> 个测站 · 观测方式：<b>${esc(methods)}</b>${checkBadge}${mergedBadge}${shiftBadge}）
      </div>
    `;

    renderStationTable();
    runOriginCheck(true);
    if (!fixedPoints.length) {
      runBowditch();
    }
  }

  function rebuildFromOverrides(forceLastClosing = false) {
    if (!gsiParsed) return;
    const prevClosing = new Map(rows.map((r) => [r.blockId, r.isClosingOrientation]));
    const built = G.buildTraverseFromGsi(gsiParsed, stationOverrides);
    rows = built.stations.map((st, idx) => ({
      blockId: st.blockId,
      station: st.station,
      bs: st.bs,
      fs: st.fs,
      targets: st.targets,
      methodLabel: st.methodLabel,
      sets: st.sets,
      flFrSetCount: st.flFrSetCount,
      max2CSec: st.max2CSec,
      setSpreadSec: st.setSpreadSec,
      maxHdSpreadMm: st.maxHdSpreadMm,
      angleDeg: st.meanAngleDeg,
      bsMeanHzDeg: st.bsMeanHzDeg,
      fsMeanHzDeg: st.fsMeanHzDeg,
      legDist: st.legDist,
      recipDiffMm: st.recipDiffMm,
      distSource: st.distSource,
      isClosingOrientation:
        forceLastClosing && idx === built.stations.length - 1 && mode === 'link'
          ? true
          : prevClosing.get(st.blockId) || false
    }));
    syncControlInputsFromRows(built.knownCoords);
    renderStationTable();
    runBowditch();
  }

  function renderStationTable() {
    const tbody = $('stationTableBody');
    $('stationCountHint').textContent = rows.length
      ? `共 ${rows.length} 站（悬停质控看 2C / 测回较差 / 测距散差，往返差见「② 检核报告」）`
      : '尚未导入测站';

    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="10" style="text-align:center; color:var(--text-muted); padding:14px;">请点击顶部「📂 导入 GSI」或加载示范样例</td></tr>';
      updateWorkspaceStatusBar();
      return;
    }

    const html = [];
    rows.forEach((r, idx) => {
      const targetOpts = (curVal) =>
        r.targets && r.targets.length
          ? r.targets.map((t) => `<option value="${esc(t)}"${t === curVal ? ' selected' : ''}>${esc(t)}</option>`).join('')
          : `<option value="${esc(curVal)}" selected>${esc(curVal)}</option>`;

      const methodCls = r.methodLabel.includes('FL+FR') ? 'tag-green' : r.methodLabel.includes('单盘') ? 'tag-amber' : 'tag-blue';
      const methodShort = r.methodLabel.replace(' (FL+FR)', '').replace(' (FL)', 'FL');

      const qcParts = [];
      if (r.max2CSec !== null) qcParts.push(`2C:${r.max2CSec.toFixed(1)}″`);
      if (r.setSpreadSec !== null) qcParts.push(`较差:${r.setSpreadSec.toFixed(1)}″`);
      if (Number.isFinite(r.maxHdSpreadMm) && r.maxHdSpreadMm > 0) qcParts.push(`测距散:${r.maxHdSpreadMm.toFixed(1)}mm`);
      const qcTip = qcParts.length ? qcParts.join(' · ') : r.distSource || '手动输入';

      const qcWarn =
        (r.max2CSec !== null && r.max2CSec > 20) ||
        (r.setSpreadSec !== null && r.setSpreadSec > 10) ||
        (Number.isFinite(r.maxHdSpreadMm) && r.maxHdSpreadMm > 5);
      const qcBadgeText =
        r.max2CSec !== null
          ? `${qcWarn ? '!' : '✓'} ${r.setSpreadSec !== null ? `Δ${r.setSpreadSec.toFixed(1)}″` : `2C:${r.max2CSec.toFixed(0)}″`}`
          : r.distSource || '—';

      const bsControl = r.targets && r.targets.length
        ? `<select class="table-select" data-row="${idx}" data-field="bs">${targetOpts(r.bs)}</select>`
        : `<input class="table-input" style="width:66px;" data-row="${idx}" data-field="bs" value="${esc(r.bs)}" />`;
      const fsControl = r.targets && r.targets.length
        ? `<select class="table-select" data-row="${idx}" data-field="fs">${targetOpts(r.fs)}</select>`
        : `<input class="table-input" style="width:66px;" data-row="${idx}" data-field="fs" value="${esc(r.fs)}" />`;

      html.push(`
        <tr>
          <td class="mono">${idx + 1}</td>
          <td><input class="table-input" style="width:68px; font-weight:700;" data-row="${idx}" data-field="station" value="${esc(r.station)}" /></td>
          <td><span class="tag ${methodCls}" title="${esc(r.methodLabel)}">${esc(methodShort)}</span></td>
          <td>${bsControl}</td>
          <td>${fsControl}</td>
          <td class="mono" title="${B.formatDMS(r.angleDeg, 1, true)}">
            <input class="table-input" style="width:88px;" data-row="${idx}" data-field="angle" value="${Number.isFinite(r.angleDeg) ? B.formatPackedDMS(r.angleDeg, 1, true) : ''}" />
          </td>
          <td class="mono" title="${esc(r.distSource || '')}">
            <input class="table-input" style="width:78px;" data-row="${idx}" data-field="dist" ${r.isClosingOrientation ? 'disabled placeholder="仅定向"' : ''} value="${!r.isClosingOrientation && Number.isFinite(r.legDist) ? r.legDist.toFixed(3) : ''}" />
          </td>
          <td class="mono" title="${esc(qcTip)}">
            <span class="tag ${qcWarn ? 'tag-amber' : 'tag-green'}">${esc(qcBadgeText)}</span>
          </td>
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
        html.push(`<tr class="detail-row"><td colspan="10"><div class="set-pill-list">${pills}</div></td></tr>`);
      }
    });

    tbody.innerHTML = html.join('');
    updateWorkspaceStatusBar();
  }

  /* ==================== Bowditch Solver & ESPG Dual-Grade Results ==================== */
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

    const res = B.solveBowditchTraverse({
      mode,
      startPoint: { e: startE, n: startN },
      endPoint: { e: endE, n: endN },
      startBsBearingDeg: startBrg,
      closingBearingDeg: Number.isFinite(endBrg) ? endBrg : null,
      setups: rows.map((r) => ({
        station: r.station,
        bs: r.bs,
        fs: r.fs,
        angleDeg: r.angleDeg,
        bsHzDeg: Number.isFinite(r.bsMeanHzDeg) ? r.bsMeanHzDeg : null,
        fsHzDeg: Number.isFinite(r.fsMeanHzDeg) ? r.fsMeanHzDeg : null,
        distToFs: r.isClosingOrientation ? null : r.legDist,
        isClosingOrientation: r.isClosingOrientation
      }))
    });

    if (!res.valid) {
      lastResult = null;
      lastEspgEval = null;
      msgBox.innerHTML = `<div class="notice warn">${esc(res.error)}</div>`;
      renderResults(null);
      return;
    }

    lastResult = res;
    lastEspgEval = E.evaluateTraverseEspg(res, rows, originCheckRes);
    renderResults(res);
  }

  function renderEspgCompliancePanel() {
    const box = $('espgComplianceBox');
    const summaryEl = $('espgDrawerSummary');
    if (!lastResult || !lastEspgEval) {
      box.innerHTML = '';
      if (summaryEl) summaryEl.textContent = '等待计算';
      return;
    }

    const ev = lastEspgEval;
    const p = ev.primary;
    const s = ev.secondary;
    if (summaryEl) {
      summaryEl.innerHTML = `${passTag(p.overallPass, 'Primary', 'Primary')} ${passTag(s.overallPass, 'Secondary', 'Secondary')}`;
    }
    const angValStr = ev.hasAngularClosure
      ? `${ev.angularMisclosureSec >= 0 ? '+' : ''}${ev.angularMisclosureSec.toFixed(1)}″`
      : '未闭合角';
    const fsValStr = `${ev.linearMisclosureMm.toFixed(1)} mm`;

    const originActual = ev.hasOriginCheck
      ? originCheckRes.checks
          .map((c) => {
            const maxAng = Math.max(...c.angleChecks.map((a) => Math.abs(a.angleDiffSec)));
            return `${c.fpStation}: Δβ=${maxAng.toFixed(1)}″`;
          })
          .join(' · ')
      : '未执行固定点预检';

    const arcsActual = p.minArcsObs !== null ? `最少 ${p.minArcsObs} 测回 (FL+FR)` : '手动输入';
    const spreadActual = p.maxAngleSpreadSec !== null ? `最大 ${p.maxAngleSpreadSec.toFixed(1)}″` : '单测回/N.A.';
    const hdSpreadActual = p.maxHdSpreadMm !== null ? `最大 ${p.maxHdSpreadMm.toFixed(1)} mm` : '—';
    const recipActual = p.maxRecipDiffMm !== null ? `最大 ${p.maxRecipDiffMm.toFixed(1)} mm` : '单向测距';

    box.innerHTML = `
      <div class="table-wrap" style="margin-top:0;">
        <table>
          <thead>
            <tr>
              <th>ESPG 第 3 章检核项目</th>
              <th>本次实测值</th>
              <th>Primary（主导线限差）</th>
              <th>Secondary（次导线限差）</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><b>Origin Check 固定点检核</b> (§3.5)</td>
              <td class="mono">${esc(originActual)}</td>
              <td class="mono">${passTag(p.originPass, 'PASS', 'FAIL', '待检')} <span style="color:var(--text-muted);">±5″ · 10mm+33ppm</span></td>
              <td class="mono">${passTag(s.originPass, 'PASS', 'FAIL', '待检')} <span style="color:var(--text-muted);">±60″/30″ · 15mm+100ppm</span></td>
            </tr>
            <tr>
              <td><b>Bowditch 角度闭合差 fβ</b> (§3.3.3)</td>
              <td class="mono"><b>${esc(angValStr)}</b> (n=${ev.n})</td>
              <td class="mono">${passTag(p.anglePass)} <span style="color:var(--text-muted);">±${p.angleTolSec.toFixed(1)}″ (10″√n)</span></td>
              <td class="mono">${passTag(s.anglePass)} <span style="color:var(--text-muted);">±${s.angleTolSec.toFixed(1)}″ (20″√n)</span></td>
            </tr>
            <tr>
              <td><b>Bowditch 全长闭合差 fs</b> (§3.3.3)</td>
              <td class="mono"><b>${esc(fsValStr)}</b> (S=${ev.totalLengthM.toFixed(1)}m)</td>
              <td class="mono">${passTag(p.linearPass)} <span style="color:var(--text-muted);">≤ ${p.linearTolMm.toFixed(1)} mm (5+S/15)</span></td>
              <td class="mono">${passTag(s.linearPass)} <span style="color:var(--text-muted);">≤ ${s.linearTolMm.toFixed(1)} mm (10+2S/15)</span></td>
            </tr>
            <tr>
              <td><b>外业测回数 / 测回较差</b> (§3.5.1a)</td>
              <td class="mono">${esc(arcsActual)} · ${esc(spreadActual)}</td>
              <td class="mono">${passTag(p.arcsPass !== false && p.spreadPass !== false ? (p.arcsPass === null ? null : true) : false)} <span style="color:var(--text-muted);">≥2 测回 · 较差 ≤10″</span></td>
              <td class="mono">${passTag(s.arcsPass)} <span style="color:var(--text-muted);">≥1 测回 · N.A.</span></td>
            </tr>
            <tr>
              <td><b>同边测距差 / 往返平距差</b> (§3.5.1b)</td>
              <td class="mono">${esc(hdSpreadActual)} · ${esc(recipActual)}</td>
              <td class="mono">${passTag(p.hdSpreadPass !== false && p.recipPass !== false ? (p.hdSpreadPass === null && p.recipPass === null ? null : true) : false)} <span style="color:var(--text-muted);">≤5 mm / ≤10 mm</span></td>
              <td class="mono">${passTag(s.hdSpreadPass !== false && s.recipPass !== false ? (s.hdSpreadPass === null && s.recipPass === null ? null : true) : false)} <span style="color:var(--text-muted);">≤5 mm / ≤10 mm</span></td>
            </tr>
            <tr>
              <td><b>导线总长 / 控制方位角站数</b> (§3.5.1)</td>
              <td class="mono">${ev.totalLengthM.toFixed(1)} m · ${ev.n} 站</td>
              <td class="mono">${passTag(p.lengthPass && p.stationCountPass)} <span style="color:var(--text-muted);">≤2,500 m · ≤8 站</span></td>
              <td class="mono">${passTag(s.lengthPass && s.stationCountPass)} <span style="color:var(--text-muted);">≤1,000 m · ≤15 站</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    `;
  }

  function getFinalAdjustedDataset(res) {
    if (!res || !res.valid) return null;
    const useTrigRl = isGlobalHeightEnabled();
    const estRlMap = useTrigRl
      ? E.estimateOptionalTrigHeights(
          res,
          originCheckRes ? originCheckRes.reciprocal : null,
          fixedPoints,
          fpAliases,
          gsiParsed
        )
      : new Map();

    const stations = res.adjustedStations.map((pt, idx) => {
      const m = fixedPoints.length ? E.matchFixedPointName(pt.name, fixedPoints, fpAliases) : null;
      const isControl = Boolean(m && m.fp) || pt.role === 'start' || pt.role === 'end' || pt.role === 'close-start';
      const mark = isControl ? 'OTSM' : 'NTSM';
      const displayName = m && m.fp ? m.fp.name : pt.name;
      let rl = null;
      if (m && m.fp && Number.isFinite(m.fp.rl)) {
        rl = m.fp.rl;
      } else if (useTrigRl && estRlMap.has(pt.name)) {
        rl = estRlMap.get(pt.name);
      }
      return {
        index: idx,
        rawName: pt.name,
        name: displayName,
        e: pt.e,
        n: pt.n,
        rl,
        rlIsEstimated: mark === 'NTSM' && rl !== null,
        mark,
        role: pt.role
      };
    });

    const legs = res.legResults.map((leg) => ({
      from: leg.from,
      to: leg.to,
      bearingDeg: leg.adjBearingFinal,
      bearingPacked: B.formatPackedDMS(leg.adjBearingFinal, 0, true),
      bearingDms: B.formatDMS(leg.adjBearingFinal, 1, true),
      distance: leg.adjDistFinal
    }));

    return { stations, legs, showRlCol: useTrigRl };
  }

  function renderFinalAdjustedSheet(res) {
    const headRow = $('finalSheetHeadRow');
    const tbody = $('finalSheetBody');
    const dec = coordDec();
    const ds = getFinalAdjustedDataset(res);

    if (!ds) {
      headRow.innerHTML = '<th>Station</th><th>Bearing (DD.MMSS)</th><th>Distance (m)</th><th>adj. Easting</th><th>adj. Northing</th><th>Mark</th>';
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:var(--text-muted); padding:14px;">点击「执行 Bowditch 平差」生成最终成果表</td></tr>';
      return;
    }

    const showRl = ds.showRlCol;
    headRow.innerHTML = `
      <th>Station</th>
      <th>Bearing (DD.MMSS)</th>
      <th>Distance (m)</th>
      <th>adj. Easting</th>
      <th>adj. Northing</th>
      ${showRl ? '<th>adj. RL (参考)</th>' : ''}
      <th>Mark</th>
    `;

    const html = [];
    for (let i = 0; i < ds.stations.length; i++) {
      const st = ds.stations[i];
      const markTag =
        st.mark === 'OTSM'
          ? '<span class="tag tag-green">OTSM</span>'
          : '<span class="tag tag-blue">NTSM</span>';
      const rlCell = showRl
        ? `<td class="mono">${Number.isFinite(st.rl) ? st.rl.toFixed(dec) : '—'}${st.rlIsEstimated ? ' <span style="font-size:10px; color:var(--text-muted);">(估)</span>' : ''}</td>`
        : '';

      html.push(`
        <tr class="stagger-stn">
          <td class="mono">${esc(st.name)}</td>
          <td class="mono"></td>
          <td class="mono"></td>
          <td class="mono">${st.e.toFixed(dec)}</td>
          <td class="mono">${st.n.toFixed(dec)}</td>
          ${rlCell}
          <td class="mono">${markTag}</td>
        </tr>
      `);

      if (i < ds.legs.length) {
        const leg = ds.legs[i];
        html.push(`
          <tr class="stagger-leg">
            <td class="mono"></td>
            <td class="mono" title="${esc(leg.bearingDms)}">${esc(leg.bearingPacked)}</td>
            <td class="mono">${leg.distance.toFixed(3)}</td>
            <td class="mono"></td>
            <td class="mono"></td>
            ${showRl ? '<td class="mono"></td>' : ''}
            <td class="mono"></td>
          </tr>
        `);
      }
    }

    tbody.innerHTML = html.join('');
  }

  function resolveDisplayPoint(name) {
    if (!name) return '';
    if (fixedPoints.length) {
      const m = E.matchFixedPointName(name, fixedPoints, fpAliases);
      if (m && m.fp) return m.fp.name;
    }
    return name;
  }

  function formatSignedPackedDms(deg) {
    if (!Number.isFinite(deg)) return '—';
    const raw = B.formatPackedDMS(deg, 0, false);
    if (raw === '0.0000' || raw.startsWith('-')) return raw;
    return `+${raw}`;
  }

  function renderAngularMisclosureSheet(res) {
    const tbody = $('angularCalcBody');
    const summaryEl = $('angularDrawerSummary');
    const formulaBox = $('angularFormulaBox');
    if (!tbody) return;

    if (!res || !res.valid || !Array.isArray(res.setupResults) || !res.setupResults.length) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:14px;">请先执行平差计算</td></tr>';
      if (summaryEl) summaryEl.textContent = '—';
      if (formulaBox) formulaBox.innerHTML = '';
      return;
    }

    const n = res.angleCount;
    const hasClosure = res.hasAngularClosure;
    const fBeta = res.angularMisclosureSec;
    const stepCorr = res.angleCorrPerStnSec;
    const totalCorr = res.totalAngleCorrSec;

    if (summaryEl) {
      if (hasClosure) {
        const fSign = fBeta >= 0 ? '+' : '';
        const cSign = stepCorr >= 0 ? '+' : '';
        const tSign = totalCorr >= 0 ? '+' : '';
        summaryEl.textContent = `fβ = ${fSign}${fBeta.toFixed(1)}″ · 共 ${n} 站 · 每站 ${cSign}${stepCorr.toFixed(1)}″ · ΣAdj = ${tSign}${totalCorr.toFixed(1)}″`;
      } else {
        summaryEl.textContent = `共 ${n} 站 · 无闭合定向边（未进行角度闭合平差）`;
      }
    }

    const html = [];
    res.setupResults.forEach((s, idx) => {
      const fromDisp = resolveDisplayPoint(s.station);
      const bsDisp = resolveDisplayPoint(s.bs);
      const fsDisp = resolveDisplayPoint(s.fs);

      const bsReadTxt = B.formatPackedDMS(s.bsHzDeg, 0, true);
      const bsReadTip = B.formatDMS(s.bsHzDeg, 1, true);
      const fsReadTxt = B.formatPackedDMS(s.fsHzDeg, 0, true);
      const fsReadTip = B.formatDMS(s.fsHzDeg, 1, true);
      const ornTxt = formatSignedPackedDms(s.ornCorrDeg);
      const ornTip = `${s.ornCorrDeg >= 0 ? '+' : ''}${B.formatDMS(s.ornCorrDeg, 1, false)}`;
      const backBrgTxt = B.formatPackedDMS(s.backOrientedBrgDeg, 0, true);
      const backBrgTip = B.formatDMS(s.backOrientedBrgDeg, 1, true);
      const unadjOutTxt = B.formatPackedDMS(s.unadjBearingDeg, 0, true);
      const unadjOutTip = B.formatDMS(s.unadjBearingDeg, 1, true);
      const adjOutTxt = B.formatPackedDMS(s.adjBearingDeg, 0, true);
      const adjOutTip = B.formatDMS(s.adjBearingDeg, 1, true);

      const isFirst = idx === 0;
      const isLastClosing = idx === res.setupResults.length - 1 && hasClosure;

      // Row 1 of station: Backsight row (matches Fig 1: Station name on first row only)
      html.push(`
        <tr class="bs-stn-start">
          <td class="mono bs-stn-col">${esc(fromDisp)}</td>
          <td class="mono">${esc(bsDisp)}</td>
          <td class="mono" title="${esc(bsReadTip)}">${esc(bsReadTxt)}</td>
          <td class="mono" title="${esc(ornTip)}">${esc(ornTxt)}</td>
          <td class="mono" title="${isFirst ? '' : esc(backBrgTip)}">${isFirst ? '' : esc(backBrgTxt)}</td>
          <td class="mono"></td>
          <td class="mono ${isFirst ? 'bs-ro-fix' : ''}" title="${isFirst ? '已知起算方位角 ' + esc(backBrgTip) : ''}">${isFirst ? esc(backBrgTxt) : ''}</td>
        </tr>
      `);

      // Row 2 of station: Foresight row with highlighted cumulative Adj & per-station equal share
      const cumSign = s.cumAngleCorrSec >= 0 ? '+' : '';
      const stepSign = s.angleCorrSec >= 0 ? '+' : '';
      const adjCellContent = hasClosure
        ? `${cumSign}${s.cumAngleCorrSec.toFixed(1)}″<span class="adj-step-sub">(${stepSign}${s.angleCorrSec.toFixed(1)}″)</span>`
        : '0.0″';
      const adjTip = hasClosure
        ? `第 ${idx + 1}/${n} 站：单站分权 ${stepSign}${s.angleCorrSec.toFixed(2)}″ · 累计改正 ${cumSign}${s.cumAngleCorrSec.toFixed(2)}″`
        : '无闭合定向边';

      html.push(`
        <tr>
          <td class="mono"></td>
          <td class="mono">${esc(fsDisp)}</td>
          <td class="mono" title="${esc(fsReadTip)}">${esc(fsReadTxt)}</td>
          <td class="mono" title="${esc(ornTip)}">${esc(ornTxt)}</td>
          <td class="mono" title="${esc(unadjOutTip)}">${esc(unadjOutTxt)}</td>
          <td class="mono adj-highlight" title="${esc(adjTip)}">${adjCellContent}</td>
          <td class="mono ${isLastClosing ? 'bs-ro-fix' : ''}" title="${isLastClosing ? '平差后闭合至已知方位角 ' + esc(adjOutTip) : esc(adjOutTip)}">${esc(adjOutTxt)}</td>
        </tr>
      `);
    });

    // Bottom highlighted Sum / Closure row
    if (hasClosure) {
      const tSign = totalCorr >= 0 ? '+' : '';
      const compTxt = B.formatPackedDMS(res.computedClosingBearing, 0, true);
      const targTxt = B.formatPackedDMS(res.targetClosingBearing, 0, true);
      html.push(`
        <tr class="sum-total-row">
          <td colspan="4" style="text-align:left;">Σ Total（共 ${n} 站等权平差汇总 · 推算闭合 vs 已知闭合）</td>
          <td class="mono" title="推算闭合方位角 ${B.formatDMS(res.computedClosingBearing, 1)}">${esc(compTxt)}</td>
          <td class="mono sum-accent" title="总分权改正 ΣAdj = -fβ">${tSign}${totalCorr.toFixed(1)}″</td>
          <td class="mono bs-ro-fix" title="已知闭合方位角 ${B.formatDMS(res.targetClosingBearing, 1)}">${esc(targTxt)}</td>
        </tr>
      `);
    } else {
      html.push(`
        <tr class="sum-total-row">
          <td colspan="5" style="text-align:left;">Σ Total（共 ${n} 站 · 未设置闭合已知方位角）</td>
          <td class="mono sum-accent">0.0″</td>
          <td class="mono">—</td>
        </tr>
      `);
    }

    tbody.innerHTML = html.join('');

    // Formula breakdown bar
    if (formulaBox) {
      if (hasClosure) {
        const fSign = fBeta >= 0 ? '+' : '';
        const stepSign = stepCorr >= 0 ? '+' : '';
        const tSign = totalCorr >= 0 ? '+' : '';
        formulaBox.innerHTML = `
          <div class="calc-formula-bar">
            <div class="formula-chip">
              <span class="f-lbl">闭合差公式：</span>
              <span>fβ = ${B.formatDMS(res.computedClosingBearing, 1)} − ${B.formatDMS(res.targetClosingBearing, 1)} =</span>
              <span class="f-val-hi">${fSign}${fBeta.toFixed(1)}″</span>
            </div>
            <div class="formula-chip">
              <span class="f-lbl">单站等权分摊：</span>
              <span>vβ = −fβ / ${n} =</span>
              <span class="f-val-hi">${stepSign}${stepCorr.toFixed(2)}″ / 站</span>
            </div>
            <div class="formula-chip">
              <span class="f-lbl">总分权改正校验：</span>
              <span>Σvβ = ${n} × (${stepSign}${stepCorr.toFixed(2)}″) =</span>
              <span class="f-val-ok">${tSign}${totalCorr.toFixed(1)}″</span>
            </div>
            <div class="formula-chip">
              <span class="f-lbl">ESPG 限差：</span>
              <span>P: ±${res.espg.primary.angleTolSec.toFixed(1)}″ · S: ±${res.espg.secondary.angleTolSec.toFixed(1)}″</span>
            </div>
          </div>
        `;
      } else {
        formulaBox.innerHTML = `
          <div class="calc-formula-bar">
            <div class="formula-chip">
              <span class="f-lbl">提示：</span>
              <span>当前导线未设置闭合已知方位角，仅进行了顺推方位角计算（无角度闭合差 fβ 分配）。</span>
            </div>
          </div>
        `;
      }
    }
  }

  function buildLinearPlainTextReport(res) {
    if (!res || !res.valid) return '';
    const dec = coordDec();
    const ds = getFinalAdjustedDataset(res);
    const padL = (s, w) => String(s).padStart(w, ' ');
    const padR = (s, w) => String(s).padEnd(w, ' ');
    const line = '-'.repeat(72);
    const out = [
      "TRAVERSE BY BOWDITCH'S RULE",
      line,
      `${padR('STATION', 12)} ${padL('BEARING', 10)} ${padL('DISTANCE', 10)} ${padL('EASTING', 12)} ${padL('NORTHING', 12)}  MARK`,
      line
    ];
    for (let i = 0; i < ds.stations.length; i++) {
      const st = ds.stations[i];
      out.push(
        `${padR(st.name, 12)} ${padL('', 10)} ${padL('', 10)} ${padL(st.e.toFixed(dec), 12)} ${padL(st.n.toFixed(dec), 12)}  ${st.mark}`
      );
      if (i < res.legResults.length) {
        const leg = res.legResults[i];
        const brg = B.formatPackedDMS(leg.adjBearingDeg, 0, true);
        const vEmm = leg.corrE * 1000;
        const vNmm = leg.corrN * 1000;
        const corrNote = `vE:${vEmm >= 0 ? '+' : ''}${vEmm.toFixed(1)}mm vN:${vNmm >= 0 ? '+' : ''}${vNmm.toFixed(1)}mm`;
        out.push(
          `${padR('', 12)} ${padL(brg, 10)} ${padL(leg.distance.toFixed(3), 10)}  ${corrNote}`
        );
      }
    }
    const fEStr = `${res.misclosureE >= 0 ? '+' : ''}${res.misclosureE.toFixed(dec)}`;
    const fNStr = `${res.misclosureN >= 0 ? '+' : ''}${res.misclosureN.toFixed(dec)}`;
    out.push(`${padL('Misclosure :', 34)} ${padL(fEStr, 12)} ${padL(fNStr, 12)}`);
    out.push('');
    const fsM = res.linearMisclosure.toFixed(3);
    const allowP = (res.espg.primary.linearTolMm / 1000).toFixed(3);
    const allowS = (res.espg.secondary.linearTolMm / 1000).toFixed(3);
    const accStr = Number.isFinite(res.precisionDenom) ? `1 in ${Math.round(res.precisionDenom)}` : '1 in Inf';
    out.push(`Linear Misclosure : ${padL(fsM, 8)}   (Allowable: Primary=${allowP} / Secondary=${allowS})`);
    out.push(`Total Distance    : ${padL(res.totalDistance.toFixed(3), 8)}`);
    out.push(`Accuracy          : ${accStr}`);
    return out.join('\n');
  }

  function renderLinearMisclosureSheet(res) {
    const tbody = $('resultTableBody');
    const summaryEl = $('linearDrawerSummary');
    const formulaBox = $('linearFormulaBox');
    if (!tbody) return;

    const dec = coordDec();
    if (!res || !res.valid || !Array.isArray(res.legResults) || !res.legResults.length) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:14px;">请完善测站与控制点参数后计算</td></tr>';
      if (summaryEl) summaryEl.textContent = '—';
      if (formulaBox) formulaBox.innerHTML = '';
      return;
    }

    const ds = getFinalAdjustedDataset(res);
    const fEmm = res.misclosureE * 1000;
    const fNmm = res.misclosureN * 1000;
    const sumVeMm = res.sumCorrE * 1000;
    const sumVnMm = res.sumCorrN * 1000;
    const fsM = res.linearMisclosure;
    const fsMm = res.linearMisclosureMm;
    const accText = Number.isFinite(res.precisionDenom) ? `1 in ${Math.round(res.precisionDenom)}` : '1 in ∞';
    const allowPm = (res.espg.primary.linearTolMm / 1000).toFixed(3);
    const allowSm = (res.espg.secondary.linearTolMm / 1000).toFixed(3);

    if (summaryEl) {
      summaryEl.textContent =
        `Linear Misclosure=${fsM.toFixed(3)}m (${accText}) · fE=${fEmm >= 0 ? '+' : ''}${fEmm.toFixed(1)}mm / fN=${fNmm >= 0 ? '+' : ''}${fNmm.toFixed(1)}mm`;
    }

    const rowsHtml = [];
    for (let i = 0; i < ds.stations.length; i++) {
      const st = ds.stations[i];
      const rawPt = res.adjustedStations[i];
      const rawTip = rawPt ? `平差前坐标 Raw E=${rawPt.rawE.toFixed(dec)}, Raw N=${rawPt.rawN.toFixed(dec)}` : '';
      const markTag =
        st.mark === 'OTSM'
          ? '<span class="tag tag-green">OTSM</span>'
          : '<span class="tag tag-blue">NTSM</span>';

      rowsHtml.push(`
        <tr class="stagger-stn" title="${esc(rawTip)}">
          <td class="mono">${esc(st.name)}</td>
          <td class="mono"></td>
          <td class="mono"></td>
          <td class="mono">${st.e.toFixed(dec)}</td>
          <td class="mono">${st.n.toFixed(dec)}</td>
          <td class="mono"></td>
          <td class="mono">${markTag}</td>
        </tr>
      `);

      if (i < res.legResults.length) {
        const leg = res.legResults[i];
        const wPct = (leg.weight * 100).toFixed(1);
        const vEmm = leg.corrE * 1000;
        const vNmm = leg.corrN * 1000;
        const brgPacked = B.formatPackedDMS(leg.adjBearingDeg, 0, true);
        const brgDms = B.formatDMS(leg.adjBearingDeg, 1, true);
        const legTip =
          `Raw ΔE=${leg.rawDE >= 0 ? '+' : ''}${leg.rawDE.toFixed(4)}m, Raw ΔN=${leg.rawDN >= 0 ? '+' : ''}${leg.rawDN.toFixed(4)}m · ` +
          `权重 ${leg.distance.toFixed(3)}/${res.totalDistance.toFixed(3)} (${wPct}%) · ` +
          `Adj ΔE=${leg.adjDE >= 0 ? '+' : ''}${leg.adjDE.toFixed(4)}m, Adj ΔN=${leg.adjDN >= 0 ? '+' : ''}${leg.adjDN.toFixed(4)}m`;

        rowsHtml.push(`
          <tr class="stagger-leg" title="${esc(legTip)}">
            <td class="mono"></td>
            <td class="mono" title="${esc(brgDms)}">${esc(brgPacked)}</td>
            <td class="mono">${leg.distance.toFixed(3)}<span class="adj-step-sub">(${wPct}%)</span></td>
            <td class="mono"></td>
            <td class="mono"></td>
            <td class="mono adj-highlight">vE ${vEmm >= 0 ? '+' : ''}${vEmm.toFixed(1)} / vN ${vNmm >= 0 ? '+' : ''}${vNmm.toFixed(1)}</td>
            <td class="mono"></td>
          </tr>
        `);
      }
    }

    // Bottom Highlighted Misclosure & Sum Row (matches reference image directly under closing station)
    rowsHtml.push(`
      <tr class="sum-total-row">
        <td class="mono" colspan="2" style="text-align:right;">Misclosure :</td>
        <td class="mono" title="导线总长 ΣD = ${res.totalDistance.toFixed(3)} m (100.0%)">${res.totalDistance.toFixed(3)}</td>
        <td class="mono sum-accent" title="东向闭合差 fE = ΣΔE − ΔE已知 = ${fEmm >= 0 ? '+' : ''}${fEmm.toFixed(1)} mm">${res.misclosureE >= 0 ? '+' : ''}${res.misclosureE.toFixed(dec)}</td>
        <td class="mono sum-accent" title="北向闭合差 fN = ΣΔN − ΔN已知 = ${fNmm >= 0 ? '+' : ''}${fNmm.toFixed(1)} mm">${res.misclosureN >= 0 ? '+' : ''}${res.misclosureN.toFixed(dec)}</td>
        <td class="mono sum-accent" title="总分权改正校验 ΣvE = -fE, ΣvN = -fN">ΣvE ${sumVeMm >= 0 ? '+' : ''}${sumVeMm.toFixed(1)} / ΣvN ${sumVnMm >= 0 ? '+' : ''}${sumVnMm.toFixed(1)}</td>
        <td class="mono">Σ Total</td>
      </tr>
    `);

    tbody.innerHTML = rowsHtml.join('');

    if (formulaBox) {
      formulaBox.innerHTML = `
        <pre class="bowditch-report-pre">Linear Misclosure : <span class="rep-hi">${fsM.toFixed(3)} m</span>  (${fsMm.toFixed(1)} mm)   (Allowable: Primary = ${allowPm} m / Secondary = ${allowSm} m)
Total Distance    : <span class="rep-ok">${res.totalDistance.toFixed(3)} m</span>   (${res.legResults.length} legs · ΣWeight = 100.0%)
Accuracy          : <span class="rep-hi">${esc(accText)}</span>   ·   ΣvE = ${sumVeMm >= 0 ? '+' : ''}${sumVeMm.toFixed(1)} mm , ΣvN = ${sumVnMm >= 0 ? '+' : ''}${sumVnMm.toFixed(1)} mm</pre>
      `;
    }
  }

  function renderResults(res) {
    if (!res) {
      ['kpi-ang', 'kpi-en', 'kpi-fs', 'kpi-ratio', 'kpi-len'].forEach((id) => {
        $(id).textContent = '—';
        $(id).className = 'kpi-v';
      });
      $('espgComplianceBox').innerHTML = '';
      if ($('espgDrawerSummary')) $('espgDrawerSummary').textContent = '等待计算';
      renderFinalAdjustedSheet(null);
      renderAngularMisclosureSheet(null);
      renderLinearMisclosureSheet(null);
      D.drawTraverse($('traverseCanvas'), null);
      updateWorkspaceStatusBar();
      return;
    }

    const ev = lastEspgEval;

    // KPI 1: Angular misclosure
    if (res.hasAngularClosure) {
      const sign = res.angularMisclosureSec >= 0 ? '+' : '';
      $('kpi-ang').textContent = `${sign}${res.angularMisclosureSec.toFixed(1)}″`;
      const angCls = ev.primary.anglePass ? 'ok' : ev.secondary.anglePass ? 'warn' : 'err';
      $('kpi-ang').className = `kpi-v ${angCls}`;
      $('kpi-ang-sub').textContent = `P:±${ev.primary.angleTolSec.toFixed(1)}″ · S:±${ev.secondary.angleTolSec.toFixed(1)}″ · 均${res.angleCorrPerStnSec >= 0 ? '+' : ''}${res.angleCorrPerStnSec.toFixed(1)}″`;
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
    const fsCls = ev.primary.linearPass ? 'ok' : ev.secondary.linearPass ? 'warn' : 'err';
    $('kpi-fs').textContent = `${(res.linearMisclosure * 1000).toFixed(1)} mm`;
    $('kpi-fs').className = `kpi-v ${fsCls}`;
    $('kpi-fs-sub').textContent = `P≤${ev.primary.linearTolMm.toFixed(1)}mm · S≤${ev.secondary.linearTolMm.toFixed(1)}mm`;

    // KPI 4: Relative Precision (evaluated directly against HK ESPG Chapter 3 Primary / Secondary linear limits)
    const ratioStr = Number.isFinite(res.precisionDenom) ? `1 : ${Math.round(res.precisionDenom).toLocaleString()}` : '1 : ∞';
    const primEqDenom = ev.primary.linearTolMm > 0 ? Math.round(res.totalDistance / (ev.primary.linearTolMm / 1000)) : 0;
    const secEqDenom = ev.secondary.linearTolMm > 0 ? Math.round(res.totalDistance / (ev.secondary.linearTolMm / 1000)) : 0;
    $('kpi-ratio').textContent = ratioStr;
    $('kpi-ratio').className = `kpi-v ${fsCls}`;
    $('kpi-ratio-sub').textContent = `ESPG 等效 P≥1:${primEqDenom.toLocaleString()} · S≥1:${secEqDenom.toLocaleString()}`;

    // KPI 5: Total Length & ESPG Grade
    $('kpi-len').textContent = `${res.totalDistance.toFixed(3)} m`;
    const gradeCls = ev.primary.overallPass ? 'ok' : ev.secondary.overallPass ? 'warn' : 'err';
    $('kpi-len').className = `kpi-v ${gradeCls}`;
    $('kpi-status-sub').textContent = ev.primary.overallPass
      ? '✓ ESPG Primary & Secondary 均合格'
      : ev.secondary.overallPass
        ? '✓ 符合 ESPG Secondary（未达 Primary）'
        : '✕ 存在超出 ESPG Secondary 项';

    renderEspgCompliancePanel();
    renderFinalAdjustedSheet(res);
    renderAngularMisclosureSheet(res);
    renderLinearMisclosureSheet(res);
    D.drawTraverse($('traverseCanvas'), res);
    updateWorkspaceStatusBar();
  }

  /* ==================== Exports ==================== */
  function exportOriginCheckCSV() {
    const hasOrigin = Boolean(originCheckRes && originCheckRes.valid && originCheckRes.checks.length);
    const hasRecip = Boolean(originCheckRes && originCheckRes.reciprocal && originCheckRes.reciprocal.legs.length);
    if (!hasOrigin && !hasRecip) {
      return showToast('暂无可导出的固定点或往返检核结果');
    }
    const lines = [
      '=== HK ESPG (2025) Chapter 3 §3.5 Origin Check & Reciprocal Leg QC ===',
      `Scale_Factor,${(originCheckRes.scaleFactor || 1).toFixed(6)}`
    ];

    if (hasOrigin) {
      lines.push(
        `Overall_Primary_Status,${originCheckRes.overallPrimaryPass ? 'PASS' : 'FAIL'}`,
        `Overall_Secondary_Status,${originCheckRes.overallSecondaryPass ? 'PASS' : 'FAIL'}`,
        '',
        '--- 1) Included Horizontal Angle Check ---',
        ['Role', 'Station_FP', 'From_FP', 'To_FP', 'Calc_Angle', 'Obs_Angle', 'Diff(sec)', 'Max_2C(sec)', 'Primary_Tol(sec)', 'Primary_Status', 'Secondary_Tol(sec)', 'Secondary_Status'].join(',')
      );

      for (const chk of originCheckRes.checks) {
        for (const a of chk.angleChecks) {
          lines.push([
            chk.role,
            chk.fpStation,
            a.fromFp,
            a.toFp,
            B.formatDMS(a.calcAngleDeg, 1),
            B.formatDMS(a.obsAngleDeg, 1),
            a.angleDiffSec.toFixed(1),
            a.max2CSec.toFixed(1),
            a.primAngleTolSec,
            a.primaryAnglePass ? 'PASS' : 'FAIL',
            a.secAngleTolSec,
            a.secondaryAnglePass ? 'PASS' : 'FAIL'
          ].join(','));
        }
      }

      lines.push('', '--- 2) Fixed Point Bearing & Distance Check ---');
      lines.push(['Station_FP', 'Target_FP', 'Calc_Bearing', 'Obs_Bearing', 'Diff_Brg(sec)', 'Calc_HD(m)', 'Obs_HD(m)', 'Diff_HD(mm)', 'Primary_HD_Tol(mm)', 'Primary_HD', 'Secondary_HD_Tol(mm)', 'Secondary_HD', 'Ref_Diff_RL(mm)'].join(','));
      for (const chk of originCheckRes.checks) {
        for (const r of chk.rayChecks) {
          lines.push([
            chk.fpStation,
            r.fpName,
            B.formatDMS(r.calcBrgDeg, 1),
            B.formatDMS(r.obsHzDeg, 1),
            r.brgDiffSec !== null ? r.brgDiffSec.toFixed(1) : '',
            r.calcHd.toFixed(4),
            Number.isFinite(r.obsHd) ? r.obsHd.toFixed(4) : '',
            r.distDiffMm !== null ? r.distDiffMm.toFixed(1) : '',
            r.primDistTolMm.toFixed(1),
            r.primaryDistPass ? 'PASS' : 'FAIL',
            r.secDistTolMm.toFixed(1),
            r.secondaryDistPass ? 'PASS' : 'FAIL',
            r.heightDiffMm !== null ? r.heightDiffMm.toFixed(1) : ''
          ].join(','));
        }
      }
    }

    if (hasRecip) {
      lines.push('', '--- 3) Reciprocal Leg Check (ESPG §3.5.1b, QC Only) ---');
      lines.push(['From_Stn', 'To_Stn', 'Setup_Pair', 'Fwd_HD(m)', 'Bwd_HD(m)', 'Mean_HD(m)', 'Diff_HD(mm)', 'ESPG_10mm_Status', 'Recip_Brg_Diff(sec)', 'Ref_Trig_dH_Closure(mm)'].join(','));
      for (const l of originCheckRes.reciprocal.legs) {
        lines.push([
          l.fromLabel,
          l.toLabel,
          `#${l.fromSetupNo}<->#${l.toSetupNo}`,
          Number.isFinite(l.fwdHd) ? l.fwdHd.toFixed(4) : '',
          Number.isFinite(l.bwdHd) ? l.bwdHd.toFixed(4) : '',
          Number.isFinite(l.meanHd) ? l.meanHd.toFixed(4) : '',
          l.hdDiffMm !== null ? l.hdDiffMm.toFixed(1) : '',
          l.hdPass ? 'PASS' : 'FAIL',
          l.brgDiffSec !== null ? l.brgDiffSec.toFixed(1) : '',
          l.dhClosureMm !== null ? l.dhClosureMm.toFixed(1) : ''
        ].join(','));
      }
    }

    triggerDownload('\uFEFF' + lines.join('\r\n'), `origin_reciprocal_check_espg_${new Date().toISOString().slice(0, 10)}.csv`);
    showToast('已导出 ESPG 固定点与往返检核报告 CSV');
  }

  function exportFinalSheetCSV() {
    if (!lastResult) return showToast('请先执行 Bowditch 平差');
    const dec = coordDec();
    const ds = getFinalAdjustedDataset(lastResult);
    const showRl = ds.showRlCol;
    const header = showRl
      ? ['Station', 'Bearing', 'Distance', 'adj.Easting', 'adj.Northing', 'adj.RL', 'Mark']
      : ['Station', 'Bearing', 'Distance', 'adj.Easting', 'adj.Northing', 'Mark'];
    const lines = [header.join(',')];

    for (let i = 0; i < ds.stations.length; i++) {
      const st = ds.stations[i];
      const stRow = showRl
        ? [st.name, '', '', st.e.toFixed(dec), st.n.toFixed(dec), Number.isFinite(st.rl) ? st.rl.toFixed(dec) : '', st.mark]
        : [st.name, '', '', st.e.toFixed(dec), st.n.toFixed(dec), st.mark];
      lines.push(stRow.join(','));

      if (i < ds.legs.length) {
        const leg = ds.legs[i];
        const legRow = showRl
          ? ['', leg.bearingPacked, leg.distance.toFixed(3), '', '', '', '']
          : ['', leg.bearingPacked, leg.distance.toFixed(3), '', '', ''];
        lines.push(legRow.join(','));
      }
    }

    triggerDownload('\uFEFF' + lines.join('\r\n'), `final_adjusted_traverse_${new Date().toISOString().slice(0, 10)}.csv`);
    showToast('已导出香港标准交错式最终成果表 CSV');
  }

  function exportCustomCoords() {
    if (!lastResult) return showToast('请先执行 Bowditch 平差');
    const dec = coordDec();
    const ds = getFinalAdjustedDataset(lastResult);
    const order = $('exportCoordOrder').value; // P_E_N | P_N_E | P_E_N_RL | P_N_E_RL
    const delimMode = $('exportCoordDelim').value; // csv | tab | space
    const scope = $('exportCoordScope').value; // all | ntsm
    const includeHeader = $('exportIncludeHeader').checked;
    const includeMark = $('exportIncludeMark').checked;

    const delim = delimMode === 'tab' ? '\t' : delimMode === 'space' ? ' ' : ',';
    const ext = delimMode === 'csv' ? 'csv' : 'txt';
    const mime = delimMode === 'csv' ? 'text/csv;charset=utf-8;' : 'text/plain;charset=utf-8;';

    // Deduplicate stations (e.g. closed loop returning to start station)
    const seen = new Set();
    let pts = ds.stations.filter((st) => {
      if (seen.has(st.name)) return false;
      seen.add(st.name);
      return true;
    });
    if (scope === 'ntsm') {
      pts = pts.filter((st) => st.mark === 'NTSM');
    }
    if (!pts.length) return showToast('当前筛选范围内没有可导出的站点');

    const colMap = {
      P_E_N: ['P', 'E', 'N'],
      P_N_E: ['P', 'N', 'E'],
      P_E_N_RL: ['P', 'E', 'N', 'RL'],
      P_N_E_RL: ['P', 'N', 'E', 'RL']
    };
    const cols = [...(colMap[order] || ['P', 'E', 'N'])];
    if (includeMark) cols.push('Mark');

    const lines = [];
    if (includeHeader) lines.push(cols.join(delim));

    for (const st of pts) {
      const vals = cols.map((c) => {
        if (c === 'P') return st.name;
        if (c === 'E') return st.e.toFixed(dec);
        if (c === 'N') return st.n.toFixed(dec);
        if (c === 'RL') return Number.isFinite(st.rl) ? st.rl.toFixed(dec) : '';
        if (c === 'Mark') return st.mark;
        return '';
      });
      lines.push(vals.join(delim));
    }

    const fmtTag = order.toLowerCase();
    triggerDownload('\uFEFF' + lines.join('\r\n'), `traverse_coords_${fmtTag}_${new Date().toISOString().slice(0, 10)}.${ext}`, mime);
    showToast(`已导出 ${order.replace(/_/g, ' ')}（${pts.length} 点 · .${ext.toUpperCase()}）`);
  }

  function exportBowditchCSV() {
    if (!lastResult) return showToast('请先执行 Bowditch 平差');
    const dec = coordDec();
    const ev = lastEspgEval;
    const lines = [
      '=== Bowditch Adjustment & HK ESPG (2025) Chapter 3 Compliance ===',
      `Angular_Misclosure(sec),${lastResult.hasAngularClosure ? lastResult.angularMisclosureSec.toFixed(1) : 'N.A.'},Primary_Tol(sec),${ev.primary.angleTolSec.toFixed(1)},Primary,${ev.primary.anglePass ? 'PASS' : 'FAIL'},Secondary_Tol(sec),${ev.secondary.angleTolSec.toFixed(1)},Secondary,${ev.secondary.anglePass ? 'PASS' : 'FAIL'}`,
      `Linear_Misclosure(mm),${(lastResult.linearMisclosure * 1000).toFixed(1)},Primary_Tol(mm),${ev.primary.linearTolMm.toFixed(1)},Primary,${ev.primary.linearPass ? 'PASS' : 'FAIL'},Secondary_Tol(mm),${ev.secondary.linearTolMm.toFixed(1)},Secondary,${ev.secondary.linearPass ? 'PASS' : 'FAIL'}`,
      `Overall_ESPG_Primary,${ev.primary.overallPass ? 'PASS' : 'FAIL'},Overall_ESPG_Secondary,${ev.secondary.overallPass ? 'PASS' : 'FAIL'}`,
      '',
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
    triggerDownload('\uFEFF' + lines.join('\r\n'), `bowditch_espg_report_${new Date().toISOString().slice(0, 10)}.csv`);
    showToast('已导出 Bowditch + ESPG 评定计算表 CSV');
  }

  function exportStationsForKsheet(delim) {
    if (!lastResult) return showToast('请先执行 Bowditch 平差');
    const dec = coordDec();
    const ds = getFinalAdjustedDataset(lastResult);
    const header = ['Station', 'X(Easting)', 'Y(Northing)', 'Z(Reduced Level)', 'Note'].join(delim);
    const lines = [header];
    const seen = new Set();
    for (const st of ds.stations) {
      if (seen.has(st.name)) continue;
      seen.add(st.name);
      const rlStr = Number.isFinite(st.rl) ? st.rl.toFixed(dec) : '';
      lines.push([st.name, st.e.toFixed(dec), st.n.toFixed(dec), rlStr, st.mark].join(delim));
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
    let activeTab = 'setup';

    function switchTab(tabName) {
      if (!['setup', 'check', 'result'].includes(tabName)) return;
      activeTab = tabName;
      document.querySelectorAll('.tab-btn[data-tab]').forEach((btn) => {
        const isOn = btn.dataset.tab === tabName;
        btn.classList.toggle('active', isOn);
        btn.setAttribute('aria-selected', String(isOn));
      });
      document.querySelectorAll('.tab-panel').forEach((panel) => {
        panel.classList.toggle('active', panel.id === `tabPanel-${tabName}`);
      });
      if (tabName === 'result' && lastResult) {
        requestAnimationFrame(() => D.drawTraverse($('traverseCanvas'), lastResult));
      }
    }

    function openMappingDrawer() {
      $('mappingDrawerBackdrop').classList.remove('hidden');
      $('mappingDrawer').classList.add('open');
      $('mappingDrawer').setAttribute('aria-hidden', 'false');
    }

    function closeMappingDrawer() {
      $('mappingDrawer').classList.remove('open');
      $('mappingDrawer').setAttribute('aria-hidden', 'true');
      $('mappingDrawerBackdrop').classList.add('hidden');
    }

    function closeAllDropdowns() {
      document.querySelectorAll('details.menu-dropdown[open]').forEach((d) => {
        d.removeAttribute('open');
      });
    }

    // Tab clicks
    document.querySelectorAll('.tab-btn[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Clickable KPI cards -> open and scroll to Angular / Linear / ESPG calculation drawers
    document.querySelectorAll('.kpi-clickable[data-jump-drawer]').forEach((card) => {
      card.addEventListener('click', () => {
        const targetId = card.dataset.jumpDrawer;
        const drawer = $(targetId);
        if (!drawer) return;
        drawer.open = true;
        drawer.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });

    // Mapping drawer open/close
    $('openMappingDrawerBtn').addEventListener('click', openMappingDrawer);
    $('closeMappingDrawerBtn').addEventListener('click', closeMappingDrawer);
    $('mappingDrawerBackdrop').addEventListener('click', closeMappingDrawer);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeMappingDrawer();
        closeAllDropdowns();
      }
    });

    // Auto-close dropdown menus on item click or outside click
    document.addEventListener('click', (e) => {
      if (e.target.closest('.menu-item')) {
        closeAllDropdowns();
        return;
      }
      if (!e.target.closest('details.menu-dropdown')) {
        closeAllDropdowns();
      }
    });

    // Theme toggle
    $('themeToggleBtn').addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', next);
      $('themeToggleBtn').textContent = next === 'dark' ? '☀' : '◐';
      if (lastResult && activeTab === 'result') D.drawTraverse($('traverseCanvas'), lastResult);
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
        updateAdvControlSummary();
      });
    });
    ['ctrl-end-e', 'ctrl-end-n', 'ctrl-ro-end-e', 'ctrl-ro-end-n'].forEach((id) => {
      $(id).addEventListener('input', () => {
        autoCalcOrientationFromRO(false);
        updateAdvControlSummary();
      });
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

    // Fixed Point CSV/TXT upload
    $('fpFileInput').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await readFileAutoEncoding(file);
        $('fixedPointsArea').value = text;
        fpAliases = {};
        runOriginCheck(false);
      } catch (err) {
        showToast(err.message || '读取固定点文件失败', 3000);
      }
    });

    // Auto-check when user finishes editing/pasting Fixed Points
    let lastFpText = '';
    $('fixedPointsArea').addEventListener('focus', () => {
      lastFpText = $('fixedPointsArea').value;
    });
    $('fixedPointsArea').addEventListener('blur', () => {
      if ($('fixedPointsArea').value !== lastFpText) {
        fpAliases = {};
        runOriginCheck(true);
      }
    });

    // Unified Action Bar & Origin Check controls
    $('runAllBtn').addEventListener('click', () => {
      if (gsiParsed && gsiParsed.valid) {
        runOriginCheck(false);
      } else {
        runBowditch();
        showToast('已完成平差重算');
      }
    });
    $('runOriginCheckBtn').addEventListener('click', () => runOriginCheck(false));
    $('applyRecommendedRoBtn').addEventListener('click', applyRecommendedRoToTraverse);
    $('applyRecommendedRoBtn2').addEventListener('click', applyRecommendedRoToTraverse);
    $('exportOriginCsvBtn').addEventListener('click', exportOriginCheckCSV);
    $('clearFpBtn').addEventListener('click', () => {
      $('fixedPointsArea').value = '';
      fpAliases = {};
      fixedPoints = [];
      originCheckRes = null;
      runOriginCheck(true);
    });
    $('originScaleFactor').addEventListener('change', () => {
      if (gsiParsed) runOriginCheck(true);
    });

    // Unified global 2+1 optional height switch
    $('optGlobalHeight').addEventListener('change', () => {
      renderOriginCheckResults();
      if (lastResult) renderFinalAdjustedSheet(lastResult);
    });

    $('fpMappingBox').addEventListener('change', (e) => {
      const sel = e.target.closest('select[data-fp-alias]');
      if (!sel) return;
      fpAliases[sel.dataset.fpAlias] = sel.value;
      runOriginCheck(true);
    });

    // GSI paste panel
    $('toggleGsiPasteBtn').addEventListener('click', () => {
      switchTab('setup');
      const panel = $('gsiPastePanel');
      panel.classList.remove('hidden');
      $('gsiPasteArea').focus();
    });
    $('cancelGsiPasteBtn').addEventListener('click', () => $('gsiPastePanel').classList.add('hidden'));
    $('parseGsiPasteBtn').addEventListener('click', () => {
      loadGsiText($('gsiPasteArea').value);
      $('gsiPastePanel').classList.add('hidden');
    });

    // Built-in samples
    $('sampleTs10Btn').addEventListener('click', () => {
      loadGsiText(SAMPLES.ts10Real.text, SAMPLES.ts10Real.mode, SAMPLES.ts10Real.fixedPointsText);
      showToast('已加载：Leica TS10 GSI-8 实测样例 + 6 个 HK1980 Fixed Point');
    });
    $('sampleLink2Btn').addEventListener('click', () => {
      loadGsiText(SAMPLES.link2.text, SAMPLES.link2.mode, SAMPLES.link2.fixedPointsText);
      showToast('已加载：附合导线 (2测回 FL+FR, GSI-16)');
    });
    $('sampleLoop1Btn').addEventListener('click', () => {
      loadGsiText(SAMPLES.loop1.text, SAMPLES.loop1.mode, SAMPLES.loop1.fixedPointsText);
      showToast('已加载：闭合导线 (1测回 FL+FR, GSI-8)');
    });
    $('sampleSingleFlBtn').addEventListener('click', () => {
      loadGsiText(SAMPLES.singleFl.text, SAMPLES.singleFl.mode, SAMPLES.singleFl.fixedPointsText);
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
        flFrSetCount: 0,
        max2CSec: null,
        setSpreadSec: null,
        maxHdSpreadMm: null,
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
      fpAliases = {};
      originCheckRes = null;
      expandedRows.clear();
      rows = [];
      lastResult = null;
      lastEspgEval = null;
      $('gsiSummaryBox').innerHTML =
        '<div class="notice info" style="margin-top:0;">点击顶部「📂 导入 GSI」或「示范 / 粘贴」载入全站仪原始数据。</div>';
      renderPointMappingSidebar(null);
      $('originCheckResultBox').innerHTML =
        '<div class="notice info">导入 GSI 并输入已知固定点后，自动检核起闭夹角、方位角差、边长误差及相邻测站往返平距差。</div>';
      $('solveMsgBox').innerHTML = '';
      renderStationTable();
      renderResults(null);
      updateAdvControlSummary();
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
          syncControlInputsFromRows(gsiParsed ? gsiParsed.knownCoords : []);
          runBowditch();
        }
      } else if (field === 'station') {
        r.station = el.value.trim();
        syncControlInputsFromRows(gsiParsed ? gsiParsed.knownCoords : []);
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
        syncControlInputsFromRows(gsiParsed ? gsiParsed.knownCoords : []);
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

    $('runBowditchBtn').addEventListener('click', () => {
      runBowditch();
      showToast('已按新参数重新平差');
    });
    $('coord-decimals').addEventListener('change', () => {
      updateAdvControlSummary();
      if (lastResult) renderResults(lastResult);
    });
    $('exportQuickBtn').addEventListener('click', exportCustomCoords);
    $('copyLinearReportBtn').addEventListener('click', async () => {
      if (!lastResult) return showToast('请先执行平差计算');
      const txt = buildLinearPlainTextReport(lastResult);
      try {
        await navigator.clipboard.writeText(txt);
        showToast('已复制 TRAVERSE BY BOWDITCH\'S RULE 文本报告');
      } catch {
        const ta = document.createElement('textarea');
        ta.value = txt;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        showToast('已复制 TRAVERSE BY BOWDITCH\'S RULE 文本报告');
      }
    });
    $('exportFinalSheetBtn').addEventListener('click', exportFinalSheetCSV);
    $('exportCustomCoordsBtn').addEventListener('click', exportCustomCoords);
    $('exportReportCsvBtn').addEventListener('click', exportBowditchCSV);
    $('exportKsheetCsvBtn').addEventListener('click', () => exportStationsForKsheet(','));
    $('exportKsheetTxtBtn').addEventListener('click', () => exportStationsForKsheet('\t'));

    $('diagZoomInBtn').addEventListener('click', () => D.zoomBy($('traverseCanvas'), 1.25));
    $('diagZoomOutBtn').addEventListener('click', () => D.zoomBy($('traverseCanvas'), 0.8));
    $('diagResetBtn').addEventListener('click', () => D.resetView($('traverseCanvas')));
    window.addEventListener('resize', () => {
      if (lastResult && activeTab === 'result') D.drawTraverse($('traverseCanvas'), lastResult);
    });

    // Preload real Leica TS10 GSI-8 sample + HK1980 Fixed Points on open
    loadGsiText(SAMPLES.ts10Real.text, SAMPLES.ts10Real.mode, SAMPLES.ts10Real.fixedPointsText);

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
