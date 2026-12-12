export const state = {
  user: null,
  location: null,
  currentView: 'home',
  smartMatches: {},
  unreadNotifications: 0
};

export function esc(val) {
  return String(val == null ? '' : val).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

export function fmtTime(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString([], {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit'
  });
}

export function fmtLocalInput(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

let toastTimer = null;
export function toast(msg, isError = false) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.className = isError ? 'show bad' : 'show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.className = '';
  }, 5000);
}

export async function apiFetch(url, options = {}) {
  const opts = {
    credentials: 'same-origin',
    ...options
  };
  if (opts.body && !(opts.body instanceof FormData) && typeof opts.body !== 'string') {
    opts.headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(url, opts);
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : {};
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export function openDialog(html) {
  const dlg = document.getElementById('app-dialog');
  const box = document.getElementById('dlg-content');
  box.innerHTML = html;
  if (!dlg.open) dlg.showModal();
  return box;
}

export function closeDialog() {
  const dlg = document.getElementById('app-dialog');
  if (dlg.open) dlg.close();
}

export function urgencyBadgeClass(level) {
  if (level === 'High Urgency') return 'urg-high';
  if (level === 'Moderate') return 'urg-mod';
  if (level === 'Normal') return 'urg-norm';
  return 'urg-exp';
}

/**
 * Generates a deterministic scannable-style SVG verification matrix from a payload string
 * so OTP/QR collection passes can be visually verified alongside the 6-digit OTP.
 */
export function renderQrSvg(payload, size = 84) {
  const cells = 11;
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const rects = [];
  const cellSize = size / cells;
  for (let r = 0; r < cells; r += 1) {
    for (let c = 0; c < cells; c += 1) {
      const isCorner =
        (r < 3 && c < 3) ||
        (r < 3 && c >= cells - 3) ||
        (r >= cells - 3 && c < 3);
      const bit = ((hash >>> ((r * cells + c) % 24)) ^ (r * 7 + c * 13)) & 1;
      if (isCorner || bit === 1) {
        rects.push(`<rect x="${(c * cellSize).toFixed(1)}" y="${(r * cellSize).toFixed(1)}" width="${cellSize.toFixed(1)}" height="${cellSize.toFixed(1)}" fill="#0F3D2A"/>`);
      }
    }
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Verification QR pass" style="background:#fff;border-radius:8px;padding:4px;border:1px solid #ccc;flex-shrink:0">${rects.join('')}</svg>`;
}

export function requestBrowserLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Geolocation is not supported in this browser.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        state.location = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        resolve(state.location);
      },
      () => reject(new Error('Could not access browser location.'))
    );
  });
}
