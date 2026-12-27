'use strict';

/**
 * Analytics dashboard + after-clinic closing.
 *
 *  * Quick date toggles (Today / Yesterday / This week / This month) plus a
 *    custom From / To picker.
 *  * Doctor-wise and diagnostics-wise breakdowns.
 *  * Daily sales, collections, discounts, outstanding balances and expenses.
 *  * Printable end-of-day closing report.
 */

window.Views = window.Views || {};

window.Views.dashboard = (() => {
  const state = {
    from: UI.todayIso(),
    to: UI.todayIso(),
    doctorId: '',
    paymentMode: '',
    closingDate: UI.todayIso(),
    data: null,
    closingData: null,
  };

  let root = null;

  /* -------------------------------- helpers ------------------------------ */

  const KEY_DIAGS = ['OCT', 'FFA', 'OCT Angio', 'OPTOS', 'Visual Fields', 'IOP'];

  function quickRange(kind) {
    const today = UI.todayIso();
    if (kind === 'today') {
      state.from = today;
      state.to = today;
    } else if (kind === 'yesterday') {
      state.from = UI.addDays(today, -1);
      state.to = state.from;
    } else if (kind === 'week') {
      const d = new Date(`${today}T00:00:00`);
      state.from = UI.addDays(today, -d.getDay());
      state.to = UI.addDays(state.from, 6);
    } else if (kind === 'month') {
      state.from = `${today.slice(0, 7)}-01`;
      state.to = today;
    } else if (kind === 'year') {
      state.from = `${today.slice(0, 4)}-01-01`;
      state.to = today;
    }
    /* The caller writes these values into the inputs (syncInputs) before
       load() runs - load() reads the inputs back, so writing them here first
       is what keeps the chip's range from being overwritten by the old dates. */
  }

  async function exportClosingExcel(btn) {
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Preparing...';
    try {
      const filename = await Api.download(
        Api.exports.dashboardUrl({ from: state.closingDate, to: state.closingDate })
      );
      UI.toast(`Closing Excel file downloaded: ${filename}`, 'success', 6000);
    } catch (err) {
      UI.toast(err.message, 'error', 8000);
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  function rangeLabel() {
    if (state.from === state.to) return UI.dateLong(state.from);
    return `${UI.dateLong(state.from)} - ${UI.dateLong(state.to)}`;
  }

  /* -------------------------------- layout ------------------------------- */

  function filterBar() {
    const doctors = App.state.doctors || [];
    const modes = (App.state.meta && App.state.meta.paymentModes) || [];
    return `
      <div class="card mb-4 dashboard-filter-card">
        <div class="card-header dashboard-filter-header">
          <div>
            <p class="dashboard-eyebrow">RETINA &amp; EYECARE CENTRE</p>
            <h2 class="card-title">Reports &amp; analytics</h2>
          </div>
          <div class="flex flex-wrap items-center gap-3">
            <div id="dash-range" class="dashboard-range"></div>
            <button type="button" id="d-export-excel" class="btn-secondary px-3 py-1 text-xs">Export Excel</button>
            <button type="button" id="d-export-pdf" class="btn-secondary px-3 py-1 text-xs">Export PDF</button>
          </div>
        </div>
        <div class="space-y-3 px-4 py-3">
          <div class="flex flex-wrap gap-2">
            <button type="button" data-range="today" class="tab-chip">Today (daily sales)</button>
            <button type="button" data-range="yesterday" class="tab-chip">Yesterday</button>
            <button type="button" data-range="week" class="tab-chip">This week</button>
            <button type="button" data-range="month" class="tab-chip">This month</button>
            <button type="button" data-range="year" class="tab-chip">This year</button>
          </div>
          <div class="grid gap-3 md:grid-cols-12">
            <div class="md:col-span-3">
              <label class="field-label" for="d-from">From date</label>
              <input id="d-from" type="date" class="field" value="${UI.escape(state.from)}" />
            </div>
            <div class="md:col-span-3">
              <label class="field-label" for="d-to">To date</label>
              <input id="d-to" type="date" class="field" value="${UI.escape(state.to)}" />
            </div>
            <div class="md:col-span-3">
              <label class="field-label" for="d-doctor">Doctor</label>
              <select id="d-doctor" class="field">
                <option value="">All doctors</option>
                ${doctors
                  .map(
                    (d) =>
                      `<option value="${d.id}" ${String(state.doctorId) === String(d.id) ? 'selected' : ''}>${UI.escape(
                        d.name
                      )}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="md:col-span-3">
              <label class="field-label" for="d-mode">Payment mode</label>
              <select id="d-mode" class="field">
                <option value="">All modes</option>
                ${modes
                  .map(
                    (m) =>
                      `<option value="${UI.escape(m)}" ${state.paymentMode === m ? 'selected' : ''}>${UI.escape(
                        m
                      )}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="md:col-span-12 flex flex-wrap gap-2">
              <button type="button" id="d-apply" class="btn-primary">Apply filters</button>
              <button type="button" id="d-refresh" class="btn-secondary">Refresh</button>
            </div>
          </div>
        </div>
      </div>`;
  }

  function bodyShell() {
    return `
      <section class="dashboard-overview mb-4" aria-labelledby="dashboard-overview-title">
        <div class="dashboard-overview-heading">
          <div>
            <p class="dashboard-eyebrow">AT A GLANCE</p>
            <h2 id="dashboard-overview-title">Clinic performance</h2>
            <p class="dashboard-overview-note">Choose a metric to explore its supporting details.</p>
          </div>
        </div>
        <div id="dash-stats" class="dashboard-stats-grid grid gap-3 sm:grid-cols-2 lg:grid-cols-4"></div>
      </section>

      <div class="mb-4 card dashboard-panel dashboard-chart-panel">
        <div class="card-header">
          <div>
            <h2 class="card-title">Daily Graph</h2>
            <p class="dashboard-panel-note">Compare sales, collections, discounts, outstanding balances and expenses by day. Outstanding is the current open balance grouped by receipt date.</p>
          </div>
        </div>
        <div class="overflow-x-auto px-4 py-4"><div id="dash-chart" class="dashboard-chart-surface"></div></div>
      </div>

      <div class="mb-4 grid gap-4 xl:grid-cols-2">
        <div class="card dashboard-panel">
          <div class="card-header">
            <h2 class="card-title">Doctor-wise breakdown</h2>
            <span class="text-[11px] text-slate-400">Visit receipts &amp; revenue per doctor</span>
          </div>
          <div class="overflow-x-auto">
            <table class="table-base">
              <thead>
                <tr>
                  <th>Doctor</th>
                  <th class="text-center">Visits</th>
                  <th class="text-center">Receipts</th>
                  <th class="text-right">Revenue</th>
                  <th class="text-right">Outstanding</th>
                </tr>
              </thead>
              <tbody id="dash-doctors"></tbody>
            </table>
          </div>
        </div>

        <div class="card dashboard-panel">
          <div class="card-header">
            <h2 class="card-title">Mode of payment</h2>
            <span class="badge bg-slate-100 text-slate-600">Internal view only</span>
          </div>
          <div class="overflow-x-auto">
            <table class="table-base">
              <thead>
                <tr>
                  <th>Mode</th>
                  <th class="text-center">Receipts</th>
                  <th class="text-right">Amount</th>
                  <th class="text-right">Received</th>
                  <th class="text-right">After expenses</th>
                </tr>
              </thead>
              <tbody id="dash-modes"></tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="mb-4 card dashboard-panel">
        <div class="card-header">
          <h2 class="card-title">Diagnostics-wise breakdown</h2>
          <div id="dash-diagnostics-total" class="text-xs font-semibold text-slate-500"></div>
        </div>
        <div id="dash-diagnostics-cards" class="grid gap-3 px-4 py-4 sm:grid-cols-2 lg:grid-cols-4"></div>
        <div class="overflow-x-auto border-t border-slate-200">
          <table class="table-base">
            <thead>
              <tr>
                <th>Test group</th>
                <th class="text-center">Receipts</th>
                <th class="text-center">Tests billed</th>
                <th class="text-right">Revenue</th>
              </tr>
            </thead>
            <tbody id="dash-diagnostics"></tbody>
          </table>
        </div>
      </div>

      <div class="mb-4 grid gap-4 xl:grid-cols-2">
        <div class="card dashboard-panel">
          <div class="card-header">
            <h2 class="card-title">Revenue by charge category</h2>
            <span class="text-[11px] text-slate-400">Receipt counts are unique; one receipt can contain multiple charge lines.</span>
          </div>
          <div class="overflow-x-auto">
            <table class="table-base">
              <thead>
                <tr>
                  <th>Category</th>
                  <th class="text-center">Receipts</th>
                  <th class="text-center">Charge lines</th>
                  <th class="text-right">Amount</th>
                </tr>
              </thead>
              <tbody id="dash-categories"></tbody>
            </table>
          </div>
        </div>

        <div class="card dashboard-panel">
          <div class="card-header"><h2 class="card-title">Top charges billed</h2></div>
          <div class="overflow-x-auto">
            <table class="table-base">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Charge</th>
                  <th class="text-center">Lines</th>
                  <th class="text-right">Amount</th>
                </tr>
              </thead>
              <tbody id="dash-top"></tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="card dashboard-panel dashboard-closing-panel">
        <div class="card-header">
          <div>
            <h2 class="card-title">After-clinic closing</h2>
            <p class="mt-0.5 text-[11px] text-slate-500">
              End-of-day handover summary. The printed report includes the internal payment-mode
              split and the expense list.
            </p>
          </div>
          <div class="flex flex-wrap items-end gap-2">
            <div>
              <label class="field-label" for="c-date">Closing date</label>
              <input id="c-date" type="date" class="field" value="${UI.escape(state.closingDate)}" />
            </div>
            <button type="button" id="c-print" class="btn-primary">Print closing report</button>
            <button type="button" id="c-export-excel" class="btn-secondary">Download closing Excel</button>
          </div>
        </div>
        <div id="dash-closing" class="px-4 py-4"></div>
      </div>`;
  }

  /* ------------------------------ rendering ------------------------------ */

  function dashboardStatTone(key) {
    if (key === 'total-expenses' || key === 'outstanding' || key === 'discount') return 'attention';
    if (['received', 'cash-in-hand', 'card-received', 'online-received'].includes(key)) {
      return 'collection';
    }
    if (['booked', 'unbooked', 'post-op'].includes(key)) return 'activity';
    return 'revenue';
  }

  function statCard(key, label, value, hint, tone = '') {
    const toneClass =
      tone === 'good' ? 'text-emerald-700' : tone === 'bad' ? 'text-red-700' : 'text-slate-800';
    const statusAttr =
      tone === 'good' || tone === 'bad' ? `data-dashboard-status="${tone}"` : '';
    return `
      <button type="button" data-stat="${UI.escape(key)}"
        data-dashboard-tone="${dashboardStatTone(key)}" ${statusAttr}
        class="stat-card dashboard-kpi-card w-full cursor-pointer text-left transition hover:border-brand-400 hover:ring-2 hover:ring-brand-100">
        <p class="stat-label">${UI.escape(label)}</p>
        <p class="stat-value ${toneClass}">${value}</p>
        ${hint ? `<p class="stat-hint">${hint}</p>` : ''}
        <p class="dashboard-card-action">View details</p>
      </button>`;
  }

  function renderStats(data) {
    const container = root.querySelector('#dash-stats');
    const balances = data.paymentBalances;
    container.innerHTML = [
      statCard(
        'total-sales',
        'Total sales',
        UI.money(data.sales.total),
        `${data.sales.receipts} receipt(s) &middot; ${data.sales.patients} patient(s)`
      ),
      statCard('received', 'Received', UI.money(data.sales.paid), `${data.sales.receipts} receipt(s) in this period`),
      statCard(
        'discount',
        'Discounts given',
        UI.moneyOrNil(data.sales.discount),
        'Discounts on active receipts'
      ),
      statCard(
        'outstanding',
        'Outstanding balance',
        UI.moneyOrNil(data.sales.balance),
        'Unpaid amount on active receipts',
        data.sales.balance === 0 ? 'good' : 'bad'
      ),
      statCard('total-expenses', 'Total expenses', UI.money(data.expenses.total), `${data.expenses.count} entry(ies)`),
      statCard(
        'cash-in-hand',
        'Cash in hand',
        UI.money(balances.cash.balance),
        `Cash received ${UI.money(balances.cash.received)} less expenses ${UI.money(balances.cash.expenses)}`,
        balances.cash.balance >= 0 ? 'good' : 'bad'
      ),
      statCard('card-received', 'Card received', UI.money(balances.card.balance), 'Card collections; expenses are deducted from cash'),
      statCard('online-received', 'Online received', UI.money(balances.online.balance), 'Online collections'),
      statCard(
        'diagnostics-revenue',
        'Diagnostics revenue',
        UI.money(data.diagnostics.revenue),
        `${data.diagnostics.lines} test line(s)`
      ),
      statCard('charges-billed', 'Charges billed', UI.money(data.sales.subtotal), `${data.sales.lines} line(s)`),
      statCard(
        'average-receipt',
        'Average receipt',
        UI.money(data.sales.receipts ? data.sales.total / data.sales.receipts : 0),
        'Average value per receipt'
      ),
      statCard(
        'total-receipts',
        'Total receipts',
        data.sales.receipts,
        'Receipts issued in the selected period'
      ),
      statCard('booked', 'Booked appointments', data.attendance.booked, 'Receipts marked as booked'),
      statCard('unbooked', 'Unbooked / walk-ins', data.attendance.unbooked, 'Receipts marked as unbooked'),
      statCard('post-op', 'POST-OP follow-ups', data.attendance.postOp, 'Recorded separately · no charge'),
    ].join('');

    container.querySelectorAll('[data-stat]').forEach((card) => {
      card.addEventListener('click', () => openStatisticDetails(card.getAttribute('data-stat')));
    });
  }

  function renderChart(data) {
    const container = root.querySelector('#dash-chart');
    const metrics = [
      { key: 'total', label: 'Sales', style: 'dashboard-chart-bar-sales' },
      { key: 'paid', label: 'Received', style: 'dashboard-chart-bar-received' },
      { key: 'discount', label: 'Discount', style: 'dashboard-chart-bar-discount' },
      { key: 'outstanding', label: 'Outstanding', style: 'dashboard-chart-bar-outstanding' },
      { key: 'expenses', label: 'Expenses', style: 'dashboard-chart-bar-expenses' },
    ];
    if (!data.daily.length) {
      container.innerHTML = '<p class="py-8 text-center text-sm text-slate-500">No data in this range.</p>';
      return;
    }

    if (data.daily.length > 62) {
      // Too many bars to draw usefully - show the table instead.
      container.innerHTML = `
        <table class="table-base min-w-[900px]">
          <thead>
            <tr><th>Date</th><th class="text-right">Sales</th><th class="text-right">Received</th><th class="text-right">Discount</th><th class="text-right">Outstanding</th><th class="text-right">Expenses</th><th class="text-right">Net revenue</th></tr>
          </thead>
          <tbody>
            ${data.daily
              .slice()
              .reverse()
              .map(
                (d) => `<tr>
                  <td>${UI.date(d.date)}</td>
                  <td class="text-right tabular-nums">${UI.money(d.total)}</td>
                  <td class="text-right tabular-nums">${UI.money(d.paid)}</td>
                  <td class="text-right tabular-nums">${UI.moneyOrNil(d.discount)}</td>
                  <td class="text-right tabular-nums">${UI.moneyOrNil(d.outstanding)}</td>
                  <td class="text-right tabular-nums">${UI.money(d.expenses)}</td>
                  <td class="text-right tabular-nums font-semibold ${d.net >= 0 ? 'text-emerald-700' : 'text-red-700'}">${UI.money(d.net)}</td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>`;
      return;
    }

    const max = Math.max(
      ...data.daily.map((day) => Math.max(...metrics.map((metric) => Number(day[metric.key]) || 0), 1))
    );
    container.innerHTML = `
      <div class="dashboard-chart-plot flex min-h-[200px] items-end gap-2 overflow-x-auto pb-1">
        ${data.daily
          .map((d) => {
            const summary = metrics.map((metric) => `${metric.label}: ${UI.money(d[metric.key])}`);
            const bars = metrics
              .map((metric) => {
                const value = Number(d[metric.key]) || 0;
                const height = Math.max((value / max) * 150, value > 0 ? 3 : 0);
                return `<div class="dashboard-chart-bar ${metric.style}" style="height:${height}px" aria-hidden="true"></div>`;
              })
              .join('');
            return `
            <div class="dashboard-chart-day flex min-w-[72px] flex-1 flex-col items-center gap-1"
              title="${UI.date(d.date)} · ${summary.join(' · ')}">
              <div class="dashboard-chart-bars flex h-[152px] w-full items-end justify-center gap-1"
                role="img" aria-label="${UI.date(d.date)}: ${summary.join('; ')}">
                ${bars}
              </div>
              <span class="text-[10px] font-medium text-slate-500">${UI.date(d.date).slice(0, 5)}</span>
            </div>`;
          })
          .join('')}
      </div>
      <div class="mt-3 flex items-center gap-4 text-[11px] text-slate-500">
        ${metrics
          .map(
            (metric) =>
              `<span class="flex items-center gap-1"><span class="dashboard-chart-legend-dot ${metric.style}"></span>${metric.label}</span>`
          )
          .join('')}
      </div>`;
  }

  function renderDoctors(data) {
    const body = root.querySelector('#dash-doctors');
    if (!data.byDoctor.length) {
      body.innerHTML = UI.emptyRow(5, 'No receipts in this range.');
      return;
    }
    body.innerHTML = data.byDoctor
      .map(
        (d) => {
          const rowAttrs = d.doctorId
            ? `data-doctor-visits-row="${d.doctorId}" class="cursor-pointer transition-colors hover:bg-brand-50"`
            : '';
          const doctorName = d.doctorId
            ? `<button type="button" data-doctor-visits="${d.doctorId}"
                class="inline-flex max-w-full items-start justify-start whitespace-normal text-left font-medium text-brand-700 hover:underline">${UI.escape(
                  d.doctorName
                )}</button>`
            : `<span class="font-medium text-slate-800">${UI.escape(d.doctorName)}</span>`;
          return `
        <tr ${rowAttrs}>
          <td>${doctorName}</td>
          <td class="text-center tabular-nums">${d.visits}</td>
          <td class="text-center tabular-nums">${d.receipts}</td>
          <td class="text-right font-bold tabular-nums">${UI.money(d.total)}</td>
          <td class="text-right tabular-nums ${d.balance === 0 ? 'text-emerald-700' : 'text-red-700'}">${UI.moneyOrNil(
          d.balance
        )}</td>
        </tr>`;
        }
      )
      .join('');
    body.querySelectorAll('[data-doctor-visits]').forEach((button) => {
      button.addEventListener('click', () =>
        openStatisticDetails(
          'doctor-visits',
          data,
          data.range.from,
          data.range.to,
          button.getAttribute('data-doctor-visits')
        )
      );
    });
    body.querySelectorAll('[data-doctor-visits-row]').forEach((row) => {
      row.addEventListener('click', (event) => {
        if (event.target.closest('button')) return;
        openStatisticDetails(
          'doctor-visits',
          data,
          data.range.from,
          data.range.to,
          row.getAttribute('data-doctor-visits-row')
        );
      });
    });
  }

  function renderModes(data) {
    const body = root.querySelector('#dash-modes');
    if (!data.byPaymentMode.length) {
      body.innerHTML = UI.emptyRow(5, 'No receipts in this range.');
      return;
    }
    body.innerHTML = data.byPaymentMode
      .map(
        (m) => `
        <tr>
          <td>${UI.paymentBadge(m.mode)}</td>
          <td class="text-center tabular-nums">${m.receipts}</td>
          <td class="text-right font-bold tabular-nums">${UI.money(m.total)}</td>
          <td class="text-right tabular-nums">${UI.money(m.paid)}</td>
          <td class="text-right font-semibold tabular-nums">${UI.money(
            m.mode === 'Cash'
              ? data.paymentBalances.cash.balance
              : m.mode === 'Card'
                ? data.paymentBalances.card.balance
                : data.paymentBalances.online.balance
          )}</td>
        </tr>`
      )
      .join('');
  }

  function renderDiagnostics(data) {
    const cards = root.querySelector('#dash-diagnostics-cards');
    const body = root.querySelector('#dash-diagnostics');
    const totalEl = root.querySelector('#dash-diagnostics-total');

    totalEl.textContent = `${data.diagnostics.lines} test(s) &middot; ${UI.money(
      data.diagnostics.revenue
    )}`;

    if (!data.diagnostics.groups.length) {
      cards.innerHTML = `<p class="col-span-full py-4 text-center text-sm text-slate-500">No diagnostic tests billed in this range.</p>`;
      body.innerHTML = UI.emptyRow(4, 'No diagnostic tests in this range.');
      return;
    }

    const groups = data.diagnostics.groups.slice();
    const ordered = [
      ...KEY_DIAGS.map((k) => groups.find((g) => g.group === k)).filter(Boolean),
      ...groups.filter((g) => !KEY_DIAGS.includes(g.group)),
    ];

    cards.innerHTML = ordered
      .map(
        (g) => `
        <button type="button" data-diagnostic-group="${UI.escape(g.group)}"
          data-dashboard-tone="revenue"
          class="stat-card dashboard-kpi-card dashboard-diagnostic-card w-full cursor-pointer text-left transition hover:border-brand-400 hover:ring-2 hover:ring-brand-100">
          <p class="stat-label">${UI.escape(g.group)}</p>
          <p class="stat-value">${UI.money(g.amount)}</p>
          <p class="stat-hint">${g.lines} test(s) on ${g.receipts} receipt(s)</p>
          <p class="dashboard-card-action">View details</p>
        </button>`
      )
      .join('');

    body.innerHTML = ordered
      .map(
        (g) => `
        <tr data-diagnostic-group-row="${UI.escape(g.group)}"
          class="cursor-pointer transition-colors hover:bg-brand-50">
          <td>
            <button type="button" data-diagnostic-group="${UI.escape(g.group)}"
              class="font-medium text-brand-700 hover:underline">${UI.escape(g.group)}</button>
          </td>
          <td class="text-center tabular-nums">${g.receipts}</td>
          <td class="text-center tabular-nums">${g.lines}</td>
          <td class="text-right font-bold tabular-nums">${UI.money(g.amount)}</td>
        </tr>`
      )
      .join('');
    root.querySelectorAll('[data-diagnostic-group]').forEach((item) => {
      item.addEventListener('click', () =>
        openStatisticDetails(
          'diagnostic-group',
          data,
          data.range.from,
          data.range.to,
          item.getAttribute('data-diagnostic-group')
        )
      );
    });
    body.querySelectorAll('[data-diagnostic-group-row]').forEach((row) => {
      row.addEventListener('click', (event) => {
        if (event.target.closest('button')) return;
        openStatisticDetails(
          'diagnostic-group',
          data,
          data.range.from,
          data.range.to,
          row.getAttribute('data-diagnostic-group-row')
        );
      });
    });
  }

  function renderCategories(data) {
    const body = root.querySelector('#dash-categories');
    if (!data.byCategory.length) {
      body.innerHTML = UI.emptyRow(4, 'Nothing billed in this range.');
      return;
    }
    body.innerHTML = data.byCategory
      .map(
        (c) => `
        <tr data-charge-category-row="${UI.escape(c.category)}"
          class="cursor-pointer transition-colors hover:bg-brand-50">
          <td>
            <button type="button" data-charge-category="${UI.escape(c.category)}"
              class="font-medium text-brand-700 hover:underline">${UI.escape(c.category)}</button>
          </td>
          <td class="text-center tabular-nums">${c.receipts}</td>
          <td class="text-center tabular-nums">${c.lines}</td>
          <td class="text-right font-bold tabular-nums">${UI.money(c.amount)}</td>
        </tr>`
      )
      .join('');
    body.querySelectorAll('[data-charge-category]').forEach((item) => {
      item.addEventListener('click', () =>
        openStatisticDetails(
          'charge-category',
          data,
          data.range.from,
          data.range.to,
          item.getAttribute('data-charge-category')
        )
      );
    });
    body.querySelectorAll('[data-charge-category-row]').forEach((row) => {
      row.addEventListener('click', (event) => {
        if (event.target.closest('button')) return;
        openStatisticDetails(
          'charge-category',
          data,
          data.range.from,
          data.range.to,
          row.getAttribute('data-charge-category-row')
        );
      });
    });
  }

  function renderTop(data) {
    const body = root.querySelector('#dash-top');
    if (!data.topServices.length) {
      body.innerHTML = UI.emptyRow(4, 'Nothing billed in this range.');
      return;
    }
    body.innerHTML = data.topServices
      .map(
        (s) => `
        <tr data-top-charge-description="${UI.escape(s.description)}"
          data-top-charge-row-category="${UI.escape(s.category || 'Uncategorised')}"
          class="cursor-pointer transition-colors hover:bg-brand-50">
          <td>
            <span class="text-xs text-slate-600">${UI.escape(s.category || 'Uncategorised')}</span>
          </td>
          <td>
            <button type="button" data-charge-description="${UI.escape(s.description)}"
              data-top-charge-category="${UI.escape(s.category || 'Uncategorised')}"
              class="text-left text-xs text-brand-700 hover:underline">${UI.escape(s.description)}</button>
          </td>
          <td class="text-center tabular-nums">${s.lines}</td>
          <td class="text-right font-bold tabular-nums">${UI.money(s.amount)}</td>
        </tr>`
      )
      .join('');
    body.querySelectorAll('[data-charge-description]').forEach((item) => {
      item.addEventListener('click', () =>
        openStatisticDetails(
          'top-charge',
          data,
          data.range.from,
          data.range.to,
          {
            description: item.getAttribute('data-charge-description'),
            category: item.getAttribute('data-top-charge-category'),
          }
        )
      );
    });
    body.querySelectorAll('[data-top-charge-description]').forEach((row) => {
      row.addEventListener('click', (event) => {
        if (event.target.closest('button')) return;
        openStatisticDetails(
          'top-charge',
          data,
          data.range.from,
          data.range.to,
          {
            description: row.getAttribute('data-top-charge-description'),
            category: row.getAttribute('data-top-charge-row-category'),
          }
        );
      });
    });
  }

  function renderClosing(data) {
    state.closingData = data;
    const container = root.querySelector('#dash-closing');
    const isSingleDay = data && data.range.isSingleDay;

    container.innerHTML = `
      <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <button type="button" data-stat="total-sales" class="stat-card w-full cursor-pointer text-left">
          <p class="stat-label">Total sales</p>
          <p class="stat-value">${UI.money(data.sales.total)}</p>
          <p class="stat-hint">${data.sales.receipts} receipt(s)</p>
        </button>
        <button type="button" data-stat="total-expenses" class="stat-card w-full cursor-pointer text-left">
          <p class="stat-label">Total expenses</p>
          <p class="stat-value text-amber-700">${UI.money(data.expenses.total)}</p>
          <p class="stat-hint">${data.expenses.count} entry(ies)</p>
        </button>
        <button type="button" data-stat="cash-in-hand" class="stat-card w-full cursor-pointer text-left">
          <p class="stat-label">Cash in hand</p>
          <p class="stat-value ${data.paymentBalances.cash.balance >= 0 ? 'text-emerald-700' : 'text-red-700'}">${UI.money(
      data.paymentBalances.cash.balance
    )}</p>
          <p class="stat-hint">Cash received less expenses</p>
        </button>
        <button type="button" data-stat="outstanding" class="stat-card w-full cursor-pointer text-left">
          <p class="stat-label">Outstanding</p>
          <p class="stat-value ${data.sales.balance === 0 ? 'text-emerald-700' : 'text-red-700'}">${UI.moneyOrNil(
      data.sales.balance
    )}</p>
          <p class="stat-hint">To be collected</p>
        </button>
      </div>
      <div class="mt-3 grid gap-3 sm:grid-cols-3">
        <button type="button" data-stat="booked" class="stat-card w-full cursor-pointer text-left">
          <p class="stat-label">Booked appointments</p>
          <p class="stat-value">${data.attendance.booked}</p>
        </button>
        <button type="button" data-stat="unbooked" class="stat-card w-full cursor-pointer text-left">
          <p class="stat-label">Unbooked / walk-ins</p>
          <p class="stat-value">${data.attendance.unbooked}</p>
        </button>
        <button type="button" data-stat="post-op" class="stat-card w-full cursor-pointer text-left">
          <p class="stat-label">POST-OP follow-ups</p>
          <p class="stat-value">${data.attendance.postOp}</p>
          <p class="stat-hint">No-charge visits</p>
        </button>
      </div>

      <div class="mt-4 grid gap-4 lg:grid-cols-2">
        <div>
          <h3 class="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">
            Payment mode split <span class="font-normal normal-case text-slate-400">(internal)</span>
          </h3>
          <div class="overflow-hidden rounded-md border border-slate-200">
            <table class="table-base">
              <tbody>
                ${
                  data.byPaymentMode.length
                    ? data.byPaymentMode
                        .map(
                          (m) => `<tr>
                      <td>${UI.paymentBadge(m.mode)}</td>
                      <td class="text-center tabular-nums text-xs">${m.receipts}</td>
                      <td class="text-right font-bold tabular-nums">${UI.money(m.total)}</td>
                      <td class="text-right tabular-nums">${UI.money(m.paid)}</td>
                      <td class="text-right font-semibold tabular-nums">${UI.money(
                        m.mode === 'Cash'
                          ? data.paymentBalances.cash.balance
                          : m.mode === 'Card'
                            ? data.paymentBalances.card.balance
                            : data.paymentBalances.online.balance
                      )}</td>
                    </tr>`
                        )
                        .join('')
                    : UI.emptyRow(5, 'No receipts.')
                }
              </tbody>
            </table>
          </div>
        </div>

        <div>
          <h3 class="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Expense breakdown</h3>
          <div class="overflow-hidden rounded-md border border-slate-200">
            <table class="table-base">
              <tbody>
                ${
                  data.expenses.byCategory.length
                    ? data.expenses.byCategory
                        .map(
                          (c) => `<tr>
                      <td>${UI.escape(c.category)}</td>
                      <td class="text-center tabular-nums text-xs">${c.count}</td>
                      <td class="text-right font-bold tabular-nums">${UI.money(c.amount)}</td>
                    </tr>`
                        )
                        .join('')
                    : UI.emptyRow(3, 'No expenses recorded.')
                }
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <p class="mt-3 text-[11px] text-slate-500">
        ${
          isSingleDay
            ? `This is a single-day closing for ${UI.dateLong(data.range.from)}.`
            : `The closing report prints the "To" date (${UI.dateLong(state.closingDate)}) as the day being closed.`
        }
      </p>`;

    container.querySelectorAll('[data-stat]').forEach((card) => {
      card.addEventListener('click', () =>
        openStatisticDetails(card.getAttribute('data-stat'), data, data.range.from, data.range.to)
      );
    });
  }

  function renderAll(data) {
    state.data = data;
    root.querySelector('#dash-range').textContent = rangeLabel();
    renderStats(data);
    renderChart(data);
    renderDoctors(data);
    renderModes(data);
    renderDiagnostics(data);
    renderCategories(data);
    renderTop(data);
  }

  function detailsFor(key, data, filterValue = '') {
    const columns = [];
    let rows = [];
    let title = 'Dashboard details';
    let note = '';

    if (key === 'total-sales') {
      title = 'Sales by patient receipt';
      columns.push('Patient', 'MR No.', 'S.No.', 'Date', 'Time', 'Doctor', 'Payment mode', 'Total', 'Paid', 'Balance');
      note = 'Loading patient receipt details...';
    } else if (key === 'total-receipts') {
      title = 'Receipts issued in the selected period';
      columns.push('Patient', 'MR No.', 'S.No.', 'Date', 'Time', 'Doctor', 'Payment mode', 'Total', 'Paid', 'Balance');
      note = 'Loading receipts issued during this period...';
    } else if (key === 'received') {
      title = 'Collections by payment mode';
      columns.push('Payment mode', 'Receipts', 'Received');
      rows = data.byPaymentMode.map((m) => [m.mode, m.receipts, UI.money(m.paid)]);
    } else if (key === 'outstanding') {
      title = 'Outstanding patient receipts';
      columns.push('Patient', 'MR No.', 'S.No.', 'Date', 'Time', 'Doctor', 'Payment mode', 'Receipt total', 'Collected', 'Outstanding');
      note = 'Loading receipts with an unpaid balance...';
    } else if (key === 'discount') {
      title = 'Discount entries by receipt';
      columns.push('Patient', 'MR No.', 'S.No.', 'Date', 'Time', 'Doctor', 'Payment mode', 'Charges before discount', 'Discount', 'Receipt total', 'Collected', 'Outstanding');
      note = 'Loading receipts with a discount...';
    } else if (key === 'total-expenses') {
      title = 'Expenses by category';
      columns.push('Category', 'Entries', 'Amount');
      rows = data.expenses.byCategory.map((c) => [c.category, c.count, UI.money(c.amount)]);
    } else if (key === 'cash-in-hand') {
      title = 'Cash-paying patients and receipts';
      columns.push('Patient', 'MR No.', 'S.No.', 'Date', 'Time', 'Doctor', 'Payment mode', 'Receipt total', 'Cash paid', 'Balance');
      note = `Cash received ${UI.money(data.paymentBalances.cash.received)} less expenses ${UI.money(
        data.paymentBalances.cash.expenses
      )} = ${UI.money(data.paymentBalances.cash.balance)} cash in hand.`;
    } else if (key === 'card-received' || key === 'online-received') {
      const mode = key === 'card-received' ? 'Card' : 'Online';
      title = `${mode} collections by patient`;
      columns.push('Patient', 'MR No.', 'S.No.', 'Date', 'Time', 'Doctor', 'Payment mode', 'Receipt total', 'Received', 'Balance');
      note = 'Loading patient receipt details...';
    } else if (key === 'doctor-visits') {
      const doctor = data.byDoctor.find((entry) => String(entry.doctorId) === String(filterValue));
      title = `${doctor ? doctor.doctorName : 'Doctor'} visit details`;
      columns.push(
        'Patient',
        'MR No.',
        'S.No.',
        'Date',
        'Time',
        'Doctor',
        'POST-OP',
        'Appointment',
        'Payment mode',
        'Receipt total',
        'Paid',
        'Balance'
      );
      note = 'Loading visit receipt details...';
    } else if (key === 'diagnostic-group' || key === 'charge-category' || key === 'top-charge') {
      const label =
        key === 'top-charge' && filterValue && typeof filterValue === 'object'
          ? `${filterValue.description} (${filterValue.category})`
          : filterValue;
      title = `${label} patient details`;
      columns.push('Patient', 'MR No.', 'S.No.', 'Date', 'Time', 'Doctor', 'Payment mode', 'Receipt total', 'Paid', 'Balance');
      note = 'Loading matching patient receipts...';
    } else if (key === 'diagnostics-revenue') {
      title = 'Diagnostics breakdown';
      columns.push('Test group', 'Receipts', 'Tests billed', 'Revenue');
      rows = data.diagnostics.groups.map((g) => [g.group, g.receipts, g.lines, UI.money(g.amount)]);
    } else if (key === 'charges-billed') {
      title = 'Charges by category';
      columns.push('Category', 'Receipts', 'Charge lines', 'Amount');
      rows = data.byCategory.map((c) => [c.category, c.receipts, c.lines, UI.money(c.amount)]);
    } else if (key === 'average-receipt') {
      title = 'Average receipt calculation';
      columns.push('Receipts', 'Total sales', 'Average');
      rows = [[data.sales.receipts, UI.money(data.sales.total), UI.money(
        data.sales.receipts ? data.sales.total / data.sales.receipts : 0
      )]];
    } else {
      title = key === 'post-op' ? 'POST-OP follow-ups' : key === 'unbooked' ? 'Unbooked / walk-in visits' : 'Booked appointments';
      columns.push('S.No.', 'Date', 'Time', 'Patient', 'MR No.', 'Doctor', 'Total');
      note = 'Loading receipt details...';
    }

    return { key, title, columns, rows, note, receiptIds: null };
  }

  function receiptDetailRows(rows, includePaymentMode = false) {
    return rows.map((r) => {
      const details = [
        patientNameWithStatus(r),
        r.mrNo,
        r.sno,
        UI.dateLong(r.date),
        r.createdAt ? String(r.createdAt).slice(11, 16) : '',
        r.doctorName || '-',
        UI.money(r.total),
        UI.money(r.paid),
        UI.moneyOrNil(r.balance),
      ];
      if (includePaymentMode) details.splice(6, 0, r.paymentMode || '-');
      return details;
    });
  }

  function discountDetailRows(rows) {
    return rows.map((r) => [
      patientNameWithStatus(r),
      r.mrNo,
      r.sno,
      UI.dateLong(r.date),
      r.createdAt ? String(r.createdAt).slice(11, 16) : '',
      r.doctorName || '-',
      r.paymentMode || '-',
      UI.money(r.subtotal),
      UI.money(r.discount),
      UI.money(r.total),
      UI.money(r.paid),
      UI.moneyOrNil(r.balance),
    ]);
  }

  function attendanceDetailRows(rows) {
    return rows.map((r) => [
      r.sno,
      UI.dateLong(r.date),
      r.createdAt ? String(r.createdAt).slice(11, 16) : '',
      patientNameWithStatus(r),
      r.mrNo,
      r.doctorName || '-',
      UI.money(r.total),
    ]);
  }

  function doctorVisitDetailRows(rows) {
    return rows.map((r) => [
      patientNameWithStatus(r),
      r.mrNo,
      r.sno,
      UI.dateLong(r.date),
      r.createdAt ? String(r.createdAt).slice(11, 16) : '',
      r.doctorName || '-',
      r.postOp ? 'Yes' : 'No',
      r.appointmentStatus === 'unbooked' ? 'Unbooked' : 'Booked',
      r.paymentMode || '-',
      UI.money(r.total),
      UI.money(r.paid),
      UI.moneyOrNil(r.balance),
    ]);
  }

  function patientNameWithStatus(receipt) {
    const statuses = [];
    if (receipt.appointmentStatus === 'unbooked') statuses.push('UNBOOKED');
    if (receipt.postOp) statuses.push('POST-OP');
    return statuses.length ? `${receipt.patientName} (${statuses.join(', ')})` : receipt.patientName;
  }

  function detailsTableHtml(details) {
    const table = `
      <table class="table-base min-w-full">
        <thead><tr>${details.columns.map((c) => `<th>${UI.escape(c)}</th>`).join('')}</tr></thead>
        <tbody>${
          details.rows.length
            ? details.rows
                .map((row, index) => {
                  const receiptId = details.receiptIds && Number(details.receiptIds[index]);
                  const rowProps = receiptId
                    ? ` data-receipt-row="${receiptId}" class="cursor-pointer hover:bg-brand-50"`
                    : '';
                  const snoColumn =
                    details.key === 'booked' || details.key === 'unbooked' || details.key === 'post-op'
                      ? 0
                      : 2;
                  const cells = row.map((value, column) => {
                    if (receiptId && column === snoColumn) {
                      return `<td><button type="button" data-receipt-id="${receiptId}"
                        aria-label="Preview receipt ${UI.escape(value)}"
                        class="font-semibold text-brand-700 hover:underline">${UI.escape(value)}</button></td>`;
                    }
                    return `<td>${UI.escape(value)}</td>`;
                  });
                  return `<tr${rowProps}>${cells.join('')}</tr>`;
                })
                .join('')
            : `<tr><td colspan="${details.columns.length}" class="py-6 text-center text-sm text-slate-500">No detail records for this period.</td></tr>`
        }</tbody>
      </table>
      ${
        details.pages > 1
          ? `<div class="flex items-center justify-between border-t border-slate-200 px-3 py-2 text-xs">
               <button type="button" data-detail-page="${details.page - 1}" class="btn-secondary px-2 py-1" ${details.page <= 1 ? 'disabled' : ''}>Previous</button>
               <span>Page ${details.page} of ${details.pages} · ${details.total} receipts</span>
               <button type="button" data-detail-page="${details.page + 1}" class="btn-secondary px-2 py-1" ${details.page >= details.pages ? 'disabled' : ''}>Next</button>
             </div>`
          : ''
      }`;
    return table;
  }

  function bindDetailPagination(api, details) {
    api.$$('[data-detail-page]').forEach((button) => {
      button.addEventListener('click', async () => {
        const nextPage = Number(button.getAttribute('data-detail-page'));
        if (!nextPage || nextPage === details.page || nextPage < 1 || nextPage > details.pages) return;
        button.disabled = true;
        try {
          const result = await Api.receipts.list({ ...details.receiptFilters, page: nextPage });
          details.page = result.meta.page;
          details.pages = result.meta.pages;
          details.total = result.meta.total;
          details.receiptIds = result.rows.map((row) => row.id);
          details.rows =
            details.key === 'doctor-visits'
              ? doctorVisitDetailRows(result.rows)
              : details.key === 'discount'
                ? discountDetailRows(result.rows)
              : details.key === 'booked' || details.key === 'unbooked' || details.key === 'post-op'
                ? attendanceDetailRows(result.rows)
                : receiptDetailRows(result.rows, details.includePaymentMode);
          api.$('[data-detail-note]').textContent = details.note;
          api.$('[data-detail-table]').innerHTML = detailsTableHtml(details);
          bindDetailReceiptPreviews(api);
          bindDetailPagination(api, details);
        } catch (err) {
          UI.toast(`Could not load receipt details: ${err.message}`, 'error', 8000);
          button.disabled = false;
        }
      });
    });
  }

  function bindDetailReceiptPreviews(api) {
    api.$$('[data-receipt-id]').forEach((row) => {
      const openPreview = () => App.previewReceipt(Number(row.getAttribute('data-receipt-id')));
      row.addEventListener('click', openPreview);
    });
    api.$$('[data-receipt-row]').forEach((row) => {
      row.addEventListener('click', (event) => {
        if (event.target.closest('[data-receipt-id]')) return;
        App.previewReceipt(Number(row.getAttribute('data-receipt-row')));
      });
    });
  }

  async function openStatisticDetails(
    key,
    sourceData = state.data,
    from = state.from,
    to = state.to,
    filterValue = ''
  ) {
    if (!sourceData) return;
    const details = detailsFor(key, sourceData, filterValue);
    try {
      if (
        key === 'total-sales' ||
        key === 'total-receipts' ||
        key === 'booked' ||
        key === 'unbooked' ||
        key === 'post-op' ||
        key === 'outstanding' ||
        key === 'discount' ||
        key === 'cash-in-hand' ||
        key === 'card-received' ||
        key === 'online-received' ||
        key === 'doctor-visits' ||
        key === 'diagnostic-group' ||
        key === 'charge-category' ||
        key === 'top-charge'
      ) {
        const filters = {
          from,
          to,
          doctorId:
            key === 'doctor-visits'
              ? filterValue
              : sourceData.filters
                ? sourceData.filters.doctorId
                : state.doctorId,
          pageSize: 100,
          page: 1,
        };
        if (key !== 'doctor-visits' && sourceData.filters && sourceData.filters.paymentMode) {
          filters.paymentMode = sourceData.filters.paymentMode;
        }
        if (key === 'post-op') filters.postOp = 'true';
        else if (key === 'outstanding') filters.outstandingOnly = 'true';
        else if (key === 'discount') filters.discountOnly = 'true';
        else if (key === 'cash-in-hand') filters.paymentMode = 'Cash';
        else if (key === 'card-received') filters.paymentMode = 'Card';
        else if (key === 'online-received') filters.paymentMode = 'Online';
        else if (key === 'booked' || key === 'unbooked') filters.appointmentStatus = key;
        else if (key === 'doctor-visits') filters.visitOnly = 'true';
        else if (key === 'diagnostic-group') filters.diagnosticGroup = filterValue;
        else if (key === 'charge-category') filters.chargeCategory = filterValue;
        else if (key === 'top-charge') {
          filters.chargeDescription =
            filterValue && typeof filterValue === 'object' ? filterValue.description : filterValue;
          if (filterValue && typeof filterValue === 'object') {
            filters.chargeCategory = filterValue.category;
          }
        }
        const result = await Api.receipts.list(filters);
        details.receiptFilters = filters;
        details.page = result.meta.page;
        details.pages = result.meta.pages;
        details.total = result.meta.total;
        details.receiptIds = result.rows.map((row) => row.id);
        details.includePaymentMode =
          key === 'total-sales' ||
          key === 'total-receipts' ||
          key === 'outstanding' ||
          key === 'discount' ||
          key === 'cash-in-hand' ||
          key === 'card-received' ||
          key === 'online-received' ||
          key === 'diagnostic-group' ||
          key === 'charge-category' ||
          key === 'top-charge';
        details.rows =
          key === 'doctor-visits'
            ? doctorVisitDetailRows(result.rows)
            : key === 'discount'
              ? discountDetailRows(result.rows)
              : key === 'cash-in-hand' || details.includePaymentMode
                ? receiptDetailRows(result.rows, details.includePaymentMode)
                : attendanceDetailRows(result.rows);
        if (key === 'total-sales') {
          details.note = `${result.meta.total} receipt(s) from ${sourceData.sales.patients} patient(s) · Total sales ${UI.money(
            sourceData.sales.total
          )}.`;
        } else if (key === 'total-receipts') {
          details.note = `${result.meta.total} receipt(s) issued in the selected period.`;
        } else if (key === 'outstanding') {
          details.note = `${result.meta.total} outstanding receipt(s) · Balance to collect ${UI.money(
            result.meta.totals.balance
          )}.`;
        } else if (key === 'discount') {
          details.note = `${result.meta.total} discounted receipt(s) · Total discounts ${UI.moneyOrNil(
            result.meta.totals.discount
          )}.`;
        } else if (key === 'cash-in-hand') {
          details.note = `${result.meta.total} cash-paying receipt(s) · ${UI.money(
            sourceData.paymentBalances.cash.received
          )} collected - ${UI.money(sourceData.paymentBalances.cash.expenses)} expenses = ${UI.money(
            sourceData.paymentBalances.cash.balance
          )} cash in hand.`;
        } else if (key === 'card-received' || key === 'online-received') {
          details.note = `${result.meta.total} receipt(s) · Amount received ${UI.money(
            result.meta.totals.paid
          )}.`;
        } else if (key === 'doctor-visits') {
          details.note = `${result.meta.total} visit receipt(s) · Billed ${UI.money(
            result.meta.totals.amount
          )} · Paid ${UI.money(result.meta.totals.paid)}.`;
        } else if (key === 'diagnostic-group' || key === 'charge-category' || key === 'top-charge') {
          details.note = `${result.meta.total} matching receipt(s) · Billed ${UI.money(
            result.meta.totals.amount
          )} · Paid ${UI.money(result.meta.totals.paid)}.`;
        } else {
          details.note = `${result.meta.total} matching receipt(s).`;
        }
      } else if (key === 'total-expenses') {
        const result = await Api.expenses.list({ from, to });
        details.columns = ['Date', 'Category', 'Description', 'Amount'];
        details.rows = result.rows.map((r) => [
          UI.dateLong(r.date),
          r.category,
          r.description || '-',
          UI.money(r.amount),
        ]);
        if (result.meta.count > result.rows.length) {
          details.note = `Showing ${result.rows.length} of ${result.meta.count} matching expense(s).`;
        }
      }

      const modal = UI.openModal({
        title: details.title,
        subtitle: `${UI.dateLong(from)}${from === to ? '' : ` - ${UI.dateLong(to)}`}`,
        size: 'lg',
        bodyHtml: `
          ${details.note ? `<p data-detail-note class="mb-3 text-xs text-slate-500">${UI.escape(details.note)}</p>` : ''}
          ${details.receiptIds !== null ? '<p class="mb-2 text-xs text-slate-500">Select a receipt row to open its preview.</p>' : ''}
          <div class="overflow-x-auto rounded-md border border-slate-200" data-detail-table>
            ${detailsTableHtml(details)}
          </div>
          <p class="mt-3 text-xs text-slate-500">Choose Print / Save PDF, then select &ldquo;Save as PDF&rdquo; in the browser print dialog.</p>`,
        footerHtml: `
          <button type="button" data-pdf class="btn-secondary">PDF preview</button>
          <button type="button" data-print class="btn-secondary">Print / Save PDF</button>
          <button type="button" data-close class="btn-primary">Close</button>`,
        onMount(api) {
          api.$('[data-close]').addEventListener('click', api.close);
          bindDetailReceiptPreviews(api);
          api.$('[data-print]').addEventListener('click', () =>
            printStatisticDetails(details, from, to, true)
          );
          api.$('[data-pdf]').addEventListener('click', () =>
            printStatisticDetails(details, from, to, false)
          );
          bindDetailPagination(api, details);
        },
      });
      void modal;
    } catch (err) {
      UI.toast(`Could not load dashboard details: ${err.message}`, 'error', 8000);
    }
  }

  function printStatisticDetails(details, from, to, autoPrint) {
    const printWindow = window.open('', '_blank', 'width=1000,height=800');
    if (!printWindow) {
      UI.toast('The print window was blocked. Please allow pop-ups for this site.', 'warning', 8000);
      return;
    }
    const clinic = (App.state.meta && App.state.meta.clinic) || {};
    const now = new Date();
    const printedAt = `${UI.dateLong(UI.todayIso(now))} at ${String(now.getHours()).padStart(2, '0')}:${String(
      now.getMinutes()
    ).padStart(2, '0')}`;
    const period = from === to
      ? UI.dateLong(from)
      : `${UI.dateLong(from)} - ${UI.dateLong(to)}`;
    const meta = [
      details.note,
      details.pages > 1 ? `Page ${details.page} of ${details.pages} · ${details.total} records` : '',
      `prepared ${printedAt}`,
    ]
      .filter(Boolean)
      .map(UI.escape)
      .join(' · ');
    const numericColumn = (column) =>
      /(amount|total|paid|balance|received|revenue|average|sales|outstanding|expenses|billed|collections|cash|entries|receipts|visits|tests|lines)/i.test(
        column
      );
    const table = `
      <table class="data register">
        <thead><tr>${details.columns
          .map((column) => `<th${numericColumn(column) ? ' class="num"' : ''}>${UI.escape(column)}</th>`)
          .join('')}</tr></thead>
        <tbody>${
          details.rows.length
            ? details.rows
                .map(
                  (row) =>
                    `<tr>${row
                      .map(
                        (value, index) =>
                          `<td${numericColumn(details.columns[index]) ? ' class="num"' : ''}>${UI.escape(value)}</td>`
                      )
                      .join('')}</tr>`
                )
                .join('')
            : `<tr><td colspan="${details.columns.length}" class="empty">No detail records for this period.</td></tr>`
        }</tbody>
      </table>`;
    printWindow.document.open();
    printWindow.document.write(`<!doctype html>
      <html lang="en"><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>${UI.escape(details.title)} - ${UI.escape(clinic.name || 'Retina & Eyecare Centre')}</title>
        <base href="${UI.escape(window.location.origin)}/">
        <link rel="stylesheet" href="/css/print-report.css">
        <style id="page-style">@page { size: A4 landscape; margin: 8mm; }</style>
      </head>
      <body class="landscape">
        <div class="toolbar">
          <span class="title">${UI.escape(details.title)}</span>
          <span class="spacer"></span>
          <span class="hint">Choose "Save as PDF" in the print dialog to export a PDF.</span>
          <button type="button" class="primary" onclick="window.print()">Print / Save as PDF</button>
          <button type="button" onclick="window.close()">Close</button>
        </div>
        <main class="sheet">
          <header class="letterhead">
            <div class="brand">
              <img src="/assets/logo.png" alt="">
              <div><h1>${UI.escape(clinic.name || 'RETINA & EYECARE CENTRE')}</h1>
                <p class="sub">Eye &amp; Retina Specialists</p></div>
            </div>
            <div class="doctor">
              <div class="name">${UI.escape(clinic.doctorName || '')}</div>
              <div class="quals">${UI.escape(clinic.doctorQualifications || '')}</div>
              <div class="role">${UI.escape(clinic.doctorTitle || '')}</div>
              <div class="tags">${UI.escape(clinic.doctorTags || '')}</div>
            </div>
          </header>
          <div class="rule"></div>
          <div class="title-wrap">
            <h2>${UI.escape(details.title)}</h2>
            <div class="when">${UI.escape(period)}</div>
            <div class="meta">${meta}</div>
          </div>
          ${table}
          <footer class="address-bar">
            <strong>${UI.escape(clinic.address || '')}</strong><br>
            ${UI.escape(clinic.phone || '')} &nbsp;|&nbsp; ${UI.escape(clinic.email || '')}
            &nbsp;|&nbsp; ${UI.escape(clinic.website || '')}
          </footer>
        </main>
        ${autoPrint ? '<script>window.addEventListener("load", function () { window.print(); });</script>' : ''}
      </body></html>`);
    printWindow.document.close();
  }

  /* --------------------------------- load -------------------------------- */

  async function load() {
    const stats = root.querySelector('#dash-stats');
    stats.innerHTML = Array.from({ length: 10 })
      .map(() => '<div class="stat-card"><div class="h-14 animate-pulse rounded bg-slate-200"></div></div>')
      .join('');

    const main = root.querySelector('#d-from');
    if (main) {
      state.from = main.value || state.from;
      state.to = root.querySelector('#d-to').value || state.to;
      state.doctorId = root.querySelector('#d-doctor').value;
      state.paymentMode = root.querySelector('#d-mode').value;
    }

    if (state.from && state.to && state.to < state.from) {
      stats.innerHTML = `<div class="card col-span-full p-4 text-sm font-medium text-red-700">The &quot;To&quot; date cannot be earlier than the &quot;From&quot; date.</div>`;
      return;
    }

    try {
      const data = await Api.dashboard.summary({
        from: state.from,
        to: state.to,
        doctorId: state.doctorId,
        paymentMode: state.paymentMode,
      });
      renderAll(data);
    } catch (err) {
      stats.innerHTML = `<div class="card col-span-full p-4 text-sm font-medium text-red-700">${UI.escape(
        err.message
      )}</div>`;
      return;
    }

    try {
      const closing = await Api.dashboard.summary({ from: state.closingDate, to: state.closingDate });
      renderClosing(closing);
    } catch (err) {
      root.querySelector('#dash-closing').innerHTML = `<p class="text-sm text-red-600">${UI.escape(
        err.message
      )}</p>`;
    }
  }

  function bind() {
    root.querySelectorAll('[data-range]').forEach((btn) => {
      btn.addEventListener('click', () => {
        quickRange(btn.getAttribute('data-range'));
        syncInputs();
        load();
      });
    });

    root.querySelector('#d-apply').addEventListener('click', load);
    root.querySelector('#d-refresh').addEventListener('click', load);
    root.querySelector('#d-from').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') load();
    });

    root.querySelector('#c-date').addEventListener('change', (e) => {
      state.closingDate = e.target.value || UI.todayIso();
      load();
    });

    root.querySelector('#c-print').addEventListener('click', () => {
      App.openClosingReport({ date: state.closingDate });
    });
    root.querySelector('#c-export-excel').addEventListener('click', (event) =>
      exportClosingExcel(event.currentTarget)
    );

    root.querySelector('#d-export-excel').addEventListener('click', (e) => exportExcel(e.currentTarget));
    root.querySelector('#d-export-pdf').addEventListener('click', exportPdf);
  }

  /* ------------------------------- exports ------------------------------- */

  /** The range/doctor/mode the dashboard is currently showing. */
  function activeFilters() {
    return {
      from: state.from,
      to: state.to,
      doctorId: state.doctorId,
      paymentMode: state.paymentMode,
    };
  }

  async function exportExcel(btn) {
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Preparing...';
    try {
      const filename = await Api.download(Api.exports.dashboardUrl(activeFilters()));
      UI.toast(`Excel file downloaded: ${filename}`, 'success', 6000);
    } catch (err) {
      UI.toast(err.message, 'error', 8000);
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  function exportPdf() {
    App.openReport(Object.assign({ type: 'dashboard' }, activeFilters()));
  }

  function syncInputs() {
    root.querySelector('#d-from').value = state.from;
    root.querySelector('#d-to').value = state.to;
    root.querySelector('#dash-range').textContent = rangeLabel();
  }

  async function render(container) {
    root = container;
    await Promise.all([App.loadDoctors()]);
    root.innerHTML = filterBar() + bodyShell();
    bind();
    await load();
  }

  return { render };
})();

