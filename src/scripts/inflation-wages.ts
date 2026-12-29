import Chart from 'chart.js/auto';

interface MetricDef {
  key: string;
  label: string;
  default: boolean;
}

interface DataRow {
  date: string;
  quarter: string;
  label: string;
  [key: string]: string | number | null;
}

interface KpiEntry {
  value: number | null;
  period: string;
}

interface InflationWagesPayload {
  title: string;
  source: string;
  sourceUrl: string;
  latestPeriodLabel: string;
  kpis: {
    cpiYoy: KpiEntry;
    trimmedMeanYoy: KpiEntry;
    wpiYoy: KpiEntry;
    realWageGrowth: KpiEntry;
  };
  metrics: MetricDef[];
  rows: DataRow[];
}

const COLOR_MAP: Record<string, string> = {
  cpi_yoy: '#dc2626',
  wpi_yoy: '#2563eb',
  real_wage_growth: '#059669',
  trimmed_mean_yoy: '#d97706',
  weighted_median_yoy: '#7c3aed',
  cpi_qoq: '#f97316',
  wpi_qoq: '#0891b2',
};

let payload: InflationWagesPayload | null = null;
let activeKeys: Set<string> = new Set();
let chart: Chart | null = null;

const statusEl = document.getElementById('chart-status')!;
const startSelect = document.getElementById('start-date') as HTMLSelectElement;
const endSelect = document.getElementById('end-date') as HTMLSelectElement;
const metricListEl = document.getElementById('metric-list')!;
const rangeButtons = document.querySelectorAll<HTMLButtonElement>('.range-btn');

function formatPct(val: number | null, showPlus = false): string {
  if (val === null || val === undefined) return '—';
  const sign = showPlus && val > 0 ? '+' : '';
  return `${sign}${val.toFixed(1)}%`;
}

function setKpi(valueId: string, periodId: string, entry: KpiEntry, showPlus = false, colorizeReal = false) {
  const valEl = document.getElementById(valueId);
  const periodEl = document.getElementById(periodId);
  if (valEl) {
    valEl.textContent = formatPct(entry.value, showPlus);
    if (colorizeReal && entry.value !== null) {
      valEl.classList.remove('text-slate-900', 'text-emerald-700', 'text-red-600');
      valEl.classList.add(entry.value >= 0 ? 'text-emerald-700' : 'text-red-600');
    }
  }
  if (periodEl) {
    periodEl.textContent = entry.period;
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
    const quarters = years * 4;
    startSelect.selectedIndex = Math.max(0, total - 1 - quarters);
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
      'w-full text-left px-3 py-2.5 rounded-lg text-xs font-medium border transition-all flex items-start gap-2.5 cursor-pointer ' +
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

  const datasets = selectedMetrics.map((metric) => {
    const color = COLOR_MAP[metric.key] || '#475569';
    const isReal = metric.key === 'real_wage_growth';
    return {
      label: metric.label,
      data: rows.map((r) => (typeof r[metric.key] === 'number' ? (r[metric.key] as number) : null)),
      borderColor: color,
      backgroundColor: isReal ? color + '18' : color + '20',
      pointBackgroundColor: color,
      pointRadius: rows.length > 60 ? 0 : 2.5,
      pointHoverRadius: 5,
      borderWidth: isReal ? 2.6 : 2.2,
      borderDash: isReal ? [5, 4] : [],
      tension: 0.25,
      fill: isReal,
    };
  });

  const ctx = (document.getElementById('inflation-chart') as HTMLCanvasElement).getContext('2d')!;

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
        y: {
          title: { display: true, text: 'Percentage Change (%)', color: '#475569', font: { weight: 'bold', size: 12 } },
          grid: {
            color: (ctx) => (ctx.tick.value === 0 ? '#94a3b8' : '#f1f5f9'),
            lineWidth: (ctx) => (ctx.tick.value === 0 ? 1.5 : 1),
          },
          ticks: {
            color: '#64748b',
            callback: (v) => `${Number(v).toFixed(1)}%`,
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
              const sign = raw > 0 ? '+' : '';
              return `${context.dataset.label}: ${sign}${raw.toFixed(1)}%`;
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
  ctx.fillText('Australian Inflation & Wage Growth', padX, 38);

  ctx.fillStyle = '#64748b';
  ctx.font = '13px Inter, system-ui, sans-serif';
  ctx.fillText(`Quarterly CPI vs Wage Price Index · ${rangeText}`, padX, 58);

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
  link.download = `aussie-insights-inflation-wages-${payload.latestPeriodLabel.toLowerCase().replace(/\s+/g, '-')}.png`;
  link.href = exportCanvas.toDataURL('image/png');
  link.click();
}

function downloadCsv() {
  if (!payload) return;
  const selectedMetrics = payload.metrics.filter((m) => activeKeys.has(m.key));
  if (selectedMetrics.length === 0) return;

  const rows = getFilteredRows();
  const headers = ['Quarter', ...selectedMetrics.map((m) => `"${m.label}"`)];
  const lines = [headers.join(',')];

  rows.forEach((row) => {
    const vals = [row.quarter, ...selectedMetrics.map((m) => row[m.key] ?? '')];
    lines.push(vals.join(','));
  });

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'aussie-insights-inflation-wages.csv';
  link.click();
  URL.revokeObjectURL(url);
}

async function init() {
  try {
    const res = await fetch('/data/inflation-wages.json');
    if (!res.ok) throw new Error('Run python scripts/fetch_rba_inflation_wages.py first.');
    payload = await res.json();

    if (!payload || !payload.rows.length) throw new Error('No Inflation & Wages data available.');

    const stampEl = document.getElementById('data-stamp');
    if (stampEl) {
      stampEl.innerHTML = `<span class="w-2 h-2 rounded-full bg-brand-600"></span> Data current to ${payload.latestPeriodLabel}`;
    }

    setKpi('kpi-cpi', 'kpi-cpi-period', payload.kpis.cpiYoy);
    setKpi('kpi-trimmed', 'kpi-trimmed-period', payload.kpis.trimmedMeanYoy);
    setKpi('kpi-wpi', 'kpi-wpi-period', payload.kpis.wpiYoy);
    setKpi('kpi-real', 'kpi-real-period', payload.kpis.realWageGrowth, true, true);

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
    statusEl.textContent = err instanceof Error ? err.message : 'Unable to load Inflation & Wages data.';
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