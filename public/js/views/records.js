'use strict';

/**
 * Receipts register - search, preview, reprint, and (Super Admin only)
 * edit or cancel a receipt. Also provides a patient history lookup.
 */

window.Views = window.Views || {};

window.Views.records = (() => {
  const state = {
    from: UI.todayIso(),
    to: UI.todayIso(),
    q: '',
    doctorId: '',
    paymentMode: '',
    diagnosticId: '',
    surgeryId: '',
    status: 'active',
    page: 1,
    pageSize: 25,
  };

  /* Receipt items are grouped by the service category they belong to. These two
     lists drive the "Diagnostics" and "Surgeries" filters on the register. */
  const DIAGNOSTIC_CATEGORY = 'Special Diagnostic Test';
  const SURGERY_CATEGORIES = [
    'Minor Operation (Each Eye)',
    'Injections (Each Eye)',
    'Refractive Procedures',
    'Laser (Each Eye)',
  ];

  let root = null;

  const diagnosticServices = () =>
    (App.state.services || []).filter((s) => s.category === DIAGNOSTIC_CATEGORY);

  const surgeryServices = () =>
    (App.state.services || []).filter((s) => SURGERY_CATEGORIES.includes(s.category));

  function formatReceiptTime(value) {
    const match = String(value || '').match(/(?:T|\s)(\d{1,2}):(\d{2})/);
    if (!match) return '';

    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour > 23 || minute > 59) return '';

    return `${hour % 12 || 12}:${match[2]} ${hour < 12 ? 'AM' : 'PM'}`;
  }

  /* ------------------------------- helpers ------------------------------- */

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
      const dow = d.getDay(); // 0 = Sunday
      state.from = UI.addDays(today, -dow);
      state.to = today;
    } else if (kind === 'month') {
      state.from = `${today.slice(0, 7)}-01`;
      state.to = today;
    } else if (kind === 'all') {
      state.from = '';
      state.to = '';
    }
    state.page = 1;
    /* The chip changes the dates without re-rendering the toolbar, so write them
       into the inputs first - otherwise the boxes keep showing the old range. */
    syncInputs();
    load();
  }

  /** Push the current date range back into the filter inputs. */
  function syncInputs() {
    const from = root.querySelector('#r-from');
    const to = root.querySelector('#r-to');
    if (from) from.value = state.from;
    if (to) to.value = state.to;
  }

  /* -------------------------------- render ------------------------------- */

  function toolbar() {
    const doctors = App.state.doctors || [];
    const modes = (App.state.meta && App.state.meta.paymentModes) || [];
    return `
      <div class="card mb-4">
        <div class="card-header">
          <h2 class="card-title">Receipts register</h2>
          <div class="flex flex-wrap items-center gap-2">
            <button type="button" id="btn-find-patient" class="btn-secondary">Find patient history</button>
            ${
              App.isDeveloper()
                ? '<button type="button" id="btn-import-patients" class="btn-secondary">Import patients (Excel)</button>'
                : ''
            }
            <button type="button" id="btn-export-excel" class="btn-secondary">Export Excel</button>
            <button type="button" id="btn-export-pdf" class="btn-secondary">Export PDF</button>
            <button type="button" id="btn-new-receipt" class="btn-primary">+ New receipt</button>
          </div>
        </div>

        <div class="space-y-3 px-4 py-3">
          <div class="flex flex-wrap gap-2">
            <button type="button" data-range="today" class="tab-chip">Today</button>
            <button type="button" data-range="yesterday" class="tab-chip">Yesterday</button>
            <button type="button" data-range="week" class="tab-chip">This week</button>
            <button type="button" data-range="month" class="tab-chip">This month</button>
            <button type="button" data-range="all" class="tab-chip">All dates</button>
          </div>

          <div class="grid gap-3 md:grid-cols-12">
            <div class="md:col-span-3">
              <label class="field-label" for="r-from">From date</label>
              <input id="r-from" type="date" class="field" value="${UI.escape(state.from)}" />
            </div>
            <div class="md:col-span-3">
              <label class="field-label" for="r-to">To date</label>
              <input id="r-to" type="date" class="field" value="${UI.escape(state.to)}" />
            </div>
            <div class="md:col-span-3">
              <label class="field-label" for="r-q">Search</label>
              <input id="r-q" class="field" value="${UI.escape(state.q)}"
                placeholder="Name, mobile, MR No. or S.No." />
            </div>
            <div class="md:col-span-3">
              <label class="field-label" for="r-doctor">Doctor</label>
              <select id="r-doctor" class="field">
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
              <label class="field-label" for="r-mode">Payment mode</label>
              <select id="r-mode" class="field">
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
            <div class="md:col-span-3">
              <label class="field-label" for="r-status">Status</label>
              <select id="r-status" class="field">
                <option value="active" ${state.status === 'active' ? 'selected' : ''}>Active only</option>
                <option value="void" ${state.status === 'void' ? 'selected' : ''}>Cancelled only</option>
                <option value="all" ${state.status === 'all' ? 'selected' : ''}>All</option>
              </select>
            </div>
            <div class="md:col-span-3">
              <label class="field-label" for="r-diag">Diagnostic test</label>
              <select id="r-diag" class="field">
                <option value="">Any diagnostic</option>
                ${diagnosticServices()
                  .map(
                    (s) =>
                      `<option value="${s.id}" ${String(state.diagnosticId) === String(s.id) ? 'selected' : ''}>${UI.escape(
                        s.name
                      )}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="md:col-span-3">
              <label class="field-label" for="r-surgery">Surgery / procedure</label>
              <select id="r-surgery" class="field">
                <option value="">Any surgery</option>
                ${surgeryServices()
                  .map(
                    (s) =>
                      `<option value="${s.id}" ${String(state.surgeryId) === String(s.id) ? 'selected' : ''}>${UI.escape(
                        s.name
                      )}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="flex items-end gap-2 md:col-span-6">
              <button type="button" id="btn-apply" class="btn-primary">Apply filters</button>
              <button type="button" id="btn-clear" class="btn-secondary">Reset</button>
            </div>
          </div>
        </div>
      </div>`;
  }

  function tableShell() {
    return `
      <div class="card records-card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Results</h2>
            <p id="records-interaction-hint" class="records-subtitle">
              Matching receipts · click anywhere on a row to open receipt details
            </p>
          </div>
          <div id="records-summary" class="records-summary"></div>
        </div>
        <div class="records-scroll overflow-x-auto" role="region" aria-label="Receipt search results" tabindex="0">
          <table class="records-table table-base min-w-[1280px] table-fixed">
            <colgroup>
              <col style="width:8%" /><col style="width:8%" /><col style="width:16%" />
              <col style="width:6%" /><col style="width:11%" /><col style="width:8%" />
              <col style="width:7%" /><col style="width:7%" /><col style="width:7%" />
              <col style="width:4%" /><col style="width:18%" />
            </colgroup>
            <thead>
              <tr>
                <th>S.No.</th>
                <th>Date</th>
                <th>Patient / Mobile</th>
                <th>MR No.</th>
                <th>Doctor</th>
                <th>Mode</th>
                <th class="text-right">Total</th>
                <th class="text-right">Paid</th>
                <th class="text-right">Balance</th>
                <th class="text-center">Prints</th>
                <th class="text-right">Actions</th>
              </tr>
            </thead>
            <tbody id="records-body"></tbody>
          </table>
        </div>
        <div id="records-footer" class="records-footer flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3"></div>
      </div>`;
  }

  function bindToolbar() {
    root.querySelectorAll('[data-range]').forEach((btn) => {
      btn.addEventListener('click', () => quickRange(btn.getAttribute('data-range')));
    });

    root.querySelector('#btn-apply').addEventListener('click', () => {
      state.from = root.querySelector('#r-from').value;
      state.to = root.querySelector('#r-to').value;
      state.q = root.querySelector('#r-q').value.trim();
      state.doctorId = root.querySelector('#r-doctor').value;
      state.paymentMode = root.querySelector('#r-mode').value;
      state.diagnosticId = root.querySelector('#r-diag').value;
      state.surgeryId = root.querySelector('#r-surgery').value;
      state.status = root.querySelector('#r-status').value;
      state.page = 1;
      load();
    });

    root.querySelector('#r-q').addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Enter') root.querySelector('#btn-apply').click();
      }
    );

    root.querySelector('#btn-clear').addEventListener('click', () => {
      state.q = '';
      state.doctorId = '';
      state.paymentMode = '';
      state.diagnosticId = '';
      state.surgeryId = '';
      state.status = 'active';
      quickRange('today');
    });

    root.querySelector('#btn-new-receipt').addEventListener('click', () => App.go('billing'));
    root.querySelector('#btn-find-patient').addEventListener('click', openPatientLookup);
    const importBtn = root.querySelector('#btn-import-patients');
    if (importBtn) importBtn.addEventListener('click', openImportPatients);
    root.querySelector('#btn-export-excel').addEventListener('click', (e) => exportExcel(e.currentTarget));
    root.querySelector('#btn-export-pdf').addEventListener('click', exportPdf);
  }

  /* ------------------------------- exports ------------------------------- */

  /** The filters the register is currently showing - the export matches it. */
  function activeFilters() {
    return {
      from: state.from,
      to: state.to,
      q: state.q,
      doctorId: state.doctorId,
      paymentMode: state.paymentMode,
      diagnosticId: state.diagnosticId,
      surgeryId: state.surgeryId,
      status: state.status,
    };
  }

  async function exportExcel(btn) {
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Preparing...';
    try {
      const filename = await Api.download(Api.exports.receiptsUrl(activeFilters()));
      UI.toast(`Excel file downloaded: ${filename}`, 'success', 6000);
    } catch (err) {
      UI.toast(err.message, 'error', 8000);
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  function exportPdf() {
    App.openReport(Object.assign({ type: 'receipts' }, activeFilters()));
  }

  /* --------------------------------- load -------------------------------- */

  async function load() {
    const body = root.querySelector('#records-body');
    const summary = root.querySelector('#records-summary');
    body.innerHTML = UI.skeletonRows(11, 5);

    try {
      const result = await Api.receipts.list({
        from: state.from,
        to: state.to,
        q: state.q,
        doctorId: state.doctorId,
        paymentMode: state.paymentMode,
        diagnosticId: state.diagnosticId,
        surgeryId: state.surgeryId,
        status: state.status,
        page: state.page,
        pageSize: state.pageSize,
      });

      const rows = result.rows;
      summary.textContent = `${result.meta.total} receipt(s) · ${UI.money(
        result.meta.totals.amount
      )} billed`;

      if (!rows.length) {
        body.innerHTML = UI.emptyRow(11, 'No receipts match these filters.');
        renderFooter(result.meta);
        return;
      }

      body.innerHTML = rows
        .map(
          (r) => `
          <tr data-receipt-row="${r.id}" tabindex="0"
            aria-describedby="records-interaction-hint"
            class="cursor-pointer transition-colors hover:bg-brand-50/70 ${r.status === 'void' ? 'is-cancelled' : ''}">
            <td class="records-id-cell">
              <span class="records-receipt-id">${UI.escape(r.sno)}</span>
            </td>
            <td class="whitespace-nowrap">
              <span class="block">${UI.dateLong(r.date)}</span>
              <span class="block text-[10px] text-slate-400">${UI.escape(formatReceiptTime(r.createdAt))}</span>
            </td>
            <td>
              <span class="records-patient-name block">${UI.escape(r.patientName)}</span>
              <span class="block text-[10px] text-slate-500">${UI.escape(r.mobile || 'no mobile')}</span>
              ${
                r.status === 'void'
                  ? '<span class="badge bg-red-100 text-red-700">CANCELLED</span>'
                  : ''
              }
              ${
                r.postOp
                  ? '<span class="badge bg-violet-100 text-violet-800">POST-OP · NO CHARGE</span>'
                  : r.appointmentStatus === 'unbooked'
                    ? '<span class="badge bg-amber-100 text-amber-800">UNBOOKED</span>'
                    : ''
              }
            </td>
            <td class="whitespace-nowrap font-mono text-xs">${UI.escape(r.mrNo)}</td>
            <td class="text-xs">${UI.escape(r.doctorName || '-')}</td>
            <td class="whitespace-nowrap">${UI.paymentBadge(r.paymentMode)}</td>
            <td class="text-right font-bold tabular-nums">${UI.money(r.total)}</td>
            <td class="text-right tabular-nums">${UI.money(r.paid)}</td>
            <td class="text-right tabular-nums font-semibold ${
              r.balance === 0 ? 'text-emerald-700' : 'text-red-700'
            }">${UI.moneyOrNil(r.balance)}</td>
            <td class="text-center text-xs">
              ${
                r.printCount > 0
                  ? `<span class="badge bg-amber-100 text-amber-800">${r.printCount}</span>`
                  : '<span class="text-slate-400">0</span>'
              }
            </td>
            <td>
              <div class="records-actions">
                <button type="button" data-act="print" data-id="${r.id}" class="btn-primary">Print</button>
                ${
                  App.isSuperAdmin() && r.status === 'active'
                    ? `<button type="button" data-act="edit" data-id="${r.id}" class="btn-secondary">Edit</button>
                       <button type="button" data-act="cancel" data-id="${r.id}" class="btn-danger">Cancel</button>`
                    : ''
                }
              </div>
            </td>
          </tr>`
        )
        .join('');

      bindRowActions();
      renderFooter(result.meta);
    } catch (err) {
      body.innerHTML = UI.emptyRow(11, err.message);
      summary.textContent = '';
      root.querySelector('#records-footer').innerHTML = '';
    }
  }

  function renderFooter(meta) {
    const footer = root.querySelector('#records-footer');
    const from = (meta.page - 1) * meta.pageSize + 1;
    const to = Math.min(meta.page * meta.pageSize, meta.total);

    footer.innerHTML = `
      <div class="flex flex-wrap items-center gap-4 text-xs text-slate-600">
        <span>
          Showing <span class="font-bold">${meta.total ? `${from}-${to}` : 0}</span> of
          <span class="font-bold">${meta.total}</span>
        </span>
        <span>Billed: <span class="font-bold tabular-nums">${UI.money(meta.totals.amount)}</span></span>
        <span>Received: <span class="font-bold tabular-nums">${UI.money(meta.totals.paid)}</span></span>
        <span>Outstanding: <span class="font-bold tabular-nums">${UI.moneyOrNil(meta.totals.balance)}</span></span>
      </div>
      <div class="flex items-center gap-2">
        <button type="button" id="page-prev" class="btn-secondary px-3 py-1 text-xs" ${
          meta.page <= 1 ? 'disabled' : ''
        }>Previous</button>
        <span class="text-xs text-slate-500">Page ${meta.page} of ${meta.pages}</span>
        <button type="button" id="page-next" class="btn-secondary px-3 py-1 text-xs" ${
          meta.page >= meta.pages ? 'disabled' : ''
        }>Next</button>
      </div>`;

    const prev = footer.querySelector('#page-prev');
    const next = footer.querySelector('#page-next');
    if (prev) {
      prev.addEventListener('click', () => {
        state.page = Math.max(1, state.page - 1);
        load();
      });
    }
    if (next) {
      next.addEventListener('click', () => {
        state.page = Math.min(meta.pages, state.page + 1);
        load();
      });
    }
  }

  function bindRowActions() {
    root.querySelectorAll('#records-body [data-receipt-row]').forEach((row) => {
      row.addEventListener('click', (event) => {
        if (event.target.closest('[data-act]')) return;
        App.previewReceipt(Number(row.getAttribute('data-receipt-row')));
      });
      row.addEventListener('keydown', (event) => {
        if (event.target.closest('[data-act]')) return;
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        App.previewReceipt(Number(row.getAttribute('data-receipt-row')));
      });
    });

    root.querySelectorAll('#records-body [data-act]').forEach((btn) => {
      const id = Number(btn.getAttribute('data-id'));
      const act = btn.getAttribute('data-act');

      btn.addEventListener('click', async () => {
        if (act === 'print') {
          btn.disabled = true;
          try {
            const result = await App.printReceipt(id);
            if (result.isDuplicate) {
              UI.toast('This is a re-print - the receipt is marked DUPLICATE.', 'warning', 6000);
            }
            await load();
          } catch (err) {
            UI.toast(err.message, 'error');
          } finally {
            btn.disabled = false;
          }
          return;
        }

        if (act === 'edit') {
          App.state.billingEditId = id;
          App.go('billing');
          return;
        }

        if (act === 'cancel') {
          const reason = await UI.prompt({
            title: 'Cancel this receipt',
            label: 'Reason for cancelling (recorded in the audit log)',
            placeholder: 'e.g. entered against the wrong patient',
            confirmText: 'Cancel receipt',
            required: false,
          });
          if (reason === null) return;

          const yes = await UI.confirm({
            title: 'Confirm cancellation',
            message: `Receipt will be voided and excluded from all sales totals. It is kept on file for the audit trail. Continue?`,
            confirmText: 'Yes, cancel it',
            danger: true,
          });
          if (!yes) return;

          try {
            await Api.receipts.remove(id, { reason });
            UI.toast('Receipt cancelled.', 'success');
            await load();
          } catch (err) {
            UI.toast(err.message, 'error', 8000);
          }
        }
      });
    });
  }

  /* ---------------------------- patient lookup --------------------------- */

  function openImportPatients() {
    UI.openModal({
      title: 'Import previous patients from Excel',
      subtitle: 'Developer only - bulk upload a patient list',
      size: 'lg',
      bodyHtml: `
        <div class="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
          <p class="font-semibold text-slate-700">How it works</p>
          <ul class="mt-1 list-disc space-y-1 pl-4">
            <li>The first row must be the column headings. Recognised headings:
              <span class="font-semibold">Title, Full Name, Mobile, Age, Gender, Address, MR No.</span>
              Only <span class="font-semibold">Full Name</span> is required.</li>
            <li>A patient with the same <span class="font-semibold">MR No.</span> (or the same mobile number) is
              <span class="font-semibold">updated</span>; everyone else is added as a new record.</li>
            <li>Leave <span class="font-semibold">MR No.</span> blank and the system issues the next number automatically.</li>
            <li>Accepted files: .xlsx, .xls or .csv &middot; up to 5,000 rows.</li>
          </ul>
        </div>
        <div class="mt-3">
          <label class="field-label" for="import-file">Excel / CSV file</label>
          <input id="import-file" type="file" accept=".xlsx,.xls,.csv" class="field" />
        </div>
        <div id="import-result" class="mt-3"></div>`,
      footerHtml: `
        <button type="button" data-act="cancel" class="btn-secondary">Close</button>
        <button type="button" data-act="import" class="btn-primary">Import patients</button>`,
      onMount(modal) {
        const fileInput = modal.$('#import-file');
        const result = modal.$('#import-result');
        const importBtn = modal.$('[data-act="import"]');

        modal.$('[data-act="cancel"]').addEventListener('click', () => {
          modal.close();
          load();
        });

        importBtn.addEventListener('click', async () => {
          if (!fileInput.files || !fileInput.files.length) {
            UI.toast('Choose a file to import first.', 'warning');
            return;
          }
          importBtn.disabled = true;
          const label = importBtn.textContent;
          importBtn.textContent = 'Importing...';
          result.innerHTML = '<p class="text-sm text-slate-500">Reading the file and updating the records...</p>';

          try {
            const s = await Api.patients.import(fileInput.files[0]);
            const errors = (s.errors || [])
              .map((e) => `<li>Row ${e.row}: ${UI.escape(e.message)}</li>`)
              .join('');
            result.innerHTML = `
              <div class="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
                <p class="font-bold">Import finished</p>
                <p class="mt-1">
                  <span class="font-semibold">${s.inserted}</span> added &middot;
                  <span class="font-semibold">${s.updated}</span> updated &middot;
                  <span class="font-semibold">${s.skipped}</span> skipped
                  (of ${s.total} row(s)).
                </p>
              </div>
              ${
                errors
                  ? `<div class="mt-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                       <p class="font-semibold">Rows that could not be imported:</p>
                       <ul class="mt-1 list-disc space-y-0.5 pl-4">${errors}</ul>
                     </div>`
                  : ''
              }`;
            UI.toast(`${s.inserted} patient(s) added, ${s.updated} updated.`, 'success', 7000);
            fileInput.value = '';
          } catch (err) {
            result.innerHTML = `<p class="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">${UI.escape(
              err.message
            )}</p>`;
          } finally {
            importBtn.disabled = false;
            importBtn.textContent = label;
          }
        });
      },
    });
  }

  function openPatientLookup() {
    UI.openModal({
      title: 'Patient history',
      subtitle: 'Search by name, mobile number or MR No.',
      size: 'lg',
      bodyHtml: `
        <input id="lookup-q" class="field" placeholder="Start typing a name, mobile or MR No." autocomplete="off" />
        <div id="lookup-results" class="mt-3 max-h-80 overflow-y-auto rounded-md border border-slate-200">
          <p class="px-3 py-6 text-center text-sm text-slate-500">Type to search.</p>
        </div>`,
      onMount(api) {
        const input = api.$('#lookup-q');
        const results = api.$('#lookup-results');
        input.focus();

        const search = UI.debounce(async () => {
          try {
            const rows = await Api.patients.search(input.value.trim(), 25);
            if (!rows.length) {
              results.innerHTML = '<p class="px-3 py-6 text-center text-sm text-slate-500">No patient matches.</p>';
              return;
            }
            results.innerHTML = rows
              .map(
                (p) => `
                <button type="button" data-pat="${p.id}"
                  class="flex w-full items-center justify-between gap-3 border-b border-slate-100 px-3 py-2 text-left transition last:border-b-0 hover:bg-brand-50">
                  <span>
                    <span class="block text-sm font-semibold text-slate-800">${UI.escape(p.displayName)}</span>
                    <span class="block text-xs text-slate-500">MR ${UI.escape(p.mrNo)} &middot; ${UI.escape(
                      p.mobile || 'no mobile'
                    )} &middot; ${p.visitCount || 0} visit(s)</span>
                  </span>
                  <span class="text-xs font-semibold text-brand-600">View history</span>
                </button>`
              )
              .join('');
            results.querySelectorAll('[data-pat]').forEach((btn) =>
              btn.addEventListener('click', () => {
                // Close the search dialog before opening the patient's history (or
                // it stays on screen after Edit receipt navigates to Billing).
                api.close();
                void showHistory(Number(btn.getAttribute('data-pat')));
              })
            );
          } catch (err) {
            results.innerHTML = `<p class="px-3 py-6 text-center text-sm text-red-600">${UI.escape(err.message)}</p>`;
          }
        }, 250);

        input.addEventListener('input', search);
      },
    });
  }

  async function showHistory(patientId) {
    try {
      const detail = await Api.patients.get(patientId);
      const p = detail.patient;
      const canEditReceipts = App.isSuperAdmin();
      const historyColumns = canEditReceipts ? 8 : 7;

      UI.openModal({
        title: `${p.displayName}`,
        subtitle: `MR No. ${p.mrNo} · ${p.mobile || 'no mobile'} · ${
          detail.stats.visits
        } visit(s) · ${UI.money(detail.stats.billed)} billed`,
        size: 'lg',
        bodyHtml: `
          <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div class="stat-card"><p class="stat-label">Visits</p><p class="stat-value">${detail.stats.visits}</p></div>
            <div class="stat-card"><p class="stat-label">Total billed</p><p class="stat-value">${UI.money(
              detail.stats.billed
            )}</p></div>
            <div class="stat-card"><p class="stat-label">Total received</p><p class="stat-value">${UI.money(
              detail.stats.paid
            )}</p></div>
            <button type="button" data-history-filter="outstanding" aria-pressed="false"
              class="stat-card w-full cursor-pointer text-left transition hover:border-brand-400 hover:ring-2 hover:ring-brand-100">
              <p class="stat-label">Outstanding</p>
              <p class="stat-value ${
                detail.stats.outstanding === 0 ? 'text-emerald-700' : 'text-red-700'
              }">${UI.moneyOrNil(detail.stats.outstanding)}</p>
              <p class="stat-hint">Active receipts · click to see dates</p>
            </button>
            <button type="button" data-history-filter="discount" aria-pressed="false"
              class="stat-card w-full cursor-pointer text-left transition hover:border-brand-400 hover:ring-2 hover:ring-brand-100">
              <p class="stat-label">Total discounts</p>
              <p class="stat-value">${UI.moneyOrNil(detail.stats.discount)}</p>
              <p class="stat-hint">Active receipts · click to see dates</p>
            </button>
          </div>
          <p id="patient-history-filter-status" class="mt-3 text-xs text-slate-500" hidden></p>
          <p id="patient-history-receipt-hint" class="mt-3 text-xs text-slate-500">
            Click any receipt row to open its preview.
          </p>
          <div class="mt-4 overflow-x-auto rounded-md border border-slate-200">
            <table class="table-base">
              <thead>
                <tr>
                  <th>S.No.</th><th>Date</th><th>Doctor</th><th class="text-right">Total</th>
                  <th class="text-right">Discount</th><th class="text-right">Paid</th>
                  <th class="text-right">Outstanding</th>
                  ${canEditReceipts ? '<th class="text-right">Actions</th>' : ''}
                </tr>
              </thead>
              <tbody>
                ${
                  detail.receipts.length
                    ? detail.receipts
                        .map(
                          (r) => `
                    <tr data-open-receipt="${r.id}" tabindex="0"
                      data-history-receipt
                      data-history-status="${UI.escape(r.status)}"
                      data-history-discount="${r.discount}"
                      data-history-outstanding="${r.balance}"
                      aria-describedby="patient-history-receipt-hint"
                      class="cursor-pointer transition-colors hover:bg-brand-50">
                      <td class="font-mono text-xs">
                        <span>${UI.escape(r.sno)}</span>
                        ${
                          r.status === 'void'
                            ? '<span class="badge mt-1 font-sans bg-red-100 text-red-700">CANCELLED</span>'
                            : ''
                        }
                      </td>
                      <td>${UI.date(r.date)}</td>
                      <td class="text-xs">${UI.escape(r.doctorName || '-')}</td>
                      <td class="text-right tabular-nums">${UI.money(r.total)}</td>
                      <td class="text-right tabular-nums">${UI.moneyOrNil(r.discount)}</td>
                      <td class="text-right tabular-nums">${UI.money(r.paid)}</td>
                      <td class="text-right tabular-nums">${UI.moneyOrNil(r.balance)}</td>
                      ${
                        canEditReceipts
                          ? `<td class="text-right">
                               ${
                                 r.status === 'active'
                                   ? `<button type="button" data-edit-receipt="${r.id}" class="btn-secondary px-2 py-1 text-xs">Edit</button>`
                                   : ''
                               }
                             </td>`
                          : ''
                      }
                    </tr>`
                        )
                        .join('')
                    : UI.emptyRow(historyColumns, 'No receipts on file yet.')
                }
              </tbody>
            </table>
          </div>
          <p class="mt-2 text-xs text-slate-500">Print all receipts omits the letterhead. Download all PDF includes it and saves one real PDF file; tick the DUPLICATE option first only when a DUPLICATE stamp is needed.</p>`,
        footerHtml: `
          ${
            detail.receipts.length
              ? `<button type="button" data-act="print-all" class="btn-secondary">Print all receipts</button>
                 <button type="button" data-act="download-all" class="btn-secondary">Download all PDF</button>`
              : ''
          }
          ${
            App.isSuperAdmin()
              ? '<button type="button" data-act="edit" class="btn-secondary">Edit patient details</button>'
              : ''
          }
          <button type="button" data-act="new" class="btn-primary">New receipt for this patient</button>`,
        onMount(modal) {
          modal.$$('[data-open-receipt]').forEach((row) => {
            const openReceipt = () =>
              App.previewReceipt(Number(row.getAttribute('data-open-receipt')));
            row.addEventListener('click', (event) => {
              if (event.target.closest('button')) return;
              openReceipt();
            });
            row.addEventListener('keydown', (event) => {
              if (event.target.closest('button')) return;
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              openReceipt();
            });
          });
          const historyRows = modal.$$('tr[data-history-receipt]');
          const historyFilters = modal.$$('[data-history-filter]');
          const filterStatus = modal.$('#patient-history-filter-status');
          let activeHistoryFilter = '';

          function updateHistoryFilter() {
            let visibleCount = 0;
            let visibleAmount = 0;
            historyRows.forEach((row) => {
              const matches =
                !activeHistoryFilter ||
                (row.getAttribute('data-history-status') === 'active' &&
                  Number(row.getAttribute(`data-history-${activeHistoryFilter}`)) > 0);
              row.hidden = !matches;
              if (matches) {
                visibleCount += 1;
                if (activeHistoryFilter) {
                  visibleAmount += Number(row.getAttribute(`data-history-${activeHistoryFilter}`)) || 0;
                }
              }
            });

            historyFilters.forEach((filterButton) => {
              const isPressed =
                filterButton.getAttribute('data-history-filter') === activeHistoryFilter;
              filterButton.setAttribute(
                'aria-pressed',
                String(isPressed)
              );
            });

            if (!activeHistoryFilter) {
              filterStatus.hidden = true;
              filterStatus.textContent = '';
              return;
            }

            const description =
              activeHistoryFilter === 'discount'
                ? 'discount entries'
                : 'receipts with an outstanding balance';
            filterStatus.hidden = false;
            filterStatus.textContent = visibleCount
              ? `Showing ${visibleCount} active ${description} · Total ${
                  activeHistoryFilter === 'discount' ? 'discount' : 'outstanding'
                }: ${UI.moneyOrNil(visibleAmount)}. Dates and amounts are listed below. Select the card again to show all receipts.`
              : `No active ${description} in this patient's history.`;
          }

          historyFilters.forEach((filterButton) => {
            filterButton.addEventListener('click', () => {
              const requestedFilter = filterButton.getAttribute('data-history-filter');
              activeHistoryFilter =
                activeHistoryFilter === requestedFilter ? '' : requestedFilter;
              updateHistoryFilter();
            });
          });

          modal.$$('[data-edit-receipt]').forEach((button) => {
            button.addEventListener('click', () => {
              const receiptId = Number(button.getAttribute('data-edit-receipt'));
              modal.close();
              App.state.billingEditId = receiptId;
              App.go('billing');
            });
          });

          const printAllBtn = modal.$('[data-act="print-all"]');
          if (printAllBtn) {
            printAllBtn.addEventListener('click', () => App.printPatientReceipts(p.id, false));
          }
          const downloadAllBtn = modal.$('[data-act="download-all"]');
          if (downloadAllBtn) {
            downloadAllBtn.addEventListener('click', () => App.printPatientReceipts(p.id, true));
          }
          const newBtn = modal.$('[data-act="new"]');
          if (newBtn) {
            newBtn.addEventListener('click', () => {
              modal.close();
              App.state.billingPresetPatientId = p.id;
              App.go('billing');
            });
          }
          const editBtn = modal.$('[data-act="edit"]');
          if (editBtn) {
            editBtn.addEventListener('click', () => {
              modal.close();
              App.editPatient(p, () => showHistory(p.id));
            });
          }
        },
      });
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  }

  /* -------------------------------- entry -------------------------------- */

  async function render(container) {
    root = container;
    await Promise.all([App.loadDoctors(), App.loadServices()]);
    root.innerHTML = toolbar() + tableShell();
    bindToolbar();
    await load();
  }

  return { render };
})();
