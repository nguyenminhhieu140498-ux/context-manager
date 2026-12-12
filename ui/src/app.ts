import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

interface HistoryPoint {
  step_index: number;
  prompt_tokens: number;
  input_tokens: number;
  cache_read_tokens: number;
  output_tokens: number;
  created_at?: string;
  compacted?: boolean;
}

interface RecentConv {
  conversation_id: string;
  title: string;
  model: string;
  remaining_pct: number;
  used_tokens: number;
  context_limit: number;
  status: 'healthy' | 'warning' | 'critical';
  updated_at: number;
}

interface ContextPayload {
  found: boolean;
  error?: string;
  requested_conversation_id?: string;
  conversation_id?: string;
  title?: string;
  model?: string;
  used_tokens?: number;
  input_tokens?: number;
  cache_read_tokens?: number;
  output_tokens?: number;
  pending_tokens?: number;
  projected_tokens?: number;
  context_limit?: number;
  limit_source?: string;
  remaining_tokens?: number;
  used_pct?: number;
  remaining_pct?: number;
  projected_remaining_pct?: number;
  cache_hit_pct?: number;
  burn_rate?: number;
  est_steps_left?: number | null;
  status?: 'healthy' | 'warning' | 'critical';
  api_calls?: number;
  total_steps?: number;
  compaction_count?: number;
  has_exact_tokens?: boolean;
  history?: HistoryPoint[];
  recent_conversations?: RecentConv[];
}

const app = new App({ name: 'Context Meter', version: '1.0.0' }, {});

let currentData: ContextPayload | null = null;
let selectedConvId = 'auto';
let isLive = true;
let inFlight = false;
let pollTimer: number | null = null;
let copyFeedback = false;

function formatNum(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '0';
  return n.toLocaleString('en-US');
}

function formatCompact(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getStatusColor(status?: string): string {
  if (status === 'critical') return 'var(--accent-critical)';
  if (status === 'warning') return 'var(--accent-warning)';
  return 'var(--accent-healthy)';
}

function buildSparkline(history: HistoryPoint[], limit: number): string {
  if (!history || history.length === 0) {
    return `<div style="color:var(--text-tertiary);font-size:12px;padding:12px 0;">Chưa có dữ liệu API call trong hội thoại này.</div>`;
  }

  const w = 320;
  const h = 72;
  const padX = 6;
  const padY = 8;
  const maxVal = Math.max(limit, ...history.map((p) => p.prompt_tokens), 1);

  const pts = history.map((p, idx) => {
    const x =
      history.length === 1
        ? w / 2
        : padX + (idx / (history.length - 1)) * (w - padX * 2);
    const ratio = Math.min(1, p.prompt_tokens / maxVal);
    const y = h - padY - ratio * (h - padY * 2);
    return { x, y, compacted: Boolean(p.compacted), tokens: p.prompt_tokens };
  });

  const linePath = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${(h - padY).toFixed(1)} L${pts[0].x.toFixed(1)},${(h - padY).toFixed(1)} Z`;

  const compactMarkers = pts
    .filter((p) => p.compacted)
    .map(
      (p) =>
        `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="var(--accent-info)" stroke="var(--bg-secondary)" stroke-width="1.5"><title>Compacted: ${formatNum(p.tokens)}</title></circle>`,
    )
    .join('');

  const last = pts[pts.length - 1];

  return `
    <svg class="sparkline-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
      <line x1="${padX}" y1="${padY}" x2="${w - padX}" y2="${padY}" stroke="var(--border-secondary)" stroke-dasharray="3 3" />
      <path d="${areaPath}" fill="var(--accent-info)" fill-opacity="0.14" />
      <path d="${linePath}" fill="none" stroke="var(--accent-info)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
      ${compactMarkers}
      <circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="3.5" fill="var(--accent-info)" />
    </svg>
  `;
}

function render(): void {
  const root = document.getElementById('root');
  if (!root) return;

  if (!currentData) {
    root.innerHTML = `<div class="empty-state">Đang đọc dữ liệu context window...</div>`;
    return;
  }

  const data = currentData;
  const recent = data.recent_conversations || [];

  const convOptions = [
    `<option value="auto" ${selectedConvId === 'auto' ? 'selected' : ''}>Auto (Hội thoại mới nhất)</option>`,
    ...recent.map((c) => {
      const sel = selectedConvId === c.conversation_id ? 'selected' : '';
      return `<option value="${escapeHtml(c.conversation_id)}" ${sel}>${escapeHtml(c.title)} (${c.remaining_pct}% left)</option>`;
    }),
  ].join('');

  const headerHtml = `
    <div class="header">
      <div class="brand">
        <span>Context Meter</span>
        <button id="toggle-live" class="live-pill ${isLive ? 'active' : 'paused'}" title="Bật/Tắt tự động cập nhật">
          <span class="live-dot"></span>
          <span>${isLive ? 'LIVE' : 'PAUSED'}</span>
        </button>
      </div>
      <div class="controls">
        <button id="btn-refresh" class="btn">Làm mới</button>
      </div>
    </div>
    <div class="select-row">
      <select id="conv-select" aria-label="Chọn hội thoại">${convOptions}</select>
    </div>
  `;

  if (!data.found) {
    root.innerHTML = `
      ${headerHtml}
      <div class="card empty-state">${escapeHtml(data.error || 'Không tìm thấy transcript hội thoại.')}</div>
    `;
    bindEvents();
    return;
  }

  const remPct = data.remaining_pct ?? 100;
  const usedPct = data.used_pct ?? 0;
  const radius = 44;
  const circ = 2 * Math.PI * radius;
  const dashOffset = circ * (1 - Math.max(0, Math.min(100, remPct)) / 100);
  const strokeColor = getStatusColor(data.status);

  const statusClass =
    data.status === 'critical'
      ? 'status-critical'
      : data.status === 'warning'
        ? 'status-warning'
        : 'status-healthy';

  const statusMsg =
    data.status === 'critical'
      ? 'Sắp tràn bộ nhớ! Nên chạy /compact ngay để tránh quên ngữ cảnh.'
      : data.status === 'warning'
        ? 'Context đã dùng khá nhiều. Cân nhắc chạy /compact sớm.'
        : 'Bộ nhớ ngữ cảnh đang ở mức an toàn.';

  const showCompactBtn = data.status === 'warning' || data.status === 'critical';

  const limitVal = data.limit_source === 'custom' && data.context_limit ? String(data.context_limit) : 'auto';
  const limitOptions = [
    ['auto', `Auto (${formatCompact(data.context_limit)})`],
    ['128000', '128K'],
    ['200000', '200K'],
    ['400000', '400K'],
    ['1000000', '1M'],
    ['2000000', '2M'],
  ]
    .map(([val, label]) => `<option value="${val}" ${limitVal === val ? 'selected' : ''}>${label}</option>`)
    .join('');

  root.innerHTML = `
    ${headerHtml}

    <div class="card hero">
      <div class="gauge-wrap">
        <svg width="108" height="108" viewBox="0 0 108 108">
          <circle cx="54" cy="54" r="${radius}" fill="none" stroke="var(--bg-tertiary)" stroke-width="9" />
          <circle
            cx="54" cy="54" r="${radius}"
            fill="none"
            stroke="${strokeColor}"
            stroke-width="9"
            stroke-linecap="round"
            stroke-dasharray="${circ.toFixed(2)}"
            stroke-dashoffset="${dashOffset.toFixed(2)}"
            transform="rotate(-90 54 54)"
          />
        </svg>
        <div class="gauge-center">
          <div class="gauge-pct" style="color:${strokeColor}">${remPct.toFixed(1)}%</div>
          <div class="gauge-sub">còn lại</div>
        </div>
      </div>

      <div class="hero-info">
        <div class="hero-title" title="${escapeHtml(data.title || '')}">${escapeHtml(data.title || 'Untitled')}</div>
        <div class="badges">
          <span class="badge">${escapeHtml(data.model || 'unknown')}</span>
          <span class="badge">${formatCompact(data.used_tokens)} / ${formatCompact(data.context_limit)} (${usedPct.toFixed(1)}% used)</span>
          ${data.has_exact_tokens ? '<span class="badge">Exact API</span>' : '<span class="badge">Estimated</span>'}
        </div>
        <div class="status-banner ${statusClass}">
          <span>${statusMsg}</span>
          ${
            showCompactBtn
              ? `<button id="btn-compact" class="btn btn-primary">${copyFeedback ? 'Đã copy /compact' : 'Copy /compact'}</button>`
              : ''
          }
        </div>
      </div>
    </div>

    <div class="grid">
      <div class="metric">
        <div class="metric-label">Đã dùng (Exact)</div>
        <div class="metric-value">${formatNum(data.used_tokens)}</div>
        <div class="metric-sub">In: ${formatCompact(data.input_tokens)} · Cache: ${formatCompact(data.cache_read_tokens)}</div>
      </div>
      <div class="metric">
        <div class="metric-label">Còn lại</div>
        <div class="metric-value" style="color:${strokeColor}">${formatNum(data.remaining_tokens)}</div>
        <div class="metric-sub">Giới hạn: ${formatCompact(data.context_limit)}</div>
      </div>
      <div class="metric">
        <div class="metric-label">Cache Hit Rate</div>
        <div class="metric-value">${(data.cache_hit_pct ?? 0).toFixed(1)}%</div>
        <div class="metric-sub">Tiết kiệm prompt cache</div>
      </div>
      <div class="metric">
        <div class="metric-label">Dự kiến lượt tới</div>
        <div class="metric-value">${formatCompact(data.projected_tokens)}</div>
        <div class="metric-sub">Còn ~${(data.projected_remaining_pct ?? 100).toFixed(1)}%</div>
      </div>
      <div class="metric">
        <div class="metric-label">Tốc độ tăng</div>
        <div class="metric-value">${data.burn_rate && data.burn_rate > 0 ? `+${formatCompact(data.burn_rate)}` : '—'}</div>
        <div class="metric-sub">${data.est_steps_left !== null && data.est_steps_left !== undefined ? `~${data.est_steps_left} bước nữa` : 'Chưa đủ mẫu'}</div>
      </div>
      <div class="metric">
        <div class="metric-label">Số lượt API / Nén</div>
        <div class="metric-value">${data.api_calls ?? 0} / ${data.compaction_count ?? 0}</div>
        <div class="metric-sub">Tổng steps: ${data.total_steps ?? 0}</div>
      </div>
    </div>

    <div class="card">
      <div class="section-header">
        <span>Lịch sử tăng trưởng Context</span>
        <span>${(data.history || []).length} API calls</span>
      </div>
      ${buildSparkline(data.history || [], data.context_limit || 200000)}
    </div>

    <div class="card footer-row">
      <div class="limit-group">
        <span style="font-size:12px;color:var(--text-secondary);">Context Limit:</span>
        <select id="limit-select">${limitOptions}</select>
      </div>
      <span style="font-size:11px;color:var(--text-tertiary);">Nguồn: ${escapeHtml(data.limit_source || 'auto')}</span>
    </div>
  `;

  bindEvents();
}

function bindEvents(): void {
  document.getElementById('toggle-live')?.addEventListener('click', () => {
    isLive = !isLive;
    render();
    if (isLive) {
      void fetchLive();
    }
  });

  document.getElementById('btn-refresh')?.addEventListener('click', () => {
    void fetchLive();
  });

  document.getElementById('conv-select')?.addEventListener('change', (e) => {
    const target = e.target as HTMLSelectElement;
    selectedConvId = target.value || 'auto';
    void fetchLive();
  });

  document.getElementById('limit-select')?.addEventListener('change', (e) => {
    const target = e.target as HTMLSelectElement;
    const val = target.value;
    void updateContextLimit(val === 'auto' ? null : Number(val));
  });

  document.getElementById('btn-compact')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText('/compact');
      copyFeedback = true;
      render();
      window.setTimeout(() => {
        copyFeedback = false;
        render();
      }, 1800);
    } catch {
      // Clipboard may be restricted in some webviews
    }
  });
}

async function fetchLive(): Promise<void> {
  if (inFlight) return;
  inFlight = true;
  try {
    const res = await app.callServerTool({
      name: 'get_live_context',
      arguments: { conversation_id: selectedConvId },
    });
    if (res?.structuredContent) {
      currentData = res.structuredContent as ContextPayload;
      render();
    }
  } catch (err) {
    console.error('Failed to poll live context:', err);
  } finally {
    inFlight = false;
  }
}

async function updateContextLimit(limit: number | null): Promise<void> {
  if (!currentData?.model) return;
  try {
    const res = await app.callServerTool({
      name: 'set_context_limit',
      arguments: {
        model: currentData.model,
        limit,
        conversation_id: selectedConvId,
      },
    });
    if (res?.structuredContent) {
      currentData = res.structuredContent as ContextPayload;
      render();
    }
  } catch (err) {
    console.error('Failed to set context limit:', err);
  }
}

// Register handlers BEFORE connect()
app.ontoolinput = ({ arguments: args }) => {
  if (args && typeof args === 'object' && 'conversation_id' in args && typeof args.conversation_id === 'string') {
    selectedConvId = args.conversation_id || 'auto';
  }
};

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    currentData = result.structuredContent as ContextPayload;
    render();
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function init(): Promise<void> {
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

  if (!currentData) {
    await fetchLive();
  }

  pollTimer = window.setInterval(() => {
    if (isLive) {
      void fetchLive();
    }
  }, 2500);
}

void init();
