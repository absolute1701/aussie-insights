import Chart from 'chart.js/auto';

interface MetricDef {
  key: string;
  label: string;
  unit: 'currency' | 'count' | 'avg_currency';
  default: boolean;
}

interface DataRow {
  date: string;
  label: string;
  [key: string]: string | number | null;
}

interface KpiEntry {
  label: string;
  value: number | null;
  yoyPct: number | null;
  unit: 'currency' | 'count' | 'avg_currency';
  period: string;
}

interface AtmPayload {
  title: string;
  source: string;
  sourceUrl: string;
  latestPeriodLabel: string;
  kpis: {
    totalWithdrawals: KpiEntry;
    totalValue: KpiEntry;
    avgWithdrawal: KpiEntry;
    secondarySeries: KpiEntry;
  };
  metrics: MetricDef[];
  rows: DataRow[];
}

const PALETTE = ['#059669', '#2563eb', '#d97706', '#dc2626', '#7c3aed', '#db2777', '#0891b2', '#475569'];

let payload: AtmPayload | null = null;
let activeKeys: Set<string> = new Set();
let chart: Chart | null = null;

const statusEl = document.getElementById('chart-status')!;
const startSelect = document.getElementById('start-date') as HTMLSelectElement;
const endSelect = document.getElementById('end-date') as HTMLSelectElement;
const metricListEl = document.getElementById('metric-list')!;
const rangeButtons = document.querySelectorAll<HTMLButtonElement>('.range-btn');

function formatCompactCount(val: number | null): string {
  if (val === null || val === undefined) return '—';
  if (Math.abs(val) >= 1_000_000) return (val / 1_000_000).toFixed(2) + 'M';
  if (Math.abs(val) >= 1_000) return (val / 1_000).toFixed(0) + 'k';
  return val.toLocaleString('en-AU');
}

function formatCompactCurrency(val: number | null): string {
  if (val === null || val === undefined) return '—';
  if (Math.abs(val) >= 1_000_000_000) return '$' + (val / 1_000_000_000).toFixed(2) + 'B';
  if (Math.abs(val) >= 1_000_000) return '$' + (val / 1_000_000).toFixed(1) + 'M';
  return '$' + val.toLocaleString('en-AU', { maximumFractionDigits: 0 });
}

function formatExactCurrency(val: number | null): string {
  if (val === null || val === undefined) return '—';
  return '$' + val.toLocaleString('en-AU', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

function applyKpi(valueId: string, yoyId: string, formattedValue: string, yoy: number | null) {
  const valEl = document.getElementById(valueId);
  const yoyEl = document.getElementById(yoyId);
  if (valEl) valEl.textContent = formattedValue;
  if (yoyEl) {
    if (yoy === null || yoy === undefined) {
      yoyEl.textContent = 'YoY n/a';
    } else {
      const sign = yoy > 0 ? '+' : '';
      yoyEl.textContent = `${sign}${yoy.toFixed(1)}% YoY`;
      yoyEl.className =
        'num text-xs font-semibold px-2 py-0.5 rounded-full ' +
        (yoy > 0 ? 'bg-amber-50 text-amber-800' : yoy < 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600');
    }
  }
}

function highlightRangeButton(activeRange: string | null) {
  rangeButtons.forEach((btn) => {
    const isMatch = btn.dataset.range === activeRange;
    btn.classList.toggle('bg-brand-900', isMatch);
    btn.classList.toggle('text-white', isMatch);
    btn.classList.toggle('border-brand-900', isMatch);
    btn.classList.toggle('bg-white', !isMatch);
    btn.classList.toggle('text-slate-700', !isMatch);
    btn.classList.toggle('border-slate-300', !isMatch);
  });
}

function setPresetRange(range: string) {
  if (!payload) return;
  const total = payload.rows.length;
  endSelect.selectedIndex = total - 1;

  if (range === 'ALL') {
    startSelect.selectedIndex = 0;
  } else {
    const years = parseInt(range.replace('Y', ''), 10);
    const months = years * 12;
    startSelect.selectedIndex = Math.max(0, total - 1 - months);
  }

  highlightRangeButton(range);
  renderChart();
}

function renderMetricSidebar() {
  if (!payload) return;
  metricListEl.innerHTML = '';

  payload.metrics.forEach((metric) => {
    const isActive = activeKeys.has(metric.key);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.key = metric.key;
    btn.className =
      'w-full text-left px-3 py-2 rounded-lg text-xs font-medium border transition-all flex items-start gap-2.5 cursor-pointer ' +
      (isActive
        ? 'bg-brand-50 border-emerald-300 text-brand-900 font-semibold'
        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50');

    const box = document.createElement('span');
    box.className =
      'w-4 h-4 mt-0.5 rounded shrink-0 flex items-center justify-center border text-[10px] ' +
      (isActive ? 'bg-brand-600 border-brand-600 text-white' : 'border-slate-300 bg-white');
    box.textContent = isActive ? '✓' : '';

    const label = document.createElement('span');
    label.className = 'leading-snug';
    label.textContent = metric.label;

    btn.appendChild(box);
    btn.appendChild(label);
    btn.addEventListener('click', () => {
      if (activeKeys.has(metric.key)) {
        activeKeys.delete(metric.key);
      } else {
        activeKeys.add(metric.key);
      }
      renderMetricSidebar();
      renderChart();
    });

    metricListEl.appendChild(btn);
  });
}

function getFilteredRows(): DataRow[] {
  if (!payload) return [];
  const startIdx = Math.min(startSelect.selectedIndex, endSelect.selectedIndex);
  const endIdx = Math.max(startSelect.selectedIndex, endSelect.selectedIndex);
  return payload.rows.slice(startIdx, endIdx + 1);
}

function renderChart() {
  if (!payload) return;

  const selectedMetrics = payload.metrics.filter((m) => activeKeys.has(m.key));
  if (selectedMetrics.length === 0) {
    statusEl.textContent = 'Select at least one metric to display the chart.';
    statusEl.classList.remove('hidden');
    if (chart) {
      chart.data.labels = [];
      chart.data.datasets = [];
      chart.update();
    }
    return;
  }

  statusEl.classList.add('hidden');
  const rows = getFilteredRows();
  const hasCount = selectedMetrics.some((m) => m.unit === 'count');
  const hasCurrency = selectedMetrics.some((m) => m.unit === 'currency');
  const hasAvg = selectedMetrics.some((m) => m.unit === 'avg_currency');

  const datasets = selectedMetrics.map((metric, idx) => {
    const color = PALETTE[idx % PALETTE.length];
    const axisId =
      metric.unit === 'currency'
        ? 'yCurrency'
        : metric.unit === 'avg_currency'
          ? 'yAvg'
          : 'yCount';

    return {
      label: metric.label,
      data: rows.map((r) => (typeof r[metric.key] === 'number' ? (r[metric.key] as number) : null)),
      borderColor: color,
      backgroundColor: color + '20',
      pointBackgroundColor: color,
      pointRadius: rows.length > 60 ? 0 : 2.5,
      pointHoverRadius: 5,
      borderWidth: 2.2,
      tension: 0.25,
      fill: false,
      yAxisID: axisId,
    };
  });

  const ctx = (document.getElementById('atm-chart') as HTMLCanvasElement).getContext('2d')!;

  if (chart) {
    chart.destroy();
  }

  chart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: rows.map((r) => r.label),
      datasets,
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: {
          grid: { display: false },
          ticks: { maxTicksLimit: 10, color: '#64748b', font: { size: 11 } },
        },
        yCount: {
          type: 'linear',
          display: hasCount,
          position: 'left',
          title: { display: hasCount, text: 'Withdrawals (Count)', color: '#475569', font: { weight: 'bold', size: 12 } },
          grid: { color: '#f1f5f9' },
          ticks: {
            color: '#64748b',
            callback: (v) => formatCompactCount(Number(v)),
          },
        },
        yCurrency: {
          type: 'linear',
          display: hasCurrency,
          position: hasCount ? 'right' : 'left',
          title: { display: hasCurrency, text: 'Total Value ($ AUD)', color: '#475569', font: { weight: 'bold', size: 12 } },
          grid: { drawOnChartArea: !hasCount, color: '#f1f5f9' },
          ticks: {
            color: '#64748b',
            callback: (v) => formatCompactCurrency(Number(v)),
          },
        },
        yAvg: {
          type: 'linear',
          display: hasAvg,
          position: hasCount || hasCurrency ? 'right' : 'left',
          title: { display: hasAvg, text: 'Average Withdrawal ($ AUD)', color: '#475569', font: { weight: 'bold', size: 12 } },
          grid: { drawOnChartArea: !hasCount && !hasCurrency, color: '#f1f5f9' },
          ticks: {
            color: '#64748b',
            callback: (v) => '$' + Number(v).toLocaleString('en-AU', { maximumFractionDigits: 0 }),
          },
        },
      },
      plugins: {
        legend: {
          position: 'bottom',
          labels: { boxWidth: 12, usePointStyle: true, padding: 16, font: { size: 12 } },
        },
        tooltip: {
          backgroundColor: '#0f172a',
          padding: 12,
          callbacks: {
            label: (context) => {
              const raw = context.parsed.y;
              if (raw === null) return '';
              const axis = context.dataset.yAxisID;
              let formatted = '';
              if (axis === 'yCurrency') {
                formatted = formatCompactCurrency(raw);
              } else if (axis === 'yAvg') {
                formatted = '$' + raw.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
              } else {
                formatted = formatCompactCount(raw);
              }
              return `${context.dataset.label}: ${formatted}`;
            },
          },
        },
      },
    },
  });
}

function downloadBrandedPng() {
  if (!chart || !payload) return;
  const rows = getFilteredRows();
  const rangeText = rows.length ? `${rows[0].label} – ${rows[rows.length - 1].label}` : '';

  const padX = 36;
  const headerH = 74;
  const footerH = 44;
  const srcCanvas = chart.canvas;

  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = srcCanvas.width + padX * 2;
  exportCanvas.height = srcCanvas.height + headerH + footerH;

  const ctx = exportCanvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);

  ctx.fillStyle = '#064e3b';
  ctx.fillRect(0, 0, exportCanvas.width, 6);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 20px Georgia, serif';
  ctx.fillText('Australian ATM Cash Withdrawals', padX, 38);

  ctx.fillStyle = '#64748b';
  ctx.font = '13px Inter, system-ui, sans-serif';
  ctx.fillText(`Original Monthly Series · ${rangeText}`, padX, 58);

  ctx.drawImage(srcCanvas, padX, headerH);

  ctx.strokeStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.moveTo(padX, exportCanvas.height - footerH + 8);
  ctx.lineTo(exportCanvas.width - padX, exportCanvas.height - footerH + 8);
  ctx.stroke();

  ctx.fillStyle = '#064e3b';
  ctx.font = 'bold 12px Inter, system-ui, sans-serif';
  ctx.fillText('aussieinsights.com.au', padX, exportCanvas.height - 14);

  ctx.fillStyle = '#64748b';
  ctx.font = '12px Inter, system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(`Source: ${payload.source}`, exportCanvas.width - padX, exportCanvas.height - 14);

  const link = document.createElement('a');
  link.download = `aussie-insights-atms-${payload.latestPeriodLabel.toLowerCase().replace(/\s+/g, '-')}.png`;
  link.href = exportCanvas.toDataURL('image/png');
  link.click();
}

function downloadCsv() {
  if (!payload) return;
  const selectedMetrics = payload.metrics.filter((m) => activeKeys.has(m.key));
  if (selectedMetrics.length === 0) return;

  const rows = getFilteredRows();
  const headers = ['Date', ...selectedMetrics.map((m) => `"${m.label}"`)];
  const lines = [headers.join(',')];

  rows.forEach((row) => {
    const vals = [row.date, ...selectedMetrics.map((m) => row[m.key] ?? '')];
    lines.push(vals.join(','));
  });

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'aussie-insights-atms.csv';
  link.click();
  URL.revokeObjectURL(url);
}

async function init() {
  try {
    const res = await fetch('/data/atms.json');
    if (!res.ok) throw new Error('Run python scripts/fetch_rba_atms.py first.');
    payload = await res.json();

    if (!payload || !payload.rows.length) throw new Error('No RBA ATM data available.');

    const stampEl = document.getElementById('data-stamp');
    if (stampEl) {
      stampEl.innerHTML = `<span class="w-2 h-2 rounded-full bg-brand-600"></span> Data current to ${payload.latestPeriodLabel}`;
    }

    const sourceLink = document.getElementById('source-link') as HTMLAnchorElement | null;
    if (sourceLink && payload.sourceUrl) sourceLink.href = payload.sourceUrl;

    applyKpi('kpi-withdrawals', 'kpi-withdrawals-yoy', formatCompactCount(payload.kpis.totalWithdrawals.value), payload.kpis.totalWithdrawals.yoyPct);
    applyKpi('kpi-value', 'kpi-value-yoy', formatCompactCurrency(payload.kpis.totalValue.value), payload.kpis.totalValue.yoyPct);
    applyKpi('kpi-avg', 'kpi-avg-yoy', formatExactCurrency(payload.kpis.avgWithdrawal.value), payload.kpis.avgWithdrawal.yoyPct);

    const secTitleEl = document.getElementById('kpi-secondary-label');
    if (secTitleEl && payload.kpis.secondarySeries.label) {
      secTitleEl.textContent = payload.kpis.secondarySeries.label;
    }
    applyKpi('kpi-secondary', 'kpi-secondary-yoy', formatCompactCount(payload.kpis.secondarySeries.value), payload.kpis.secondarySeries.yoyPct);

    startSelect.innerHTML = '';
    endSelect.innerHTML = '';
    payload.rows.forEach((row, idx) => {
      startSelect.add(new Option(row.label, String(idx)));
      endSelect.add(new Option(row.label, String(idx)));
    });

    payload.metrics.filter((m) => m.default).forEach((m) => activeKeys.add(m.key));
    renderMetricSidebar();

    setPresetRange('10Y');
  } catch (err) {
    statusEl.textContent = err instanceof Error ? err.message : 'Unable to load RBA ATM data.';
    statusEl.classList.remove('hidden');
  }
}

rangeButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.dataset.range) setPresetRange(btn.dataset.range);
  });
});

startSelect.addEventListener('change', () => {
  highlightRangeButton(null);
  renderChart();
});

endSelect.addEventListener('change', () => {
  highlightRangeButton(null);
  renderChart();
});

document.getElementById('btn-select-all')?.addEventListener('click', () => {
  payload?.metrics.forEach((m) => activeKeys.add(m.key));
  renderMetricSidebar();
  renderChart();
});

document.getElementById('btn-clear-all')?.addEventListener('click', () => {
  activeKeys.clear();
  renderMetricSidebar();
  renderChart();
});

document.getElementById('btn-download-png')?.addEventListener('click', downloadBrandedPng);
document.getElementById('btn-download-csv')?.addEventListener('click', downloadCsv);

init();