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

interface TodayAlert {
  level: 'ok' | 'warning' | 'exceeded';
  usage_pct: number;
  used: number;
  allocation: number;
  remaining: number;
  rollover_delta: number;
}

interface WeeklySummary {
  today_alert: TodayAlert;
  week_pct: number;
  week_used: number;
  weekly_limit: number;
  metric_mode: 'effective' | 'total' | 'requests';
  reset_day: number;
}

interface DayBucket {
  date: string;
  weekday: number;
  label: string;
  is_today: boolean;
  is_past: boolean;
  is_future: boolean;
  used: number;
  base_allocation: number;
  effective_allocation: number;
  usage_pct: number;
  status: 'ok' | 'warning' | 'exceeded';
  input_tokens: number;
  cache_read_tokens: number;
  output_tokens: number;
  api_calls: number;
}

interface WeeklyConfig {
  reset_day: number;
  allocation_mode: 'even' | 'workdays';
  rollover_enabled: boolean;
  metric_mode: 'effective' | 'total' | 'requests';
  weekly_limit_tokens: number;
  weekly_limit_requests: number;
  warn_threshold_pct: number;
  critical_threshold_pct: number;
}

interface WeeklyPayload {
  cycle_start: string;
  cycle_end: string;
  today: string;
  days_left_including_today: number;
  metric_mode: 'effective' | 'total' | 'requests';
  weekly_limit: number;
  week_used: number;
  week_remaining: number;
  week_pct: number;
  today_alert: TodayAlert;
  days: DayBucket[];
  config: WeeklyConfig;
}

interface ContextPayload {
  found: boolean;
  error?: string;
  initial_tab?: 'context' | 'weekly';
  weekly?: WeeklyPayload;
  weekly_summary?: WeeklySummary;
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

const app = new App({ name: 'Context Meter', version: '1.1.0' }, {});

let activeTab: 'context' | 'weekly' = 'context';
let currentData: ContextPayload | null = null;
let weeklyData: WeeklyPayload | null = null;
let selectedConvId = 'auto';
let isLive = true;
let inFlight = false;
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
  if (status === 'critical' || status === 'exceeded') return 'var(--accent-critical)';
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

function renderMiniBanner(): string {
  const alert = weeklyData?.today_alert || currentData?.weekly_summary?.today_alert;
  if (!alert || alert.level === 'ok') return '';

  const isExceeded = alert.level === 'exceeded';
  const msg = isExceeded
    ? `🚨 Đã vượt mức phân bổ ngày (${alert.usage_pct.toFixed(1)}%)! Nên tiết kiệm quota hôm nay.`
    : `⚠️ Quota hôm nay đã đạt ${alert.usage_pct.toFixed(1)}% mức phân bổ ngày.`;

  const btn =
    activeTab === 'context'
      ? `<button id="btn-goto-weekly" class="btn">Xem Weekly</button>`
      : '';

  return `<div class="mini-banner ${alert.level}"><span>${msg}</span>${btn}</div>`;
}

function renderContextTab(): string {
  if (!currentData) {
    return `<div class="card empty-state">Đang đọc dữ liệu context window...</div>`;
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

  const selectHtml = `
    <div class="select-row">
      <select id="conv-select" class="full-width" aria-label="Chọn hội thoại">${convOptions}</select>
    </div>
  `;

  if (!data.found) {
    return `${selectHtml}<div class="card empty-state">${escapeHtml(data.error || 'Không tìm thấy transcript hội thoại.')}</div>`;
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

  return `
    ${selectHtml}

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
}

function renderWeeklyTab(): string {
  if (!weeklyData) {
    return `<div class="card empty-state">Đang tổng hợp usage tuần...</div>`;
  }

  const w = weeklyData;
  const ta = w.today_alert;
  const cfg = w.config;
  const isReq = w.metric_mode === 'requests';
  const fmtVal = (v: number) => (isReq ? formatNum(v) : formatCompact(v));
  const unitLabel = isReq ? 'requests' : 'tokens';

  const todayColor = getStatusColor(ta.level);
  const todayBarPct = Math.min(100, ta.usage_pct);
  const rolloverSign = ta.rollover_delta >= 0 ? '+' : '';
  const rolloverBadge =
    ta.rollover_delta !== 0
      ? `<span class="badge">${rolloverSign}${fmtVal(ta.rollover_delta)} rollover</span>`
      : '';

  const todayStatusText =
    ta.level === 'exceeded'
      ? 'Đã vượt hạn mức phân bổ hôm nay!'
      : ta.level === 'warning'
        ? 'Sắp chạm ngưỡng phân bổ hôm nay.'
        : 'Đang dùng trong mức phân bổ an toàn.';

  const maxDayVal = Math.max(
    1,
    ...w.days.map((d) => Math.max(d.used, d.effective_allocation)),
  );

  const barsHtml = w.days
    .map((d) => {
      const barColor = getStatusColor(d.status);
      const heightPct = Math.max(4, Math.min(100, (d.used / maxDayVal) * 100));
      return `
        <div class="day-col ${d.is_today ? 'today' : ''}" title="${d.date}: ${fmtVal(d.used)} / ${fmtVal(d.effective_allocation)} (${d.usage_pct}%)">
          <div class="day-pct">${d.usage_pct.toFixed(0)}%</div>
          <div class="day-bar-wrap">
            <div class="day-bar-fill" style="height:${heightPct.toFixed(1)}%;background:${barColor}"></div>
          </div>
          <div class="day-label">${d.label}${d.is_today ? '•' : ''}</div>
        </div>
      `;
    })
    .join('');

  const limitChoices = isReq
    ? [
        [500, '500 req/tuần'],
        [1000, '1,000 req/tuần'],
        [2000, '2,000 req/tuần'],
        [5000, '5,000 req/tuần'],
      ]
    : [
        [10_000_000, '10M tok/tuần'],
        [20_000_000, '20M tok/tuần'],
        [50_000_000, '50M tok/tuần'],
        [100_000_000, '100M tok/tuần'],
      ];

  const currentLimit = isReq ? cfg.weekly_limit_requests : cfg.weekly_limit_tokens;
  const hasPreset = limitChoices.some(([val]) => val === currentLimit);
  const limitOptions = [
    ...limitChoices.map(
      ([val, label]) => `<option value="${val}" ${currentLimit === val ? 'selected' : ''}>${label}</option>`,
    ),
    ...(hasPreset ? [] : [`<option value="${currentLimit}" selected>Custom (${fmtVal(currentLimit)})</option>`]),
  ].join('');

  const resetDayOptions = [
    [0, 'Thứ 2'],
    [1, 'Thứ 3'],
    [2, 'Thứ 4'],
    [3, 'Thứ 5'],
    [4, 'Thứ 6'],
    [5, 'Thứ 7'],
    [6, 'Chủ Nhật'],
  ]
    .map(([val, label]) => `<option value="${val}" ${cfg.reset_day === val ? 'selected' : ''}>${label}</option>`)
    .join('');

  return `
    <div class="card">
      <div class="section-header">
        <span>Hôm nay (${w.today})</span>
        <span style="color:${todayColor}">${ta.usage_pct.toFixed(1)}% phân bổ ngày</span>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px;">
        <span style="font-size:18px;font-weight:700;color:${todayColor}">${fmtVal(ta.used)} / ${fmtVal(ta.allocation)} ${unitLabel}</span>
        <span style="font-size:11px;color:var(--text-secondary);">Còn ${fmtVal(ta.remaining)}</span>
      </div>
      <div class="progress-track" style="margin-bottom:8px;">
        <div class="progress-fill" style="width:${todayBarPct.toFixed(1)}%;background:${todayColor}"></div>
      </div>
      <div class="badges">
        <span class="badge">${todayStatusText}</span>
        ${rolloverBadge}
      </div>
    </div>

    <div class="grid">
      <div class="metric">
        <div class="metric-label">Tổng tuần (${w.cycle_start.slice(5)} → ${w.cycle_end.slice(5)})</div>
        <div class="metric-value">${fmtVal(w.week_used)} / ${fmtVal(w.weekly_limit)}</div>
        <div class="metric-sub">${w.week_pct.toFixed(1)}% đã dùng</div>
      </div>
      <div class="metric">
        <div class="metric-label">Ngân sách tuần còn lại</div>
        <div class="metric-value">${fmtVal(w.week_remaining)}</div>
        <div class="metric-sub">Còn ${w.days_left_including_today} ngày (gồm hôm nay)</div>
      </div>
    </div>

    <div class="card">
      <div class="section-header">
        <span>Phân bổ & tiêu thụ 7 ngày</span>
        <span>${cfg.allocation_mode === 'workdays' ? 'T2–T6 nặng hơn' : 'Đều 7 ngày'}</span>
      </div>
      <div class="bars-grid">
        ${barsHtml}
      </div>
    </div>

    <div class="card">
      <div class="section-header">
        <span>Hiệu chỉnh & Cấu hình tuần</span>
        <span>Ngưỡng: ${cfg.warn_threshold_pct}% / ${cfg.critical_threshold_pct}%</span>
      </div>

      <div class="form-grid">
        <div class="form-field">
          <label for="sync-pct-input">Đồng bộ % quota tuần thực tế (1–100%)</label>
          <div class="inline-row">
            <input id="sync-pct-input" type="number" min="1" max="100" step="1" placeholder="VD: 35" />
            <button id="btn-sync-pct" class="btn">Đồng bộ</button>
          </div>
        </div>

        <div class="form-field">
          <label for="weekly-limit-select">Hạn mức tuần</label>
          <select id="weekly-limit-select">${limitOptions}</select>
        </div>

        <div class="form-field">
          <label for="metric-mode-select">Đơn vị đo</label>
          <select id="metric-mode-select">
            <option value="effective" ${cfg.metric_mode === 'effective' ? 'selected' : ''}>Effective Tokens (In+Out+10% Cache)</option>
            <option value="total" ${cfg.metric_mode === 'total' ? 'selected' : ''}>Total Tokens</option>
            <option value="requests" ${cfg.metric_mode === 'requests' ? 'selected' : ''}>API Calls (Requests)</option>
          </select>
        </div>

        <div class="form-field">
          <label for="alloc-mode-select">Chế độ phân bổ ngày</label>
          <select id="alloc-mode-select">
            <option value="even" ${cfg.allocation_mode === 'even' ? 'selected' : ''}>Đều 7 ngày (1/7)</option>
            <option value="workdays" ${cfg.allocation_mode === 'workdays' ? 'selected' : ''}>Ngày làm việc (T2–T6 nặng hơn)</option>
          </select>
        </div>

        <div class="form-field">
          <label for="reset-day-select">Ngày reset tuần</label>
          <select id="reset-day-select">${resetDayOptions}</select>
        </div>
      </div>

      <label class="checkbox-row">
        <input id="rollover-checkbox" type="checkbox" ${cfg.rollover_enabled ? 'checked' : ''} />
        <span>Cộng dồn phần dư (Rollover) từ các ngày trước sang hôm nay</span>
      </label>
    </div>
  `;
}

function render(): void {
  const root = document.getElementById('root');
  if (!root) return;

  const alertLevel = weeklyData?.today_alert?.level || currentData?.weekly_summary?.today_alert?.level || 'ok';
  const dotColor = alertLevel !== 'ok' ? getStatusColor(alertLevel) : 'transparent';

  root.innerHTML = `
    ${renderMiniBanner()}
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

    <div class="tabs">
      <button id="tab-context" class="tab-btn ${activeTab === 'context' ? 'active' : ''}">Live Context</button>
      <button id="tab-weekly" class="tab-btn ${activeTab === 'weekly' ? 'active' : ''}">
        Weekly Quota
        ${alertLevel !== 'ok' ? `<span class="tab-dot" style="background:${dotColor}"></span>` : ''}
      </button>
    </div>

    ${activeTab === 'context' ? renderContextTab() : renderWeeklyTab()}
  `;

  bindEvents();
}

function bindEvents(): void {
  document.getElementById('btn-goto-weekly')?.addEventListener('click', () => {
    activeTab = 'weekly';
    render();
    if (!weeklyData) void fetchWeekly();
  });

  document.getElementById('tab-context')?.addEventListener('click', () => {
    activeTab = 'context';
    render();
    void fetchLive();
  });

  document.getElementById('tab-weekly')?.addEventListener('click', () => {
    activeTab = 'weekly';
    render();
    void fetchWeekly();
  });

  document.getElementById('toggle-live')?.addEventListener('click', () => {
    isLive = !isLive;
    render();
    if (isLive) void refreshActiveTab();
  });

  document.getElementById('btn-refresh')?.addEventListener('click', () => {
    void refreshActiveTab();
  });

  document.getElementById('conv-select')?.addEventListener('change', (e) => {
    selectedConvId = (e.target as HTMLSelectElement).value || 'auto';
    void fetchLive();
  });

  document.getElementById('limit-select')?.addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value;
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

  document.getElementById('btn-sync-pct')?.addEventListener('click', () => {
    const input = document.getElementById('sync-pct-input') as HTMLInputElement | null;
    const pct = Number(input?.value);
    if (!Number.isFinite(pct) || pct < 1 || pct > 100) return;
    void saveWeeklyConfig({ sync_actual_quota_pct: pct });
  });

  document.getElementById('weekly-limit-select')?.addEventListener('change', (e) => {
    const val = Number((e.target as HTMLSelectElement).value);
    if (!Number.isFinite(val) || val <= 0) return;
    const isReq = weeklyData?.metric_mode === 'requests';
    void saveWeeklyConfig(isReq ? { weekly_limit_requests: val } : { weekly_limit_tokens: val });
  });

  document.getElementById('metric-mode-select')?.addEventListener('change', (e) => {
    void saveWeeklyConfig({ metric_mode: (e.target as HTMLSelectElement).value });
  });

  document.getElementById('alloc-mode-select')?.addEventListener('change', (e) => {
    void saveWeeklyConfig({ allocation_mode: (e.target as HTMLSelectElement).value });
  });

  document.getElementById('reset-day-select')?.addEventListener('change', (e) => {
    void saveWeeklyConfig({ reset_day: Number((e.target as HTMLSelectElement).value) });
  });

  document.getElementById('rollover-checkbox')?.addEventListener('change', (e) => {
    void saveWeeklyConfig({ rollover_enabled: (e.target as HTMLInputElement).checked });
  });
}

async function refreshActiveTab(): Promise<void> {
  if (activeTab === 'weekly') {
    await fetchWeekly();
  } else {
    await fetchLive();
  }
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

async function fetchWeekly(): Promise<void> {
  if (inFlight) return;
  inFlight = true;
  try {
    const res = await app.callServerTool({
      name: 'get_weekly_usage',
      arguments: {},
    });
    if (res?.structuredContent) {
      weeklyData = res.structuredContent as WeeklyPayload;
      render();
    }
  } catch (err) {
    console.error('Failed to poll weekly usage:', err);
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

async function saveWeeklyConfig(patch: Record<string, unknown>): Promise<void> {
  try {
    const res = await app.callServerTool({
      name: 'update_weekly_config',
      arguments: patch,
    });
    if (res?.structuredContent) {
      weeklyData = res.structuredContent as WeeklyPayload;
      render();
    }
  } catch (err) {
    console.error('Failed to update weekly config:', err);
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
    const sc = result.structuredContent as ContextPayload;
    currentData = sc;
    if (sc.weekly) {
      weeklyData = sc.weekly;
    }
    if (sc.initial_tab === 'weekly') {
      activeTab = 'weekly';
    }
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

  window.setInterval(() => {
    if (isLive) {
      void refreshActiveTab();
    }
  }, 2500);
}

void init();
