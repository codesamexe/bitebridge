import { apiFetch, esc, fmtTime, state, toast } from '../api.js';

export async function renderAdminDashboard(root) {
  root.innerHTML = `
    <div class="section-head">
      <div>
        <h2>Administrator Dashboard</h2>
        <p class="lead">Manage user roles &amp; access, monitor listings and transactions, investigate reported issues, and review platform audit logs.</p>
      </div>
    </div>
    <div id="adm-root"><p class="meta">Loading platform administration overview…</p></div>
  `;

  let activeTab = 'users';

  async function refresh() {
    try {
      const data = await apiFetch('/api/admin/overview');
      const box = root.querySelector('#adm-root');
      const openReports = data.reports.filter((r) => ['Open', 'In Review'].includes(r.status)).length;

      box.innerHTML = `
        <div class="kpi-grid" style="margin-bottom:18px">
          <div class="kpi"><strong>${data.users.length}</strong><span>Total Registered Users</span></div>
          <div class="kpi"><strong>${data.listings.length}</strong><span>Total Listings</span></div>
          <div class="kpi"><strong>${data.impact.verified_impact.verified_meals_rescued}</strong><span>Verified Rescued Meals</span></div>
          <div class="kpi"><strong>${openReports}</strong><span>Open Reported Issues</span></div>
        </div>

        <div class="tabs" role="tablist">
          <button type="button" role="tab" data-atab="users" aria-selected="${activeTab === 'users'}">Users &amp; Roles</button>
          <button type="button" role="tab" data-atab="transactions" aria-selected="${activeTab === 'transactions'}">Listings &amp; Transactions</button>
          <button type="button" role="tab" data-atab="reports" aria-selected="${activeTab === 'reports'}">Reported Issues (${openReports})</button>
          <button type="button" role="tab" data-atab="ai" aria-selected="${activeTab === 'ai'}">AI Agent Activity</button>
          <button type="button" role="tab" data-atab="audit" aria-selected="${activeTab === 'audit'}">Activity Audit Log</button>
        </div>

        <div id="adm-panel"></div>
      `;

      const panel = box.querySelector('#adm-panel');
      if (activeTab === 'users') {
        panel.innerHTML = `
          <div class="table-wrap card">
            <table>
              <thead><tr><th>User</th><th>Email</th><th>Role</th><th>Verified</th><th>Active</th><th>Save</th></tr></thead>
              <tbody>
                ${data.users.map((u) => `
                  <tr data-uid="${u.id}">
                    <td>
                      <strong>${esc(u.name)}</strong>
                      ${u.organization_name ? `<div class="meta">${esc(u.organization_name)}</div>` : ''}
                      ${u.role === 'ngo' ? `<div class="meta">NGO Reg: ${esc(u.ngo_registration || 'N/A')} · ${esc(u.ngo_verification_status || (u.is_verified ? 'Verified' : 'Pending'))}</div>` : ''}
                    </td>
                    <td>${esc(u.email)}</td>
                    <td>
                      <select class="adm-role" ${u.id === state.user.id ? 'disabled' : ''}>
                        ${['consumer', 'provider', 'ngo', 'admin'].map((r) => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${r}</option>`).join('')}
                      </select>
                    </td>
                    <td><input type="checkbox" class="adm-ver" style="width:auto" ${u.is_verified ? 'checked' : ''}></td>
                    <td><input type="checkbox" class="adm-act" style="width:auto" ${u.is_active ? 'checked' : ''} ${u.id === state.user.id ? 'disabled' : ''}></td>
                    <td><button type="button" class="btn sm p adm-save-user">Update</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
        panel.querySelectorAll('.adm-save-user').forEach((btn) => {
          btn.onclick = async () => {
            const tr = btn.closest('tr');
            const uid = tr.dataset.uid;
            btn.disabled = true;
            try {
              await apiFetch(`/api/admin/users/${uid}`, {
                method: 'PATCH',
                body: {
                  role: tr.querySelector('.adm-role').value,
                  is_verified: tr.querySelector('.adm-ver').checked,
                  is_active: tr.querySelector('.adm-act').checked
                }
              });
              toast('User updated.');
              refresh();
            } catch (err) {
              toast(err.message, true);
              btn.disabled = false;
            }
          };
        });
      } else if (activeTab === 'transactions') {
        panel.innerHTML = `
          <div class="grid g2">
            <div class="table-wrap card">
              <h3>Recent Reservations</h3>
              <table>
                <thead><tr><th>ID</th><th>Meal</th><th>Consumer</th><th>Qty</th><th>Status</th></tr></thead>
                <tbody>
                  ${data.reservations.map((r) => `
                    <tr>
                      <td>#${r.id}</td>
                      <td>${esc(r.listing_title)}</td>
                      <td>${esc(r.consumer_name)}</td>
                      <td>${r.quantity}</td>
                      <td><span class="badge status">${esc(r.status)}</span></td>
                    </tr>
                  `).join('') || '<tr><td colspan="5">No reservations yet.</td></tr>'}
                </tbody>
              </table>
            </div>
            <div class="table-wrap card">
              <h3>Recent Donations &amp; Listings</h3>
              <table>
                <thead><tr><th>Listing</th><th>Type</th><th>Provider</th><th>Servings</th><th>Status</th></tr></thead>
                <tbody>
                  ${data.listings.map((l) => `
                    <tr>
                      <td>${esc(l.title)}</td>
                      <td>${esc(l.listing_type)}</td>
                      <td>${esc(l.provider_org || l.provider_name)}</td>
                      <td>${l.available_servings}/${l.total_servings}</td>
                      <td><span class="badge status">${esc(l.status)}</span></td>
                    </tr>
                  `).join('') || '<tr><td colspan="5">No listings yet.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>
        `;
      } else if (activeTab === 'reports') {
        panel.innerHTML = `
          <div class="grid g2">
            ${data.reports.length ? data.reports.map((r) => `
              <article class="card" data-rid="${r.id}">
                <div class="row">
                  <strong>#${r.id} · ${esc(r.category)}</strong>
                  <span class="badge status">${esc(r.status)}</span>
                </div>
                <p class="meta" style="margin-top:6px">Reporter: ${esc(r.reporter_name)} (${esc(r.reporter_email)}) · ${fmtTime(r.created_at)}</p>
                <p style="margin-top:8px">${esc(r.description)}</p>
                <label>Status</label>
                <select class="rep-status">
                  ${['Open', 'In Review', 'Resolved', 'Dismissed'].map((s) => `<option value="${s}" ${r.status === s ? 'selected' : ''}>${s}</option>`).join('')}
                </select>
                <label>Admin Notes</label>
                <input class="rep-notes" value="${esc(r.admin_notes || '')}" placeholder="Resolution details">
                <div class="btns"><button type="button" class="btn p sm rep-save">Save Resolution</button></div>
              </article>
            `).join('') : '<div class="card"><p class="meta">No reported issues in the queue.</p></div>'}
          </div>
        `;
        panel.querySelectorAll('.rep-save').forEach((btn) => {
          btn.onclick = async () => {
            const card = btn.closest('[data-rid]');
            btn.disabled = true;
            try {
              await apiFetch(`/api/reports/${card.dataset.rid}`, {
                method: 'PATCH',
                body: {
                  status: card.querySelector('.rep-status').value,
                  admin_notes: card.querySelector('.rep-notes').value.trim()
                }
              });
              toast('Report updated.');
              refresh();
            } catch (err) {
              toast(err.message, true);
              btn.disabled = false;
            }
          };
        });
      } else if (activeTab === 'ai') {
        panel.innerHTML = `
          <div class="table-wrap card">
            <table>
              <thead><tr><th>Time</th><th>Agent</th><th>Action</th><th>Input</th><th>Output</th><th>ms</th></tr></thead>
              <tbody>
                ${(data.ai_activity || []).map((a) => `
                  <tr>
                    <td>${fmtTime(a.created_at)}</td>
                    <td><strong>${esc(a.agent_name)}</strong></td>
                    <td>${esc(a.action)}</td>
                    <td class="meta">${esc(a.input_summary)}</td>
                    <td class="meta">${esc(a.output_summary)}</td>
                    <td>${a.execution_ms}</td>
                  </tr>
                `).join('') || '<tr><td colspan="6">No AI activity logged yet.</td></tr>'}
              </tbody>
            </table>
          </div>
        `;
      } else {
        panel.innerHTML = `
          <div class="table-wrap card">
            <table>
              <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Entity</th><th>Details</th></tr></thead>
              <tbody>
                ${data.audit_logs.map((a) => `
                  <tr>
                    <td>${fmtTime(a.created_at)}</td>
                    <td>${esc(a.actor_name || 'System')} (${esc(a.actor_role || 'sys')})</td>
                    <td><strong>${esc(a.action)}</strong></td>
                    <td>${esc(a.entity_type)} ${a.entity_id ? `#${a.entity_id}` : ''}</td>
                    <td class="meta">${esc(a.details)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }

      box.querySelectorAll('[data-atab]').forEach((b) => {
        b.onclick = () => {
          activeTab = b.dataset.atab;
          refresh();
        };
      });
    } catch (err) {
      root.querySelector('#adm-root').innerHTML = `<p class="alert-box bad">${esc(err.message)}</p>`;
    }
  }

  await refresh();
}
