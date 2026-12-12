import { apiFetch, esc, fmtTime, state } from '../api.js';
import { bindChartTooltips, renderBarChart, renderDonutChart, renderLineAreaChart } from '../components/charts.js';

const HOME_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>';

export async function renderAgentsView(root) {
  let activeRange = '30d';
  let activeAgentFilter = 'all';
  let selectedAgentId = 'surplus-prediction';
  let page = 1;

  root.innerHTML = '<div class="card"><p class="meta">Loading AI Agents Control Centre…</p></div>';

  async function loadAndRender() {
    try {
      const qs = new URLSearchParams({
        range: activeRange,
        agent: activeAgentFilter,
        page: String(page),
        limit: '8'
      });
      const data = await apiFetch(`/api/ai/telemetry?${qs.toString()}`);
      const act = data.activity_summary;
      const agents = data.agents || [];
      const selected = agents.find((a) => a.id === selectedAgentId) || agents[0];
      const viz = data.visualizations;

      const lastUpdatedText = act.last_updated ? fmtTime(act.last_updated) : 'Activity data unavailable';

      root.innerHTML = `
        <div class="page-top-bar">
          <div class="page-top-left">
            <button type="button" class="btn sm home-pill-btn" id="ag-home-btn">${HOME_ICON} Home</button>
            <div>
              <h2>AI Agents Control Centre</h2>
              <p class="meta">Live execution telemetry &amp; real database visualizations across all five BiteBridge agents.</p>
            </div>
          </div>
          <div class="controls-row">
            <select id="ag-range" aria-label="Date range">
              <option value="today" ${activeRange === 'today' ? 'selected' : ''}>Today</option>
              <option value="7d" ${activeRange === '7d' ? 'selected' : ''}>Last 7 Days</option>
              <option value="30d" ${activeRange === '30d' ? 'selected' : ''}>Last 30 Days</option>
              <option value="90d" ${activeRange === '90d' ? 'selected' : ''}>Last 90 Days</option>
              <option value="all" ${activeRange === 'all' ? 'selected' : ''}>All Time</option>
            </select>
            <select id="ag-filter" aria-label="Agent filter">
              <option value="all" ${activeAgentFilter === 'all' ? 'selected' : ''}>All Agents</option>
              ${agents.map((a) => `<option value="${esc(a.name)}" ${activeAgentFilter === a.name ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
            </select>
            <button type="button" class="btn sm p" id="ag-refresh">Refresh</button>
            <button type="button" class="btn sm" id="ag-to-impact">Impact Dashboard →</button>
          </div>
        </div>

        <!-- B. AGENT ACTIVITY KPI STRIP -->
        <div class="kpi-grid kpi-5">
          <div class="kpi"><strong>${act.total_executions}</strong><span>Total Executions</span></div>
          <div class="kpi"><strong>${act.successful_executions}</strong><span>Successful Runs</span></div>
          <div class="kpi"><strong>${act.failed_executions}</strong><span>Failed Runs</span></div>
          <div class="kpi"><strong>${act.running_executions}</strong><span>Currently Running</span></div>
          <div class="kpi"><strong style="font-size:1.05rem">${esc(lastUpdatedText)}</strong><span>Last Activity Update</span></div>
        </div>

        <!-- A. FIVE-AGENT NETWORK DIAGRAM + SELECTED AGENT INSPECTOR -->
        <div class="grid g-net" style="margin-top:18px">
          <div class="card net-card">
            <div class="row" style="margin-bottom:10px">
              <h3>BiteBridge AI Network</h3>
              <span class="meta">Click any agent node to inspect live execution details</span>
            </div>
            <div class="net-canvas">
              <svg class="net-lines" viewBox="0 0 600 260" aria-hidden="true">
                <line x1="300" y1="130" x2="105" y2="55" class="net-edge ${selectedAgentId === 'surplus-prediction' ? 'active' : ''}" />
                <line x1="300" y1="130" x2="495" y2="55" class="net-edge ${selectedAgentId === 'smart-matching' ? 'active' : ''}" />
                <line x1="300" y1="130" x2="90" y2="205" class="net-edge ${selectedAgentId === 'urgency-alert' ? 'active' : ''}" />
                <line x1="300" y1="130" x2="510" y2="205" class="net-edge ${selectedAgentId === 'impact-analytics' ? 'active' : ''}" />
                <line x1="300" y1="130" x2="300" y2="230" class="net-edge ${selectedAgentId === 'nutrilife' ? 'active' : ''}" />
              </svg>
              <div class="net-hub">Central<br>BiteBridge AI</div>
              ${agents.map((a) => `
                <button type="button" class="net-node node-${esc(a.id)} ${a.id === selectedAgentId ? 'selected' : ''}" data-select-agent="${esc(a.id)}">
                  <span class="net-dot ${a.executions > 0 ? 'on' : ''}"></span>
                  <strong>${esc(a.name.replace(' Agent', ''))}</strong>
                  <small>${a.executions} runs</small>
                </button>
              `).join('')}
            </div>
          </div>

          <aside class="card" aria-label="Selected agent telemetry">
            <div class="row">
              <h3>${esc(selected.name)}</h3>
              <span class="badge status">${esc(selected.latest_status)}</span>
            </div>
            <p class="meta" style="margin-top:8px">${esc(selected.purpose)}</p>
            <div class="drawer-info-card" style="margin-top:12px">
              <div class="drawer-info-row"><span>Executions (${esc(data.range)})</span><strong>${selected.executions}</strong></div>
              <div class="drawer-info-row"><span>Avg Latency</span><strong>${selected.avg_ms != null ? `${selected.avg_ms} ms` : 'Unavailable'}</strong></div>
              <div class="drawer-info-row"><span>Last Run</span><strong>${selected.last_run ? esc(fmtTime(selected.last_run)) : 'Not run yet'}</strong></div>
              <div class="drawer-info-row"><span>Latest Action</span><strong>${esc(selected.latest_action || '—')}</strong></div>
            </div>
            ${selected.latest_input || selected.latest_output ? `
              <div class="meta" style="margin-top:10px;font-size:0.82rem">
                <strong>Input:</strong> ${esc(selected.latest_input || '—')}<br>
                <strong>Output:</strong> ${esc(selected.latest_output || '—')}
              </div>
            ` : '<p class="meta" style="margin-top:10px">Activity data unavailable for this agent yet.</p>'}
          </aside>
        </div>

        <!-- C. INTERACTIVE AGENT VISUALIZATIONS -->
        <div class="grid g2" style="margin-top:18px">
          <div class="card">
            <div class="row"><h3>Surplus Prediction: Actual vs Predicted</h3><span class="meta">provider_history</span></div>
            ${viz.surplus_prediction.series.length ? renderLineAreaChart({
              labels: viz.surplus_prediction.series.map((s) => `${s.label} (${s.meal_window[0].toUpperCase()})`),
              series: [
                { name: 'Actual Surplus', values: viz.surplus_prediction.series.map((s) => s.actual_surplus), color: '#16845B', area: true },
                { name: 'Predicted / Adjusted', values: viz.surplus_prediction.series.map((s) => s.predicted_surplus), color: '#F08A32', dashed: true }
              ],
              unit: 'servings',
              ariaLabel: 'Actual versus predicted surplus servings line chart'
            }) : '<div class="chart-empty meta">No historical surplus predictions recorded in this range.</div>'}
          </div>

          <div class="card">
            <div class="row"><h3>Smart Matching: Pipeline &amp; Distance</h3><span class="meta">${viz.smart_matching.available_meals} available listings</span></div>
            ${renderBarChart({
              items: [
                { label: 'Available Meals', value: viz.smart_matching.available_meals, color: '#16845B' },
                { label: 'Pending Matches', value: viz.smart_matching.pending_matches, color: '#F08A32' },
                { label: 'Confirmed Matches', value: viz.smart_matching.confirmed_matches, color: '#4D9F7D' },
                { label: 'Completed Matches', value: viz.smart_matching.completed_matches, color: '#123D32' },
                ...viz.smart_matching.distance_distribution.filter((d) => d.count > 0).map((d) => ({ label: `Dist ${d.label}`, value: d.count, color: '#C5F36B' }))
              ],
              ariaLabel: 'Smart matching status and distance bar chart'
            })}
          </div>

          <div class="card">
            <div class="row"><h3>Intelligent Alert Breakdown</h3><span class="meta">${viz.intelligent_alert.alerts_generated} generated · ${viz.intelligent_alert.unread_alerts} unread</span></div>
            ${renderDonutChart({
              slices: viz.intelligent_alert.categories.map((c) => ({ label: c.category, value: c.count })),
              centerLabel: 'Alerts',
              ariaLabel: 'Intelligent Alert categories donut chart'
            })}
          </div>

          <div class="card">
            <div class="row"><h3>NutriLife &amp; Verified Impact Summary</h3><span class="meta">${viz.nutrilife.meals_analyzed} listings inspected</span></div>
            ${renderBarChart({
              items: [
                { label: 'Listings Analyzed', value: viz.nutrilife.meals_analyzed, color: '#123D32' },
                { label: 'Verified Ingredients', value: viz.nutrilife.with_verified_ingredients, color: '#16845B' },
                { label: 'Allergen Data Present', value: viz.nutrilife.with_allergen_data, color: '#4D9F7D' },
                { label: 'Verified Nutrition Info', value: viz.nutrilife.with_verified_nutrition, color: '#F08A32' },
                { label: 'Verified Meals Rescued', value: viz.impact_analytics.verified_meals_rescued, color: '#C5F36B' }
              ],
              ariaLabel: 'NutriLife coverage and verified impact bar chart'
            })}
          </div>
        </div>

        <!-- CENTRAL AI QUERY + PAGINATED EXECUTION LOG -->
        <div class="grid g2" style="margin-top:18px">
          <div class="card ai-panel">
            <h3>Query Central BiteBridge AI</h3>
            <form id="ag-chat-form" style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
              <input id="ag-chat-input" style="flex:1;min-width:190px" required maxlength="400" placeholder="Ask about matches, surplus, nutrition, or impact">
              <button type="submit" class="btn p sm" id="ag-chat-btn">Run Query</button>
            </form>
            <div id="ag-chat-reply" class="alert-box ok hidden" style="margin-top:10px"></div>
          </div>

          <div class="card">
            <div class="row">
              <h3>Execution Logs</h3>
              <div class="btns" style="margin-top:0">
                <button type="button" class="btn sm" id="ag-prev-pg" ${page <= 1 ? 'disabled' : ''}>Prev</button>
                <span class="meta">Page ${data.pagination.page}/${data.pagination.total_pages}</span>
                <button type="button" class="btn sm" id="ag-next-pg" ${page >= data.pagination.total_pages ? 'disabled' : ''}>Next</button>
              </div>
            </div>
            <div class="table-wrap">
              ${data.logs.length ? `
                <table>
                  <thead><tr><th>Time</th><th>Agent</th><th>Action</th><th>Output</th><th>ms</th></tr></thead>
                  <tbody>
                    ${data.logs.map((l) => `
                      <tr>
                        <td>${fmtTime(l.created_at)}</td>
                        <td><strong>${esc(l.agent_name)}</strong></td>
                        <td>${esc(l.action)}</td>
                        <td>
                          <details>
                            <summary class="meta" style="cursor:pointer">${esc(l.output_summary || 'View')}</summary>
                            <div class="meta" style="margin-top:4px">In: ${esc(l.input_summary || '—')}</div>
                          </details>
                        </td>
                        <td>${l.execution_ms}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              ` : '<p class="meta" style="margin-top:10px">Activity data unavailable for this filter.</p>'}
            </div>
          </div>
        </div>
      `;

      root.querySelectorAll('.chart-box').forEach(bindChartTooltips);
      root.querySelector('#ag-home-btn').onclick = () => window.dispatchEvent(new CustomEvent('bb:navigate', { detail: 'home' }));
      root.querySelector('#ag-to-impact').onclick = () => window.dispatchEvent(new CustomEvent('bb:navigate', { detail: 'impact' }));
      root.querySelector('#ag-range').onchange = (e) => { activeRange = e.target.value; page = 1; loadAndRender(); };
      root.querySelector('#ag-filter').onchange = (e) => { activeAgentFilter = e.target.value; page = 1; loadAndRender(); };
      root.querySelector('#ag-refresh').onclick = loadAndRender;
      root.querySelector('#ag-prev-pg').onclick = () => { if (page > 1) { page -= 1; loadAndRender(); } };
      root.querySelector('#ag-next-pg').onclick = () => { if (page < data.pagination.total_pages) { page += 1; loadAndRender(); } };

      root.querySelectorAll('[data-select-agent]').forEach((btn) => {
        btn.onclick = () => {
          selectedAgentId = btn.dataset.selectAgent;
          loadAndRender();
        };
      });

      const chatForm = root.querySelector('#ag-chat-form');
      chatForm.onsubmit = async (ev) => {
        ev.preventDefault();
        const btn = root.querySelector('#ag-chat-btn');
        const out = root.querySelector('#ag-chat-reply');
        btn.disabled = true;
        out.className = 'alert-box ok';
        out.textContent = 'Running agents…';
        out.classList.remove('hidden');
        try {
          const coords = state.location || (state.user?.lat != null ? { lat: state.user.lat, lng: state.user.lng } : {});
          const res = await apiFetch('/api/ai/chat', {
            method: 'POST',
            body: { message: root.querySelector('#ag-chat-input').value.trim(), ...coords }
          });
          out.innerHTML = `<p>${esc(res.reply)}</p><p class="meta" style="margin-top:4px">Mode: ${esc(res.mode)} · Tools: ${esc((res.tools_used || []).join(', '))}</p>`;
        } catch (err) {
          out.className = 'alert-box bad';
          out.textContent = err.message;
        } finally {
          btn.disabled = false;
        }
      };
    } catch (err) {
      root.innerHTML = `<div class="card"><p class="alert-box bad">${esc(err.message)}</p></div>`;
    }
  }

  await loadAndRender();
}
