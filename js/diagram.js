/**
 * Traverse Pro - Interactive CAD Traverse Network Diagram
 * Features:
 * - Real Easting/Northing coordinate grid & dynamic scale bar
 * - Known control stations (triangle △) & adjusted traverse stations (circles)
 * - Adjusted traverse legs (solid amber/cyan) + exaggerated unadjusted misclosure path (dashed red)
 * - Wheel zoom, drag pan, mobile pinch-to-zoom, double-click reset
 */
(function (global) {
  'use strict';

  const states = new WeakMap();
  const renderers = new WeakMap();

  function getState(canvas) {
    let st = states.get(canvas);
    if (!st) {
      st = { zoom: 1, panX: 0, panY: 0, pointers: new Map(), lastDist: 0, lastMid: null, bound: false };
      states.set(canvas, st);
    }
    return st;
  }

  function pinchMetrics(pointers) {
    const arr = Array.from(pointers.values());
    const a = arr[0], b = arr[1];
    return { dist: Math.hypot(b.x - a.x, b.y - a.y), midX: (a.x + b.x) / 2, midY: (a.y + b.y) / 2 };
  }

  function bindEvents(canvas) {
    const st = getState(canvas);
    if (st.bound) return;
    st.bound = true;
    canvas.style.touchAction = 'none';

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      zoomAt(canvas, e.deltaY < 0 ? 1.18 : 1 / 1.18, e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height);
    }, { passive: false });

    canvas.addEventListener('pointerdown', (e) => {
      st.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (st.pointers.size === 2) {
        const m = pinchMetrics(st.pointers);
        st.lastDist = m.dist;
        st.lastMid = { x: m.midX, y: m.midY };
      }
      try { canvas.setPointerCapture(e.pointerId); } catch {}
    });

    canvas.addEventListener('pointermove', (e) => {
      const prev = st.pointers.get(e.pointerId);
      if (!prev) return;
      const next = { x: e.clientX, y: e.clientY };
      if (st.pointers.size === 1) {
        st.panX += next.x - prev.x;
        st.panY += next.y - prev.y;
        st.pointers.set(e.pointerId, next);
        redraw(canvas);
      } else if (st.pointers.size >= 2) {
        st.pointers.set(e.pointerId, next);
        const m = pinchMetrics(st.pointers);
        const rect = canvas.getBoundingClientRect();
        if (st.lastMid) {
          st.panX += m.midX - st.lastMid.x;
          st.panY += m.midY - st.lastMid.y;
        }
        if (st.lastDist > 8 && m.dist > 8) {
          zoomAt(canvas, m.dist / st.lastDist, m.midX - rect.left, m.midY - rect.top, rect.width, rect.height);
        } else {
          redraw(canvas);
        }
        st.lastDist = m.dist;
        st.lastMid = { x: m.midX, y: m.midY };
      }
    });

    const endPtr = (e) => {
      st.pointers.delete(e.pointerId);
      if (st.pointers.size < 2) {
        st.lastDist = 0;
        st.lastMid = null;
      }
      try { canvas.releasePointerCapture(e.pointerId); } catch {}
    };
    canvas.addEventListener('pointerup', endPtr);
    canvas.addEventListener('pointercancel', endPtr);
    canvas.addEventListener('dblclick', () => resetView(canvas));
  }

  function zoomAt(canvas, factor, mx, my, w, h) {
    const st = getState(canvas);
    const oldZ = st.zoom;
    const newZ = Math.max(0.25, Math.min(20, oldZ * factor));
    const ratio = newZ / oldZ;
    st.panX = (mx - w / 2) - ratio * (mx - w / 2 - st.panX);
    st.panY = (my - h / 2) - ratio * (my - h / 2 - st.panY);
    st.zoom = newZ;
    redraw(canvas);
  }

  function zoomBy(canvas, factor) {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    zoomAt(canvas, factor, rect.width / 2, rect.height / 2, rect.width, rect.height);
  }

  function resetView(canvas) {
    if (!canvas) return;
    const st = getState(canvas);
    st.zoom = 1;
    st.panX = 0;
    st.panY = 0;
    redraw(canvas);
  }

  function redraw(canvas) {
    const fn = renderers.get(canvas);
    if (fn) fn();
  }

  function getPalette() {
    const isDark = document.documentElement.getAttribute('data-theme') !== 'light';
    return isDark
      ? {
          bg: '#071220',
          bgGrad: '#0d1f36',
          grid: 'rgba(56, 189, 248, 0.08)',
          axis: 'rgba(148, 197, 255, 0.55)',
          leg: '#38bdf8',
          legGlow: 'rgba(56, 189, 248, 0.22)',
          rawLeg: 'rgba(251, 113, 133, 0.72)',
          ctrl: '#f59e0b',
          trav: '#34d399',
          text: '#f1f5f9',
          muted: '#8da2bd',
          labelBg: 'rgba(7, 18, 32, 0.84)'
        }
      : {
          bg: '#f6f9fd',
          bgGrad: '#eaf2fa',
          grid: 'rgba(15, 39, 68, 0.075)',
          axis: 'rgba(15, 39, 68, 0.52)',
          leg: '#0284c7',
          legGlow: 'rgba(2, 132, 199, 0.16)',
          rawLeg: 'rgba(220, 38, 38, 0.72)',
          ctrl: '#d97706',
          trav: '#059669',
          text: '#0f172a',
          muted: '#64748b',
          labelBg: 'rgba(246, 249, 253, 0.9)'
        };
  }

  function niceStep(raw) {
    if (!Number.isFinite(raw) || raw <= 0) return 1;
    const exp = Math.floor(Math.log10(raw));
    const base = Math.pow(10, exp);
    const f = raw / base;
    if (f <= 1) return base;
    if (f <= 2) return 2 * base;
    if (f <= 5) return 5 * base;
    return 10 * base;
  }

  function drawTraverse(canvas, result) {
    if (!canvas) return;
    bindEvents(canvas);

    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(260, rect.width || canvas.clientWidth || 360);
      const h = Math.max(220, rect.height || canvas.clientHeight || 280);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const p = getPalette();
      const st = getState(canvas);

      // Background
      const grad = ctx.createRadialGradient(w * 0.5, h * 0.45, 10, w * 0.5, h * 0.5, Math.max(w, h) * 0.75);
      grad.addColorStop(0, p.bgGrad);
      grad.addColorStop(1, p.bg);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      if (!result || !result.valid || !result.adjustedStations || result.adjustedStations.length < 2) {
        ctx.fillStyle = p.muted;
        ctx.font = '13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('导入 GSI 或执行 Bowditch 平差后显示导线网示意图', w / 2, h / 2);
        return;
      }

      const pts = result.adjustedStations;
      let minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity;
      for (const pt of pts) {
        minE = Math.min(minE, pt.e, pt.rawE);
        maxE = Math.max(maxE, pt.e, pt.rawE);
        minN = Math.min(minN, pt.n, pt.rawN);
        maxN = Math.max(maxN, pt.n, pt.rawN);
      }
      const spanE = Math.max(1, maxE - minE);
      const spanN = Math.max(1, maxN - minN);
      const pad = 52;
      const baseScale = Math.min((w - pad * 2) / spanE, (h - pad * 2) / spanN);
      const scale = baseScale * st.zoom;
      const midE = (minE + maxE) / 2;
      const midN = (minN + maxN) / 2;
      const cx = w / 2 + st.panX;
      const cy = h / 2 + st.panY;

      const project = (e, n) => ({
        x: cx + (e - midE) * scale,
        y: cy - (n - midN) * scale
      });

      // Coordinate Grid
      const step = niceStep(72 / scale);
      const visMinE = midE - cx / scale;
      const visMaxE = midE + (w - cx) / scale;
      const visMaxN = midN + cy / scale;
      const visMinN = midN - (h - cy) / scale;

      ctx.save();
      ctx.strokeStyle = p.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let e = Math.floor(visMinE / step) * step; e <= visMaxE; e += step) {
        const sx = cx + (e - midE) * scale;
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, h);
      }
      for (let n = Math.floor(visMinN / step) * step; n <= visMaxN; n += step) {
        const sy = cy - (n - midN) * scale;
        ctx.moveTo(0, sy);
        ctx.lineTo(w, sy);
      }
      ctx.stroke();

      // Axis coordinate ticks
      ctx.fillStyle = p.axis;
      ctx.font = '10px ui-monospace, Consolas, monospace';
      const dec = step < 1 ? 1 : 0;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      for (let e = Math.floor(visMinE / step) * step; e <= visMaxE; e += step) {
        const sx = cx + (e - midE) * scale;
        if (sx > 48 && sx < w - 34) ctx.fillText(`${e.toFixed(dec)}E`, sx, h - 4);
      }
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (let n = Math.floor(visMinN / step) * step; n <= visMaxN; n += step) {
        const sy = cy - (n - midN) * scale;
        if (sy > 20 && sy < h - 22) ctx.fillText(`${n.toFixed(dec)}N`, 6, sy - 6);
      }
      ctx.restore();

      // Exaggerated unadjusted misclosure path (when misclosure is visible)
      if (result.linearMisclosure > 1e-6) {
        // Exaggerate displacement visually so misclosure vector is legible (~18px at end)
        const targetEndPx = 18;
        const exag = Math.min(2000, Math.max(1, targetEndPx / (result.linearMisclosure * scale)));
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = p.rawLeg;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        pts.forEach((pt, idx) => {
          const dispE = pt.e + (pt.rawE - pt.e) * exag;
          const dispN = pt.n + (pt.rawN - pt.n) * exag;
          const xy = project(dispE, dispN);
          if (idx === 0) ctx.moveTo(xy.x, xy.y);
          else ctx.lineTo(xy.x, xy.y);
        });
        ctx.stroke();
        ctx.restore();
      }

      // Adjusted traverse path (glow + solid)
      ctx.save();
      ctx.strokeStyle = p.legGlow;
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      pts.forEach((pt, idx) => {
        const xy = project(pt.e, pt.n);
        if (idx === 0) ctx.moveTo(xy.x, xy.y);
        else ctx.lineTo(xy.x, xy.y);
      });
      ctx.stroke();

      ctx.strokeStyle = p.leg;
      ctx.lineWidth = 2.3;
      ctx.beginPath();
      pts.forEach((pt, idx) => {
        const xy = project(pt.e, pt.n);
        if (idx === 0) ctx.moveTo(xy.x, xy.y);
        else ctx.lineTo(xy.x, xy.y);
      });
      ctx.stroke();
      ctx.restore();

      // Leg distance labels
      ctx.save();
      ctx.font = '10px ui-monospace, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const leg of result.legResults) {
        const pFrom = project(leg.adjToE - leg.adjDE, leg.adjToN - leg.adjDN);
        const pTo = project(leg.adjToE, leg.adjToN);
        const lenPx = Math.hypot(pTo.x - pFrom.x, pTo.y - pFrom.y);
        if (lenPx < 42) continue;
        const mx = (pFrom.x + pTo.x) / 2;
        const my = (pFrom.y + pTo.y) / 2;
        const txt = `${leg.distance.toFixed(2)}m`;
        const tw = ctx.measureText(txt).width;
        ctx.fillStyle = p.labelBg;
        ctx.fillRect(mx - tw / 2 - 3, my - 7, tw + 6, 14);
        ctx.fillStyle = p.muted;
        ctx.fillText(txt, mx, my);
      }
      ctx.restore();

      // Draw stations (Control triangles △ vs Traverse circles ●)
      const drawnNames = new Set();
      for (const pt of pts) {
        if (drawnNames.has(pt.name)) continue;
        drawnNames.add(pt.name);
        const xy = project(pt.e, pt.n);
        const isControl = pt.role === 'start' || pt.role === 'end' || pt.role === 'close-start';

        ctx.save();
        if (isControl) {
          const r = 7;
          ctx.fillStyle = p.ctrl;
          ctx.strokeStyle = p.bg;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(xy.x, xy.y - r);
          ctx.lineTo(xy.x + r * 0.9, xy.y + r * 0.72);
          ctx.lineTo(xy.x - r * 0.9, xy.y + r * 0.72);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.fillStyle = p.trav;
          ctx.strokeStyle = p.bg;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(xy.x, xy.y, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // Station label
        ctx.font = 'bold 11px ui-monospace, Consolas, monospace';
        const tw = ctx.measureText(pt.name).width;
        ctx.fillStyle = p.labelBg;
        ctx.fillRect(xy.x - tw / 2 - 4, xy.y - 23, tw + 8, 15);
        ctx.fillStyle = isControl ? p.ctrl : p.text;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(pt.name, xy.x, xy.y - 15.5);
        ctx.restore();
      }

      // North arrow (top right)
      ctx.save();
      const nx = w - 24, ny = 24;
      ctx.strokeStyle = p.leg;
      ctx.fillStyle = p.leg;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(nx, ny + 10);
      ctx.lineTo(nx, ny - 8);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(nx, ny - 11);
      ctx.lineTo(nx - 4, ny - 3);
      ctx.lineTo(nx + 4, ny - 3);
      ctx.closePath();
      ctx.fill();
      ctx.font = 'bold 10px ui-monospace, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('N', nx, ny + 18);
      ctx.restore();

      // Dynamic scale bar (bottom right)
      const barMeters = niceStep(70 / scale);
      const barPx = barMeters * scale;
      if (barPx >= 24 && barPx <= 150) {
        const bx = w - 14 - barPx;
        const by = h - 18;
        ctx.save();
        ctx.strokeStyle = p.text;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(bx, by - 4);
        ctx.lineTo(bx, by);
        ctx.lineTo(bx + barPx, by);
        ctx.lineTo(bx + barPx, by - 4);
        ctx.stroke();
        ctx.fillStyle = p.text;
        ctx.font = '10px ui-monospace, Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`${barMeters} m`, bx + barPx / 2, by - 7);
        ctx.restore();
      }
    };

    renderers.set(canvas, draw);
    draw();
  }

  global.TraverseDiagram = {
    drawTraverse,
    zoomBy,
    resetView
  };
})(typeof window !== 'undefined' ? window : globalThis);
