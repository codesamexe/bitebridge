import { apiFetch, esc, fmtTime } from '../api.js';
import { bindChartTooltips, renderBarChart, renderDonutChart, renderLineAreaChart } from '../components/charts.js';

const HOME_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>';

function computeMilestone(meals) {
  const tiers = [10, 25, 50, 100, 250, 500, 1000];
  const reached = [...tiers].reverse().find((t) => meals >= t) || null;
  const next = tiers.find((t) => meals < t) || null;
  return { reached, next };
}

export async function renderImpactView(root) {
  let range = 'all';
  let granularity = 'daily';
  let compareMode = false;

  root.innerHTML = '<div class="card"><p class="meta">Loading live Impact Analytics…</p></div>';

  async function loadAndRender() {
    try {
      const qs = new URLSearchParams({ range, granularity });
      const impact = await apiFetch(`/api/ai/impact?${qs.toString()}`);
      const v = impact.verified_impact;
      const e = impact.estimated_impact;
      const comp = impact.comparison;
      const wc = e.weight_data_completeness || { total_records: 0, explicit_weight_records: 0, baseline_estimated_records: 0 };
      const milestone = computeMilestone(v.verified_meals_rescued);

      const weightNote = wc.total_records === 0
        ? 'No collections recorded yet.'
        : wc.baseline_estimated_records > 0
          ? `${wc.explicit_weight_records}/${wc.total_records} records used explicit kg; ${wc.baseline_estimated_records} used 0.35 kg/serving baseline.`
          : `All ${wc.total_records} records used provider-entered weights.`;

      const deltaBadge = (delta) => {
        if (!compareMode || !comp) return '';
        const sign = delta >= 0 ? '+' : '';
        return `<span class="badge ${delta >= 0 ? 'veg' : 'urg-high'}" style="margin-left:6px">${sign}${delta} vs prev</span>`;
      };

      root.innerHTML = `
        <div class="page-top-bar">
          <div class="page-top-left">
            <button type="button" class="btn sm home-pill-btn" id="imp-home-btn">${HOME_ICON} Home</button>
            <div>
              <h2>Impact Dashboard</h2>
              <p class="meta">Verified OTP/QR rescue analytics · Updated ${esc(fmtTime(impact.freshness_timestamp))}</p>
            </div>
          </div>
          <div class="controls-row">
            <select id="imp-range" aria-label="Time range">
              <option value="today" ${range === 'today' ? 'selected' : ''}>Today</option>
              <option value="7d" ${range === '7d' ? 'selected' : ''}>7 Days</option>
              <option value="30d" ${range === '30d' ? 'selected' : ''}>30 Days</option>
              <option value="90d" ${range === '90d' ? 'selected' : ''}>90 Days</option>
              <option value="all" ${range === 'all' ? 'selected' : ''}>All Time</option>
            </select>
            <select id="imp-gran" aria-label="Trend granularity">
              <option value="daily" ${granularity === 'daily' ? 'selected' : ''}>Daily</option>
              <option value="weekly" ${granularity === 'weekly' ? 'selected' : ''}>Weekly</option>
              <option value="monthly" ${granularity === 'monthly' ? 'selected' : ''}>Monthly</option>
            </select>
            ${range !== 'all' ? `<label class="ck" style="margin:0"><input type="checkbox" id="imp-compare" ${compareMode ? 'checked' : ''}> Compare prev</label>` : ''}
            <a class="btn sm" href="/api/ai/impact/export?range=${encodeURIComponent(range)}&granularity=${encodeURIComponent(granularity)}">Export CSV</a>
            <button type="button" class="btn sm p" id="imp-refresh">Refresh</button>
            <button type="button" class="btn sm" id="imp-to-agents">AI Agents →</button>
          </div>
        </div>

        ${milestone.reached ? `
          <div class="milestone-bar">
            <strong>Milestone Reached: ${milestone.reached}+ Verified Meals Rescued</strong>
            <span class="meta">${milestone.next ? `Next milestone: ${milestone.next} meals (${milestone.next - v.verified_meals_rescued} to go)` : 'Top tier achieved'}</span>
          </div>
        ` : ''}

        <!-- A. MAIN IMPACT KPI CARDS -->
        <div class="kpi-grid kpi-6">
          <div class="kpi"><strong>${v.verified_meals_rescued}${deltaBadge(comp?.meals_delta)}</strong><span>Verified Meals Rescued</span></div>
          <div class="kpi"><strong>${e.estimated_kg_saved} kg</strong><span>Food Saved (Est./Actual)</span></div>
          <div class="kpi"><strong>${v.verified_collections}${deltaBadge(comp?.collections_delta)}</strong><span>Completed Collections</span></div>
          <div class="kpi"><strong>${v.participating_providers}</strong><span>Active Providers (${v.providers_with_verified_rescues} rescued)</span></div>
          <div class="kpi"><strong>${v.participating_ngos}</strong><span>Verified NGOs (${v.ngos_with_verified_rescues} active)</span></div>
          <div class="kpi"><strong>${v.ngo_meals_donated}</strong><span>NGO Meals Distributed (${v.ngo_collections} batches)</span></div>
        </div>

        ${v.verified_collections === 0 ? `
          <div class="card" style="margin-top:16px">
            <strong>No verified collections in this time window</strong>
            <p class="meta" style="margin-top:4px">Verified rescue metrics appear once a Consumer reservation or NGO donation reaches OTP/QR Collected status.</p>
          </div>
        ` : ''}

        <!-- B. DYNAMIC INTERACTIVE CHARTS -->
        <div class="grid g2" style="margin-top:18px">
          <div class="card">
            <div class="row"><h3>1. Food Rescue Trend (${esc(granularity)})</h3><span class="meta">Verified meals</span></div>
            ${renderLineAreaChart({
              labels: impact.trend_series.map((p) => p.label),
              series: [
                { name: 'Meals Rescued', values: impact.trend_series.map((p) => p.meals_rescued), color: '#16845B', area: true },
                ...(v.ngo_meals_donated > 0 ? [{ name: 'NGO Meals', values: impact.trend_series.map((p) => p.ngo_meals), color: '#C5F36B', dashed: true }] : [])
              ],
              unit: 'meals',
              ariaLabel: 'Food rescue trend line chart'
            })}
          </div>

          <div class="card">
            <div class="row"><h3>2. Food Saved Over Time (kg)</h3><span class="meta">${esc(weightNote)}</span></div>
            ${renderLineAreaChart({
              labels: impact.trend_series.map((p) => p.label),
              series: [
                { name: 'Food Saved (kg)', values: impact.trend_series.map((p) => p.estimated_kg_saved), color: '#123D32', area: true }
              ],
              unit: 'kg',
              ariaLabel: 'Food weight saved over time area chart'
            })}
          </div>

          <div class="card">
            <div class="row"><h3>3. Food Category Distribution</h3><span class="meta">Completed rescues</span></div>
            ${renderDonutChart({
              slices: impact.category_distribution.map((c) => ({ label: c.category, value: c.meals })),
              centerLabel: 'Meals',
              unit: 'meals',
              ariaLabel: 'Food category distribution donut chart'
            })}
          </div>

          <div class="card">
            <div class="row"><h3>4. Provider Contribution</h3><span class="meta">Top verified organizations</span></div>
            ${renderBarChart({
              items: impact.provider_contribution.map((p) => ({ label: p.label, value: p.meals })),
              unit: 'meals',
              ariaLabel: 'Provider contribution bar chart'
            })}
          </div>

          <div class="card">
            <div class="row"><h3>5. Location-Based Impact</h3><span class="meta">Generalized rescue zones</span></div>
            ${renderBarChart({
              items: impact.location_distribution.map((l) => ({ label: `${l.area} (${l.kg_saved} kg)`, value: l.meals })),
              unit: 'meals',
              ariaLabel: 'Location-based impact bar chart'
            })}
          </div>

          ${v.ngo_collections > 0 ? `
            <div class="card">
              <div class="row"><h3>6. NGO Distribution Analytics</h3><span class="meta">${v.ngo_collections} verified NGO pickups</span></div>
              ${renderBarChart({
                items: impact.trend_series.filter((t) => t.ngo_meals > 0).map((t) => ({ label: t.label, value: t.ngo_meals })),
                unit: 'meals',
                ariaLabel: 'NGO distribution trend bar chart'
              })}
            </div>
          ` : ''}
        </div>

        <!-- COMPACT EXPANDABLE DATA AUDIT & METHODOLOGY -->
        <details class="card" style="margin-top:18px">
          <summary style="cursor:pointer;font-weight:700">Data Sources, Methodology &amp; Excluded Transactions</summary>
          <p class="meta" style="margin-top:8px">${esc(impact.methodology)}</p>
          <p class="meta" style="margin-top:6px">
            <strong>Est. CO2e Avoided:</strong> ${e.estimated_co2_kg_avoided} kg ·
            <strong>Est. Consumer Value Saved:</strong> ₹${e.estimated_consumer_savings_inr}
          </p>
          <p class="meta" style="margin-top:6px">
            <strong>Excluded Pending/Cancelled/Expired:</strong>
            Reservations — ${impact.excluded_transactions_summary.reservations_by_status.map((s) => `${esc(s.status)}: ${s.cnt}`).join(', ') || 'None'} |
            Donations — ${impact.excluded_transactions_summary.donations_by_status.map((s) => `${esc(s.status)}: ${s.cnt}`).join(', ') || 'None'}
          </p>
        </details>
      `;

      root.querySelectorAll('.chart-box').forEach(bindChartTooltips);
      root.querySelector('#imp-home-btn').onclick = () => window.dispatchEvent(new CustomEvent('bb:navigate', { detail: 'home' }));
      root.querySelector('#imp-to-agents').onclick = () => window.dispatchEvent(new CustomEvent('bb:navigate', { detail: 'agents' }));
      root.querySelector('#imp-range').onchange = (ev) => { range = ev.target.value; if (range === 'all') compareMode = false; loadAndRender(); };
      root.querySelector('#imp-gran').onchange = (ev) => { granularity = ev.target.value; loadAndRender(); };
      const cmpEl = root.querySelector('#imp-compare');
      if (cmpEl) cmpEl.onchange = (ev) => { compareMode = ev.target.checked; loadAndRender(); };
      root.querySelector('#imp-refresh').onclick = loadAndRender;
    } catch (err) {
      root.innerHTML = `<div class="card"><p class="alert-box bad">${esc(err.message)}</p></div>`;
    }
  }

  await loadAndRender();
}
