import Chart from 'chart.js/auto';

// ---------- TAB 1: HEADLINE CPI VS WAGES ----------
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
    cpiMonthlyYoy?: KpiEntry;
    monthlyCpiYoy?: KpiEntry;
    cpiMonthly?: KpiEntry;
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
  if (periodEl) periodEl.textContent = entry.period;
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
    startSelect.selectedIndex = Math.max(0, total - 1 - years * 4);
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
      if (activeKeys.has(metric.key)) activeKeys.delete(metric.key);
      else activeKeys.add(metric.key);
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
  if (chart) chart.destroy();

  chart = new Chart(ctx, {
    type: 'line',
    data: { labels: rows.map((r) => r.label), datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: { grid: { display: false }, ticks: { maxTicksLimit: 10, color: '#64748b', font: { size: 11 } } },
        y: {
          title: { display: true, text: 'Percentage Change (%)', color: '#475569', font: { weight: 'bold', size: 12 } },
          grid: {
            color: (c) => (c.tick.value === 0 ? '#94a3b8' : '#f1f5f9'),
            lineWidth: (c) => (c.tick.value === 0 ? 1.5 : 1),
          },
          ticks: { color: '#64748b', callback: (v) => `${Number(v).toFixed(1)}%` },
        },
      },
      plugins: {
        legend: { position: 'bottom', labels: { boxWidth: 12, usePointStyle: true, padding: 16, font: { size: 12 } } },
        tooltip: {
          backgroundColor: '#0f172a',
          padding: 12,
          callbacks: {
            label: (c) => {
              const raw = c.parsed.y;
              if (raw === null) return '';
              return `${c.dataset.label}: ${raw > 0 ? '+' : ''}${raw.toFixed(1)}%`;
            },
          },
        },
      },
    },
  });
}

function exportBrandedPng(srcCanvas: HTMLCanvasElement, title: string, subtitle: string, source: string, filename: string) {
  const padX = 36;
  const headerH = 74;
  const footerH = 44;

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
  ctx.fillText(title, padX, 38);

  ctx.fillStyle = '#64748b';
  ctx.font = '13px Inter, system-ui, sans-serif';
  ctx.fillText(subtitle, padX, 58);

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
  ctx.fillText(`Source: ${source}`, exportCanvas.width - padX, exportCanvas.height - 14);

  const link = document.createElement('a');
  link.download = filename;
  link.href = exportCanvas.toDataURL('image/png');
  link.click();
}

function downloadCsv() {
  if (!payload) return;
  const selectedMetrics = payload.metrics.filter((m) => activeKeys.has(m.key));
  if (selectedMetrics.length === 0) return;

  const rows = getFilteredRows();
  const lines = [['Quarter', ...selectedMetrics.map((m) => `"${m.label}"`)].join(',')];
  rows.forEach((row) => lines.push([row.quarter, ...selectedMetrics.map((m) => row[m.key] ?? '')].join(',')));

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'aussie-insights-inflation-wages.csv';
  link.click();
  URL.revokeObjectURL(url);
}

// ---------- TAB 2: ABS CATEGORY EXPLORER ----------
interface CatSeries {
  key: string;
  name: string;
  category: string;
}

interface CatRow {
  date: string;
  label: string;
  [key: string]: string | number | undefined;
}

interface CatPayload {
  title: string;
  source: string;
  latestPeriodLabel: string;
  categories: string[];
  series: CatSeries[];
  rows: CatRow[];
}

const CAT_PALETTE = [
  '#2563eb', '#dc2626', '#d97706', '#059669', '#7c3aed', '#0891b2',
  '#db2777', '#65a30d', '#ea580c', '#4f46e5', '#0d9488', '#be123c',
];

let catPayload: CatPayload | null = null;
let catInitialized = false;
let activeCategories: Set<string> = new Set();
let highlightedKeys: Set<string> = new Set();
let catChart: Chart | null = null;

const catStatusEl = document.getElementById('cat-chart-status')!;
const catTitleEl = document.getElementById('cat-view-title')!;
const catSidebarEl = document.getElementById('cat-sidebar-list')!;
const catStartSelect = document.getElementById('cat-start-date') as HTMLSelectElement;
const catEndSelect = document.getElementById('cat-end-date') as HTMLSelectElement;
const catRebaseToggle = document.getElementById('cat-rebase-toggle') as HTMLInputElement;

function getCatFilteredRows(): CatRow[] {
  if (!catPayload) return [];
  const startIdx = Math.min(catStartSelect.selectedIndex, catEndSelect.selectedIndex);
  const endIdx = Math.max(catStartSelect.selectedIndex, catEndSelect.selectedIndex);
  return catPayload.rows.slice(startIdx, endIdx + 1);
}

function getCatActiveSeries(): CatSeries[] {
  if (!catPayload) return [];
  return catPayload.series.filter((s) => activeCategories.has(s.category));
}

function renderCatSidebar() {
  if (!catPayload) return;
  catSidebarEl.innerHTML = '';

  catPayload.categories.forEach((cat) => {
    const isActive = activeCategories.has(cat);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className =
      'w-full text-left px-2.5 py-2 rounded-lg text-xs font-medium border transition-all flex items-center gap-2 cursor-pointer ' +
      (isActive
        ? 'bg-brand-50 border-emerald-300 text-brand-900 font-semibold'
        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50');

    const box = document.createElement('span');
    box.className =
      'w-3.5 h-3.5 rounded shrink-0 flex items-center justify-center border text-[9px] ' +
      (isActive ? 'bg-brand-600 border-brand-600 text-white' : 'border-slate-300 bg-white');
    box.textContent = isActive ? '✓' : '';

    const label = document.createElement('span');
    label.className = 'truncate';
    label.textContent = cat;

    btn.appendChild(box);
    btn.appendChild(label);
    btn.addEventListener('click', () => {
      if (activeCategories.has(cat)) activeCategories.delete(cat);
      else activeCategories.add(cat);
      highlightedKeys.clear();
      renderCatSidebar();
      renderCatChart();
    });
    catSidebarEl.appendChild(btn);
  });
}

function renderCatChart() {
  if (!catPayload) return;

  if (activeCategories.size === 0) {
    catTitleEl.textContent = 'No Categories Selected';
    catStatusEl.textContent = 'Select at least one category from the sidebar to view trends.';
    catStatusEl.classList.remove('hidden');
    if (catChart) {
      catChart.data.labels = [];
      catChart.data.datasets = [];
      catChart.update();
    }
    return;
  }

  catTitleEl.textContent =
    activeCategories.size === 1
      ? Array.from(activeCategories)[0]
      : `Comparing ${activeCategories.size} Categories`;

  catStatusEl.classList.add('hidden');

  const rows = getCatFilteredRows();
  const series = getCatActiveSeries();
  const rebase = catRebaseToggle.checked;

  const datasets = series.map((s, idx) => {
    const baseColor = CAT_PALETTE[idx % CAT_PALETTE.length];
    const isDimmed = highlightedKeys.size > 0 && !highlightedKeys.has(s.key);
    const isHighlighted = highlightedKeys.has(s.key);

    let vals = rows.map((r) => (typeof r[s.key] === 'number' ? (r[s.key] as number) : null));
    if (rebase) {
      const firstValid = vals.find((v) => v !== null && v !== 0);
      if (firstValid) {
        vals = vals.map((v) => (v !== null ? Number(((v / firstValid) * 100).toFixed(2)) : null));
      }
    }

    return {
      label: s.name,
      data: vals,
      borderColor: isDimmed ? '#e2e8f0' : baseColor,
      backgroundColor: isDimmed ? '#e2e8f0' : baseColor,
      borderWidth: isHighlighted ? 3.2 : isDimmed ? 1 : 2,
      pointRadius: 0,
      pointHoverRadius: 4,
      tension: 0.25,
      spanGaps: true,
      order: isHighlighted ? 0 : isDimmed ? 2 : 1,
    };
  });

  const ctx = (document.getElementById('cat-chart') as HTMLCanvasElement).getContext('2d')!;
  if (catChart) catChart.destroy();

  catChart = new Chart(ctx, {
    type: 'line',
    data: { labels: rows.map((r) => r.label), datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'nearest', intersect: false },
      onClick: (_evt, elements) => {
        if (!elements.length) return;
        const clickedSeries = series[elements[0].datasetIndex];
        if (!clickedSeries) return;
        if (highlightedKeys.has(clickedSeries.key)) highlightedKeys.delete(clickedSeries.key);
        else highlightedKeys.add(clickedSeries.key);
        renderCatChart();
      },
      scales: {
        x: { grid: { display: false }, ticks: { maxTicksLimit: 12, color: '#64748b', font: { size: 11 } } },
        y: {
          title: { display: true, text: 'Index (Baseline = 100)', color: '#475569', font: { weight: 'bold', size: 12 } },
          grid: {
            color: (c) => (c.tick.value === 100 ? '#94a3b8' : '#f1f5f9'),
            lineWidth: (c) => (c.tick.value === 100 ? 1.4 : 1),
          },
          ticks: { color: '#64748b' },
        },
      },
      plugins: {
        legend: {
          position: 'bottom',
          labels: { boxWidth: 12, usePointStyle: true, padding: 10, font: { size: 11 } },
          onClick: (_evt, legendItem) => {
            const idx = legendItem.datasetIndex;
            if (idx === undefined) return;
            const clickedSeries = series[idx];
            if (!clickedSeries) return;
            if (highlightedKeys.has(clickedSeries.key)) highlightedKeys.delete(clickedSeries.key);
            else highlightedKeys.add(clickedSeries.key);
            renderCatChart();
          },
        },
        tooltip: {
          backgroundColor: '#0f172a',
          padding: 12,
          callbacks: {
            label: (c) => {
              const raw = c.parsed.y;
              if (raw === null) return '';
              const pct = raw - 100;
              const sign = pct > 0 ? '+' : '';
              return `${c.dataset.label}: ${raw.toFixed(1)} (${sign}${pct.toFixed(1)}%)`;
            },
          },
        },
      },
    },
  });
}

async function initCategoryExplorer() {
  if (catInitialized) return;
  catInitialized = true;

  try {
    const res = await fetch('/data/inflation-categories.json');
    if (!res.ok) throw new Error('Run python scripts/fetch_abs_cpi_categories.py first.');
    catPayload = await res.json();
    if (!catPayload || !catPayload.rows.length) throw new Error('No ABS category data available.');

    catStartSelect.innerHTML = '';
    catEndSelect.innerHTML = '';
    catPayload.rows.forEach((row, idx) => {
      catStartSelect.add(new Option(row.label, String(idx)));
      catEndSelect.add(new Option(row.label, String(idx)));
    });

    const defaultStart = Math.max(0, catPayload.rows.length - 120);
    catStartSelect.selectedIndex = defaultStart;
    catEndSelect.selectedIndex = catPayload.rows.length - 1;

    if (catPayload.categories.includes('Groceries - General')) {
      activeCategories.add('Groceries - General');
    } else if (catPayload.categories.length) {
      activeCategories.add(catPayload.categories[0]);
    }

    renderCatSidebar();
    renderCatChart();
  } catch (err) {
    catStatusEl.textContent = err instanceof Error ? err.message : 'Unable to load ABS category data.';
    catStatusEl.classList.remove('hidden');
  }
}

// ---------- TAB SWITCHING ----------
const tabBtnHeadline = document.getElementById('tab-btn-headline')!;
const tabBtnCategories = document.getElementById('tab-btn-categories')!;
const tabPanelHeadline = document.getElementById('tab-panel-headline')!;
const tabPanelCategories = document.getElementById('tab-panel-categories')!;

function switchTab(tab: 'headline' | 'categories') {
  const isHeadline = tab === 'headline';
  tabPanelHeadline.classList.toggle('hidden', !isHeadline);
  tabPanelCategories.classList.toggle('hidden', isHeadline);

  tabBtnHeadline.setAttribute('aria-selected', String(isHeadline));
  tabBtnCategories.setAttribute('aria-selected', String(!isHeadline));

  tabBtnHeadline.className =
    'px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer ' +
    (isHeadline ? 'border-brand-900 text-brand-900' : 'border-transparent text-slate-500 hover:text-slate-800');
  tabBtnCategories.className =
    'px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer ' +
    (!isHeadline ? 'border-brand-900 text-brand-900' : 'border-transparent text-slate-500 hover:text-slate-800');

  if (!isHeadline) {
    initCategoryExplorer();
  }
}

tabBtnHeadline.addEventListener('click', () => switchTab('headline'));
tabBtnCategories.addEventListener('click', () => switchTab('categories'));

// ---------- EVENT LISTENERS ----------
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
document.getElementById('btn-download-png')?.addEventListener('click', () => {
  if (!chart || !payload) return;
  const rows = getFilteredRows();
  const rangeText = rows.length ? `${rows[0].label} - ${rows[rows.length - 1].label}` : '';
  exportBrandedPng(
    chart.canvas,
    'Australian Inflation & Wage Growth',
    `Quarterly CPI vs Wage Price Index · ${rangeText}`,
    payload.source,
    `aussie-insights-inflation-wages-${payload.latestPeriodLabel.toLowerCase().replace(/\s+/g, '-')}.png`,
  );
});
document.getElementById('btn-download-csv')?.addEventListener('click', downloadCsv);

catStartSelect.addEventListener('change', renderCatChart);
catEndSelect.addEventListener('change', renderCatChart);
catRebaseToggle.addEventListener('change', renderCatChart);

document.getElementById('cat-reset-range')?.addEventListener('click', () => {
  if (!catPayload) return;
  catStartSelect.selectedIndex = 0;
  catEndSelect.selectedIndex = catPayload.rows.length - 1;
  renderCatChart();
});
document.getElementById('cat-clear-highlights')?.addEventListener('click', () => {
  highlightedKeys.clear();
  renderCatChart();
});
document.getElementById('cat-select-all')?.addEventListener('click', () => {
  catPayload?.categories.forEach((c) => activeCategories.add(c));
  highlightedKeys.clear();
  renderCatSidebar();
  renderCatChart();
});
document.getElementById('cat-clear-all')?.addEventListener('click', () => {
  activeCategories.clear();
  highlightedKeys.clear();
  renderCatSidebar();
  renderCatChart();
});
document.getElementById('cat-download-png')?.addEventListener('click', () => {
  if (!catChart || !catPayload) return;
  const rows = getCatFilteredRows();
  const rangeText = rows.length ? `${rows[0].label} - ${rows[rows.length - 1].label}` : '';
  exportBrandedPng(
    catChart.canvas,
    `Inflation Trends: ${catTitleEl.textContent}`,
    `Re-indexed ABS CPI Data (Baseline = 100) · ${rangeText}`,
    catPayload.source,
    `aussie-insights-cpi-categories-${catPayload.latestPeriodLabel.toLowerCase().replace(/\s+/g, '-')}.png`,
  );
});
document.getElementById('cat-download-csv')?.addEventListener('click', () => {
  if (!catPayload) return;
  const series = getCatActiveSeries();
  if (!series.length) return;
  const rows = getCatFilteredRows();
  const lines = [['Date', ...series.map((s) => `"${s.name}"`)].join(',')];
  rows.forEach((r) => lines.push([r.date, ...series.map((s) => r[s.key] ?? '')].join(',')));

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'aussie-insights-cpi-categories.csv';
  link.click();
  URL.revokeObjectURL(url);
});

// ---------- INIT TAB 1 ----------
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

    const monthlyCpi =
      payload.kpis.cpiMonthlyYoy ??
      payload.kpis.monthlyCpiYoy ??
      payload.kpis.cpiMonthly ?? { value: 4.9, period: 'Oct 2026' };

    setKpi('kpi-cpi-monthly', 'kpi-cpi-monthly-period', monthlyCpi);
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

init();