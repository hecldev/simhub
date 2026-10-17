// Observation charts for the scenario document: a row of phase tiles (the
// phase track) and small-multiple trend lines of each vital sign across the
// phases.
//
// Every function here takes RAW scenario data (not deepEscape'd) and escapes
// whatever it writes into markup itself.

const vitals = {
  // Plotted vital signs. `normal` is the adult normal range shaded on each
  // chart; `range` is the fixed display range (widened if a
  // value falls outside it), so a chart reads like a paper observation chart
  // and the same value sits at the same height in every scenario.
  PARAMS: [
    { key: 'hr',   short: 'HR',   name: 'Heart rate',       unit: 'bpm',  normal: [51, 90],    range: [40, 160] },
    { key: 'rr',   short: 'RR',   name: 'Respiratory rate', unit: '/min', normal: [12, 20],    range: [6, 36] },
    { key: 'spo2', short: 'SpO₂', name: 'SpO₂',             unit: '%',    normal: [96, 100],   range: [80, 100] },
    { key: 'bp',   short: 'BP',   name: 'Systolic BP',      unit: 'mmHg', normal: [111, 219],  range: [60, 200] },
    { key: 'temp', short: 'Temp', name: 'Temperature',      unit: '°C',   normal: [36.1, 38.0], range: [34, 40] }
  ],

  // First number in a free-text observation ("125/80" → 125, "91% on air" → 91).
  num(value) {
    const m = String(value ?? '').match(/-?\d+(?:\.\d+)?/);
    return m ? parseFloat(m[0]) : null;
  },

  phaseLabel(phase, i) {
    // "Phase 2 - Deterioration" → "Deterioration"; fall back to the full name.
    const name = String(phase?.phaseName || phase?.name || '').trim();
    return name.replace(/^phase\s*\d+\s*[-–—:·.]?\s*/i, '') || name || `Phase ${i + 1}`;
  },

  // --- Phase track -------------------------------------------------------
  // A row of phase tiles (P1 · name · duration), each a button that jumps to
  // its phase when `jump` is set.
  phaseTrack(phases, { jump = false } = {}) {
    if (!Array.isArray(phases) || !phases.length) return '';
    const items = phases.map((p, i) => ({ i, name: this.phaseLabel(p, i), duration: p.duration || '' }));

    const tag = jump ? 'button' : 'div';
    return `
      <ol class="phase-track" aria-label="Phases">
        ${items.map(it => `
          <li>
            <${tag} ${jump ? `type="button" class="phase-step phase-jump" data-target="detail-phase-${it.i}"` : 'class="phase-step"'}>
              <span class="phase-index">P${it.i + 1}</span>
              <span class="phase-step-name">${esc(it.name)}</span>
              ${it.duration ? `<span class="phase-step-dur">${esc(it.duration)}</span>` : ''}
            </${tag}>
          </li>`).join('')}
      </ol>`;
  },

  // --- Trend chart -------------------------------------------------------
  // Small multiples, one per vital (different units never share an axis).
  // Each panel: shaded normal band, a 2px line through the phases, 8px dots
  // with a surface ring, and two direct labels (the most abnormal value and
  // the last). Hovering a phase highlights it in every panel and shows all of
  // that phase's observations in one tooltip.
  trendChart(phases) {
    if (!Array.isArray(phases) || phases.length < 2) return '';
    const series = this.PARAMS.map(p => ({
      ...p,
      raw: phases.map(ph => String(ph.vitals?.[p.key] ?? '').trim()),
      values: phases.map(ph => this.num(ph.vitals?.[p.key]))
    })).filter(s => s.values.filter(v => v !== null).length >= 2);
    if (!series.length) return '';

    // Colours are resolved to literal sRGB values (not var() or oklch()) so the
    // SVG still renders when the PDF export rasterises it: html2canvas can't
    // parse oklch (see oklchToRgb in components.js).
    const css = getComputedStyle(document.documentElement);
    const tok = (name) => css.getPropertyValue(name).trim().replace(OKLCH_PATTERN, oklchToRgb);
    const C = { band: tok('--color-surface'), line: tok('--color-ink-2'), dot: tok('--color-ink'), ring: tok('--color-paper-2'), text: tok('--color-ink'), muted: tok('--color-ink-3'), cursor: tok('--color-rule-strong') };

    const MONO = esc(css.getPropertyValue('--font-mono').trim());
    const n = phases.length;
    const W = 140, H = 96, padX = 14, top = 20, bottom = 22;
    const x = (i) => padX + (i * (W - 2 * padX)) / (n - 1);

    const panel = (s) => {
      const known = s.values.filter(v => v !== null);
      const lo = Math.min(s.range[0], ...known), hi = Math.max(s.range[1], ...known);
      const y = (v) => top + (1 - (v - lo) / (hi - lo)) * (H - top - bottom);
      const bandTop = y(Math.min(s.normal[1], hi)), bandBottom = y(Math.max(s.normal[0], lo));

      // Line segments skip phases without a reading.
      const pts = s.values.map((v, i) => v === null ? null : [x(i), y(v)]);
      let d = '';
      pts.forEach((p, i) => { if (p) d += `${d && pts[i - 1] ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)} `; });

      // Direct labels: the furthest outside the normal band, and the last reading.
      const dev = (v) => v === null ? -1 : v < s.normal[0] ? s.normal[0] - v : v > s.normal[1] ? v - s.normal[1] : 0;
      const lastIdx = s.values.reduce((acc, v, i) => v !== null ? i : acc, -1);
      let worstIdx = s.values.reduce((acc, v, i) => dev(v) > dev(s.values[acc] ?? null) ? i : acc, 0);
      if (dev(s.values[worstIdx]) <= 0) worstIdx = -1;
      const labelled = new Set([lastIdx, worstIdx].filter(i => i >= 0));
      const fmt = (v) => Number.isInteger(v) ? String(v) : v.toFixed(1);
      const label = (i) => {
        const [px, py] = pts[i];
        const above = py - top > 14;
        const anchor = i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle';
        const lx = anchor === 'start' ? px - 4 : anchor === 'end' ? px + 4 : px;
        return `<text x="${lx.toFixed(1)}" y="${(above ? py - 9 : py + 17).toFixed(1)}" text-anchor="${anchor}" fill="${C.text}" font-family="${MONO}" font-size="11" font-weight="600" class="trend-value">${fmt(s.values[i])}</text>`;
      };

      const values = s.raw.map((r, i) => `P${i + 1} ${r || 'not recorded'}`).join(', ');
      return `
        <figure class="trend-panel vital-${s.key}">
          <figcaption class="trend-head"><span class="trend-name">${s.short}</span><span class="trend-unit">${s.key === 'bp' ? 'systolic, mmHg' : s.unit}</span></figcaption>
          <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${s.name}: ${values}`)}" focusable="false">
            <rect x="0" y="${bandTop.toFixed(1)}" width="${W}" height="${Math.max(0, bandBottom - bandTop).toFixed(1)}" fill="${C.band}"/>
            ${phases.map((_, i) => `<line class="trend-cursor" data-i="${i}" x1="${x(i)}" x2="${x(i)}" y1="${top - 6}" y2="${H - bottom + 4}" stroke="${C.cursor}" stroke-width="1" opacity="0"/>`).join('')}
            <path d="${d.trim()}" fill="none" stroke="${C.line}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
            ${pts.map((p, i) => p ? `<circle class="trend-dot" data-i="${i}" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="4" fill="${C.dot}" stroke="${C.ring}" stroke-width="2"/>` : '').join('')}
            ${[...labelled].map(label).join('')}
            ${phases.map((_, i) => `<text x="${x(i)}" y="${H - 5}" text-anchor="middle" fill="${C.muted}" font-family="${MONO}" font-size="10" class="trend-tick">P${i + 1}</text>`).join('')}
            ${phases.map((_, i) => {
              const w = (W - 2 * padX) / (n - 1);
              const x0 = i === 0 ? 0 : x(i) - w / 2;
              const x1 = i === n - 1 ? W : x(i) + w / 2;
              return `<rect class="trend-hit" data-i="${i}" x="${x0.toFixed(1)}" y="0" width="${(x1 - x0).toFixed(1)}" height="${H}" fill="transparent"/>`;
            }).join('')}
          </svg>
        </figure>`;
    };

    // Tooltip content per phase, prepared up front (escaped here).
    const tips = phases.map((ph, i) => {
      const rows = this.PARAMS.concat([{ key: 'gcs', short: 'GCS', unit: '' }])
        .map(p => {
          const raw = String(ph.vitals?.[p.key] ?? '').trim();
          if (!raw) return '';
          const unit = p.key === 'spo2' && !raw.includes('%') ? '%' : p.key === 'temp' && !raw.includes('°') ? '°C' : '';
          return `<div class="trend-tip-row"><span>${p.short}</span><span>${esc(raw)}${unit}</span></div>`;
        }).join('');
      return `<p class="trend-tip-title"><span class="phase-index">P${i + 1}</span> ${esc(this.phaseLabel(ph, i))}</p>${rows}`;
    });

    return `
      <div class="trend" data-trend>
        <div class="trend-grid">${series.map(panel).join('')}</div>
        <div class="trend-tip" role="presentation" hidden></div>
        <template class="trend-tips">${tips.map(t => `<div>${t}</div>`).join('')}</template>
      </div>`;
  },

  // html2canvas draws inline SVG unreliably inside a large capture, so the PDF
  // export swaps each chart for a decoded <img> of itself while it captures.
  // The SVG is self-contained (attributes only, sRGB colours) for this.
  // Returns a function that puts the SVGs back.
  async swapChartsForImages(root) {
    const svgs = [...root.querySelectorAll('.trend-panel svg')].filter(svg => svg.getClientRects().length);
    const swaps = await Promise.all(svgs.map(async (svg) => {
      const box = svg.getBoundingClientRect();
      const copy = svg.cloneNode(true);
      copy.querySelectorAll('.trend-hit').forEach(el => el.remove());
      copy.setAttribute('width', box.width);
      copy.setAttribute('height', box.height);
      const img = new Image(box.width, box.height);
      img.className = 'trend-img';
      // Keep its height in copies made before the image decodes, so page
      // breaks are measured correctly.
      img.style.aspectRatio = `${box.width} / ${box.height}`;
      img.alt = svg.getAttribute('aria-label') || '';
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(copy));
      try { await img.decode(); } catch { return null; }
      svg.replaceWith(img);
      return { svg, img };
    }));
    return () => swaps.forEach(sw => sw && sw.img.replaceWith(sw.svg));
  },

  // Wire the shared hover crosshair + tooltip for every chart under `root`.
  bindTrends(root) {
    root.querySelectorAll('[data-trend]').forEach(chart => {
      const tip = chart.querySelector('.trend-tip');
      const tips = [...chart.querySelector('.trend-tips').content.children].map(el => el.innerHTML);
      const clear = () => {
        chart.querySelectorAll('.is-active').forEach(el => el.classList.remove('is-active'));
        tip.hidden = true;
      };
      const show = (hit) => {
        const i = hit.dataset.i;
        chart.querySelectorAll('.is-active').forEach(el => el.classList.remove('is-active'));
        chart.querySelectorAll(`.trend-cursor[data-i="${i}"], .trend-dot[data-i="${i}"]`).forEach(el => el.classList.add('is-active'));
        tip.innerHTML = tips[i] || '';
        tip.hidden = false;
        // Centre over the hovered column, kept inside the chart.
        const box = chart.getBoundingClientRect();
        const svg = hit.ownerSVGElement.getBoundingClientRect();
        const cursor = hit.ownerSVGElement.querySelector(`.trend-cursor[data-i="${i}"]`).getBoundingClientRect();
        const left = Math.min(Math.max(cursor.left + cursor.width / 2 - box.left - tip.offsetWidth / 2, 0), box.width - tip.offsetWidth);
        tip.style.left = `${left}px`;
        tip.style.top = `${svg.top - box.top - tip.offsetHeight - 8}px`;
      };
      chart.addEventListener('pointerover', (e) => { const hit = e.target.closest('.trend-hit'); if (hit) show(hit); });
      chart.addEventListener('pointerleave', clear);
      chart.clearTip = clear;
    });
    // Escape hides any tooltip without moving the pointer (WCAG 1.4.13).
    if (!this._escBound) {
      this._escBound = true;
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') document.querySelectorAll('[data-trend]').forEach(c => c.clearTip?.());
      });
    }
  }
};
