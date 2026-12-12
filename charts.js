import { esc } from '../api.js';

const PALETTE = ['#16845B', '#C5F36B', '#123D32', '#F08A32', '#4D9F7D', '#8FB996'];

/**
 * Attaches interactive hover tooltip behavior to any SVG chart container
 * containing elements with [data-tip].
 */
export function bindChartTooltips(container) {
  if (!container) return;
  const tip = container.querySelector('.chart-tooltip');
  if (!tip) return;
  container.querySelectorAll('[data-tip]').forEach((el) => {
    el.addEventListener('pointerenter', () => {
      tip.textContent = el.dataset.tip;
      tip.classList.remove('hidden');
    });
    el.addEventListener('pointermove', (e) => {
      const r = container.getBoundingClientRect();
      const x = Math.min(r.width - 140, Math.max(8, e.clientX - r.left + 10));
      const y = Math.max(8, e.clientY - r.top - 32);
      tip.style.left = `${x}px`;
      tip.style.top = `${y}px`;
    });
    el.addEventListener('pointerleave', () => tip.classList.add('hidden'));
  });
}

/**
 * Interactive SVG Line / Area chart supporting 1 or 2 series (e.g., Actual vs Predicted).
 */
export function renderLineAreaChart({
  labels = [],
  series = [],
  unit = '',
  ariaLabel = 'Line chart',
  height = 200
}) {
  if (!labels.length || !series.length) {
    return '<div class="chart-empty meta">No time-series data recorded for this period.</div>';
  }
  const w = 620;
  const padL = 36;
  const padR = 16;
  const padT = 18;
  const padB = 30;
  const cw = w - padL - padR;
  const ch = height - padT - padB;

  const allVals = series.flatMap((s) => s.values.filter((v) => v != null && Number.isFinite(v)));
  const maxV = Math.max(1, ...allVals);
  const stepX = labels.length > 1 ? cw / (labels.length - 1) : 0;
  const xAt = (i) => (labels.length === 1 ? padL + cw / 2 : padL + i * stepX);
  const yAt = (v) => padT + ch - (v / maxV) * ch;

  const gridLines = [0, 0.5, 1].map((f) => {
    const y = padT + ch * (1 - f);
    const val = Math.round(maxV * f * 10) / 10;
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="currentColor" stroke-opacity="0.12"></line>
      <text x="${padL - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.65">${val}</text>
    `;
  }).join('');

  const xLabels = labels.map((lbl, i) => {
    if (labels.length > 8 && i % 2 !== 0 && i !== labels.length - 1) return '';
    return `<text x="${xAt(i).toFixed(1)}" y="${height - 8}" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.7">${esc(lbl)}</text>`;
  }).join('');

  const pathsHtml = series.map((s, sIdx) => {
    const pts = [];
    s.values.forEach((v, i) => {
      if (v != null && Number.isFinite(v)) pts.push({ x: xAt(i), y: yAt(v), v, label: labels[i] });
    });
    if (!pts.length) return '';
    const lineD = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    const areaD = s.area && pts.length > 1
      ? `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} ${(padT + ch).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(padT + ch).toFixed(1)} Z`
      : '';
    const color = s.color || PALETTE[sIdx % PALETTE.length];
    const dash = s.dashed ? 'stroke-dasharray="5 5"' : '';
    const dots = pts.map((p) => `
      <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.5" fill="${color}" stroke="var(--card)" stroke-width="1.5"
        data-tip="${esc(p.label)} · ${esc(s.name)}: ${p.v}${unit ? ' ' + esc(unit) : ''}" style="cursor:pointer"></circle>
    `).join('');

    return `
      ${areaD ? `<path d="${areaD}" fill="${color}" fill-opacity="0.14"></path>` : ''}
      <path d="${lineD}" fill="none" stroke="${color}" stroke-width="2.5" ${dash} stroke-linecap="round"></path>
      ${dots}
    `;
  }).join('');

  const legend = series.map((s, i) => `
    <span class="chart-leg-item"><i style="background:${s.color || PALETTE[i % PALETTE.length]}"></i>${esc(s.name)}</span>
  `).join('');

  return `
    <div class="chart-box">
      <div class="chart-legend">${legend}</div>
      <div class="chart-svg-wrap">
        <svg viewBox="0 0 ${w} ${height}" class="chart-svg" role="img" aria-label="${esc(ariaLabel)}">
          ${gridLines}
          ${pathsHtml}
          ${xLabels}
        </svg>
        <div class="chart-tooltip hidden" role="status"></div>
      </div>
    </div>
  `;
}

/**
 * Interactive Horizontal or Vertical Bar Chart.
 */
export function renderBarChart({ items = [], valueKey = 'value', labelKey = 'label', unit = '', ariaLabel = 'Bar chart' }) {
  if (!items.length) {
    return '<div class="chart-empty meta">No records available for this chart yet.</div>';
  }
  const maxVal = Math.max(1, ...items.map((it) => Number(it[valueKey]) || 0));
  return `
    <div class="chart-box">
      <div class="hbar-list" role="img" aria-label="${esc(ariaLabel)}">
        ${items.map((it, idx) => {
          const val = Number(it[valueKey]) || 0;
          const pct = Math.max(2, Math.round((val / maxVal) * 100));
          const color = it.color || PALETTE[idx % PALETTE.length];
          return `
            <div class="hbar-row" data-tip="${esc(it[labelKey])}: ${val}${unit ? ' ' + esc(unit) : ''}">
              <div class="hbar-meta">
                <span>${esc(it[labelKey])}</span>
                <strong>${val}${unit ? ' ' + esc(unit) : ''}</strong>
              </div>
              <div class="hbar-track">
                <div class="hbar-fill" style="width:${val === 0 ? 0 : pct}%;background:${color}"></div>
              </div>
            </div>
          `;
        }).join('')}
      </div>
      <div class="chart-tooltip hidden" role="status"></div>
    </div>
  `;
}

/**
 * Interactive SVG Donut Chart with clickable/hoverable slices and legend.
 */
export function renderDonutChart({ slices = [], centerLabel = 'Total', unit = '', ariaLabel = 'Donut chart' }) {
  const valid = slices.filter((s) => Number(s.value) > 0);
  const total = valid.reduce((a, s) => a + Number(s.value), 0);
  if (!valid.length || total <= 0) {
    return '<div class="chart-empty meta">No categorized records available yet.</div>';
  }

  const r = 46;
  const c = 2 * Math.PI * r;
  let offset = 0;

  const arcs = valid.map((s, idx) => {
    const val = Number(s.value);
    const len = (val / total) * c;
    const color = s.color || PALETTE[idx % PALETTE.length];
    const pct = Math.round((val / total) * 100);
    const el = `
      <circle cx="64" cy="64" r="${r}" fill="transparent" stroke="${color}" stroke-width="18"
        stroke-dasharray="${len.toFixed(2)} ${(c - len).toFixed(2)}"
        stroke-dashoffset="${(-offset).toFixed(2)}"
        transform="rotate(-90 64 64)"
        data-tip="${esc(s.label)}: ${val}${unit ? ' ' + esc(unit) : ''} (${pct}%)"
        style="cursor:pointer"></circle>
    `;
    offset += len;
    return el;
  }).join('');

  const legend = valid.map((s, idx) => {
    const pct = Math.round((Number(s.value) / total) * 100);
    return `
      <div class="donut-leg-row" data-tip="${esc(s.label)}: ${s.value} (${pct}%)">
        <span class="chart-leg-item"><i style="background:${s.color || PALETTE[idx % PALETTE.length]}"></i>${esc(s.label)}</span>
        <strong>${s.value} (${pct}%)</strong>
      </div>
    `;
  }).join('');

  return `
    <div class="chart-box donut-wrap">
      <div class="chart-svg-wrap" style="width:136px;flex-shrink:0">
        <svg viewBox="0 0 128 128" width="128" height="128" role="img" aria-label="${esc(ariaLabel)}">
          <circle cx="64" cy="64" r="${r}" fill="transparent" stroke="var(--line)" stroke-width="18" opacity="0.35"></circle>
          ${arcs}
          <text x="64" y="61" text-anchor="middle" font-size="16" font-weight="800" fill="currentColor">${total}</text>
          <text x="64" y="75" text-anchor="middle" font-size="9" fill="currentColor" opacity="0.7">${esc(centerLabel)}</text>
        </svg>
        <div class="chart-tooltip hidden" role="status"></div>
      </div>
      <div class="donut-legend">${legend}</div>
    </div>
  `;
}
