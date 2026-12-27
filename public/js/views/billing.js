'use strict';

/**
 * Billing desk - register / find a patient, build the charge list and save the
 * receipt. The doctor, payment mode and notes are internal billing metadata:
 * they are stored on the record but never appear on the printout. A discount,
 * when given, is printed on the receipt between the sub-total and the total.
 */

window.Views = window.Views || {};

window.Views.billing = (() => {
  const state = {
    patient: null,
    items: [],
    date: null,
    doctorId: '',
    paymentMode: 'Cash',
    // Split-payment support: [{mode:'Cash', amount:2000}, {mode:'Card', amount:2000}]
    // When empty, falls back to single-mode (paymentMode) with full total paid.
    paymentSplits: [],
    postOp: false,
    appointmentStatus: 'booked',
    discount: '',
    paid: '',
    paidTouched: false,
    notes: '',
    category: 'All',
    search: '',
    editReceiptId: null,
    saving: false,
  };

  let root = null;

  /* ------------------------------- helpers ------------------------------- */

  const activeServices = () => App.state.services || [];

  /** Payment modes (Cash, Card, Online) - used by the Total Paid dropdown. */
  function paymentModes() {
    return (App.state.meta && App.state.meta.paymentModes) || ['Cash', 'Card', 'Online'];
  }

  function subtotal() {
    if (state.postOp) return 0;
    return Math.round(state.items.reduce((sum, i) => sum + Number(i.amount || 0), 0) * 100) / 100;
  }

  function discountValue() {
    return Math.max(Number(state.discount || 0), 0);
  }

  function total() {
    if (state.postOp) return 0;
    return Math.round((subtotal() - discountValue()) * 100) / 100;
  }

  function paidValue() {
    if (state.postOp) return 0;
    // If there are splits, sum them
    if (state.paymentSplits && state.paymentSplits.length > 0) {
      return Math.round(state.paymentSplits.reduce((sum, s) => sum + Number(s.amount || 0), 0) * 100) / 100;
    }
    return state.paidTouched ? Number(state.paid || 0) : total();
  }

  function balanceValue() {
    return Math.round((total() - paidValue()) * 100) / 100;
  }

  function categories() {
    const set = [];
    activeServices().forEach((s) => {
      if (!set.includes(s.category)) set.push(s.category);
    });
    return set;
  }

  function filteredServices() {
    const q = state.search.trim().toLowerCase();
    return activeServices().filter((s) => {
      if (state.category !== 'All' && s.category !== state.category) return false;
      if (!q) return true;
      return s.name.toLowerCase().includes(q) || s.category.toLowerCase().includes(q);
    });
  }

  function makeItem(service) {
    return {
      serviceId: service ? service.id : null,
      serviceCode: service ? service.code : null,
      requiresHint: service ? service.requiresHint : null,
      category: service ? service.category : 'Custom',
      description: service ? service.name : '',
      qty: 1,
      unitPrice: service ? Number(service.price) : 0,
      amount: service ? Number(service.price) : 0,
    };
  }

  function recalcItem(item) {
    item.amount = Math.round(Number(item.qty || 0) * Number(item.unitPrice || 0) * 100) / 100;
    return item;
  }

  function hasErg() {
    return state.items.some((i) => i.serviceCode === 'ERG_PKG');
  }

  function receiptSeriesForCategory(category) {
    const value = String(category || '').trim().toLowerCase();
    if (value === 'visit charges') return 'standard';
    if (value === 'special diagnostic test') return 'diagnostic';
    return 'procedure';
  }

  function selectedReceiptSeries() {
    if (state.postOp) return 'standard';
    const series = new Set(
      state.items.map((item) => (item.serviceId ? receiptSeriesForCategory(item.category) : 'procedure'))
    );
    if (series.has('standard')) return 'standard';
    return series.size > 1 ? 'mixed' : series.values().next().value || 'standard';
  }

  function selectedDoctorCode() {
    const doctor = (App.state.doctors || []).find((item) => String(item.id) === String(state.doctorId));
    if (!doctor) return 'doctor initials';
    const words = String(doctor.name || '')
      .split(/\s+/)
      .map((word) => word.replace(/[^A-Za-z]/g, ''))
      .filter(Boolean)
      .filter((word, index) => !(index === 0 && /^(dr|doctor)$/i.test(word)));
    return words.map((word) => word[0].toUpperCase()).join('').slice(0, 12) || 'DR';
  }

  function canAddChargeCategory(category) {
    const currentSeries = selectedReceiptSeries();
    const incomingSeries = receiptSeriesForCategory(category);
    return (
      state.postOp ||
      !state.items.length ||
      currentSeries === incomingSeries ||
      currentSeries === 'standard' ||
      incomingSeries === 'standard'
    );
  }

  function receiptSeriesHint() {
    const series = selectedReceiptSeries();
    const code = selectedDoctorCode();
    const date = root.querySelector('#p-date') ? root.querySelector('#p-date').value : UI.todayIso();
    const dayCode = `${date.slice(2, 4)}${date.slice(8, 10)}`;
    if (!state.doctorId) return 'Select a doctor to preview the automatic receipt serial.';
    if (state.postOp) return `POST-OP uses the standard ${code} sequence and is always no-charge.`;
    if (series === 'mixed') {
      return 'Special Diagnostic Test and procedure charges need separate receipts unless a Visit Charges line is included.';
    }
    if (series === 'diagnostic') return `Special Diagnostic Test category maps to ${code}-D-${dayCode}-NNN (allocated automatically).`;
    if (series === 'procedure') return `Procedure category maps to ${code}-P-${dayCode}-NNN (allocated automatically).`;
    if (
      state.items.some((item) => receiptSeriesForCategory(item.category) === 'standard') &&
      new Set(state.items.map((item) => receiptSeriesForCategory(item.category))).size > 1
    ) {
      return `Visit Charges take priority; this receipt uses the standard ${code}-${dayCode}-NNN sequence.`;
    }
    return `Visit Charges category maps to ${code}-${dayCode}-NNN (allocated automatically).`;
  }

  /** Digits only - mobile numbers get typed with dashes / spaces. */
  function digits(value) {
    return String(value || '').replace(/\D+/g, '');
  }

  /* -------------------------------- render ------------------------------- */

  function shell() {
    return `
      <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div class="space-y-4">
          <div id="edit-banner"></div>
          <div id="panel-patient"></div>
          <div id="panel-patient-pin" class="sticky top-16 z-30 hidden"></div>
          <div id="panel-charges"></div>
        </div>
        <div class="space-y-4 billing-rail">
          <aside id="panel-internal" class="card"></aside>
          <aside id="panel-totals" class="card"></aside>
        </div>
      </div>`;
  }

  function renderEditBanner() {
    const container = root.querySelector('#edit-banner');
    if (!state.editReceiptId) {
      container.innerHTML = '';
      return;
    }
    container.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3">
        <div class="text-sm text-amber-900">
          <p class="font-bold">Editing an existing receipt</p>
          <p class="text-xs">Saving will overwrite the stored receipt and the change is written to the audit log.</p>
        </div>
        <button type="button" id="cancel-edit" class="btn-secondary">Stop editing</button>
      </div>`;
    container.querySelector('#cancel-edit').addEventListener('click', () => {
      resetForm();
      App.go('records');
    });
  }

  function renderPatientPanel() {
    const container = root.querySelector('#panel-patient');
    if (!container) return;
    const titles = (App.state.meta && App.state.meta.titles) || ['Mr.', 'Ms.', 'Mrs.', 'Master', 'Baby'];
    const genders = (App.state.meta && App.state.meta.genders) || ['Male', 'Female', 'Other'];

    container.className = 'card';
    container.innerHTML = `
      <div class="card-header">
        <h2 class="card-title">Patient details</h2>
        <div class="flex items-center gap-2">
          <span id="patient-status" class="badge bg-slate-100 text-slate-600">No patient selected</span>
        </div>
      </div>

      <div class="space-y-4 px-4 py-4">
        <div>
          <label class="field-label" for="patient-search">Find a returning patient</label>
          <input
            id="patient-search"
            type="text"
            class="field"
            autocomplete="off"
            placeholder="Type a name, mobile number or MR No. (e.g. 310827)"
          />
          <div id="patient-results" class="mt-2 hidden max-h-64 overflow-y-auto rounded-md border border-slate-200 bg-white"></div>
        </div>

        <div class="rounded-lg border border-slate-200 bg-white p-3">
          <label class="field-label" for="p-date">Receipt date</label>
          <input id="p-date" type="date" class="field" value="${UI.escape(state.date || UI.todayIso())}" />
          <p class="mt-1 text-[11px] text-slate-500">
            The date printed on the receipt - change it for a back-dated entry or when correcting an old record.
          </p>
        </div>

        <div id="new-patient-form" class="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <p class="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">
            New patient registration &middot; MR No. is generated automatically
          </p>
          <div class="grid gap-3 sm:grid-cols-12">
            <div class="sm:col-span-3">
              <label class="field-label" for="p-title">Title</label>
              <select id="p-title" class="field">
                ${titles.map((t) => `<option value="${UI.escape(t)}">${UI.escape(t)}</option>`).join('')}
              </select>
            </div>
            <div class="sm:col-span-9">
              <label class="field-label" for="p-name">Full name</label>
              <input id="p-name" class="field" placeholder="Patient's full name" />
            </div>
            <div class="sm:col-span-5">
              <label class="field-label" for="p-mobile">Mobile number</label>
              <input id="p-mobile" class="field" placeholder="03xx-xxxxxxx" inputmode="tel" />
            </div>
            <div class="sm:col-span-3">
              <label class="field-label" for="p-age">Age <span class="font-normal normal-case">(optional)</span></label>
              <input id="p-age" class="field" placeholder="e.g. 45" />
            </div>
            <div class="sm:col-span-4">
              <label class="field-label" for="p-gender">Gender <span class="font-normal normal-case">(optional)</span></label>
              <select id="p-gender" class="field">
                <option value="">Not specified</option>
                ${genders.map((g) => `<option value="${UI.escape(g)}">${UI.escape(g)}</option>`).join('')}
              </select>
            </div>
            <div class="sm:col-span-5">
              <label class="field-label" for="p-mr">MR No. <span class="font-normal normal-case">(optional; blank = auto)</span></label>
              <p class="mr-number-preview mb-2 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px]" aria-live="polite">
                Next automatic MR No.: <span id="next-mr-preview" class="mr-number-preview__value font-mono font-bold bg-slate-100 px-1.5 rounded">Loading...</span>
              </p>
              <input id="p-mr" class="field font-mono" inputmode="numeric" maxlength="12" placeholder="Enter an existing/legacy number" />
              <p class="mt-1 text-[11px] text-slate-500">If this MR No. is already assigned, choose Create New MR to use the next available number.</p>
            </div>
            <div class="sm:col-span-12">
              <div id="dup-notice" class="hidden rounded-lg border border-amber-300 bg-amber-50 p-3"></div>
            </div>
            <div class="sm:col-span-12">
              <button type="button" id="btn-register" class="btn-primary w-full">Register &amp; add to receipt</button>
            </div>
          </div>
          <p class="mt-2 text-[11px] text-slate-500">
            Already registered? Enter the mobile number and the existing record will appear above -
            pick it instead of creating a duplicate.
          </p>
        </div>
      </div>`;

    bindPatientPanel();
    refreshNextMrNo();
    renderSelectedPatient();
  }

  async function refreshNextMrNo() {
    const preview = root.querySelector('#next-mr-preview');
    if (!preview) return;

    try {
      const result = await Api.patients.nextMrNo();
      preview.textContent = result.mrNo;
    } catch (err) {
      preview.textContent = 'Unavailable';
      UI.toast(`Could not load the next automatic MR No.: ${err.message}`, 'error', 8000);
    }
  }

  function bindPatientPanel() {
    const searchInput = root.querySelector('#patient-search');
    const results = root.querySelector('#patient-results');

    const runSearch = UI.debounce(async () => {
      const q = searchInput.value.trim();
      try {
        const rows = await Api.patients.search(q, 15);
        if (!rows.length) {
          results.innerHTML = `<p class="px-3 py-4 text-sm text-slate-500">${
            q ? 'No patient matches that search.' : 'No patients registered yet.'
          }</p>`;
          results.classList.remove('hidden');
          return;
        }
        results.innerHTML = rows
          .map(
            (p) => `
            <button type="button" data-patient="${p.id}"
              class="flex w-full items-center justify-between gap-3 border-b border-slate-100 px-3 py-2 text-left transition last:border-b-0 hover:bg-brand-50">
              <span class="min-w-0">
                <span class="block truncate text-sm font-semibold text-slate-800">${UI.escape(p.displayName)}</span>
                <span class="block text-xs text-slate-500">${UI.escape(p.mobile || 'no mobile')} &middot; MR ${UI.escape(p.mrNo)}</span>
              </span>
              <span class="shrink-0 text-[11px] text-slate-400">${
                p.visitCount ? `${p.visitCount} visit(s)${p.lastVisit ? ` &middot; last ${UI.date(p.lastVisit)}` : ''}` : 'new'
              }</span>
            </button>`
          )
          .join('');
        results.classList.remove('hidden');

        results.querySelectorAll('[data-patient]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const id = Number(btn.getAttribute('data-patient'));
            await selectPatient(id);
            results.classList.add('hidden');
            searchInput.value = '';
          });
        });
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }, 250);

    searchInput.addEventListener('input', runSearch);
    searchInput.addEventListener('focus', runSearch);

    const dateInput = root.querySelector('#p-date');
    if (dateInput) {
      dateInput.addEventListener('change', (e) => {
        state.date = e.target.value || UI.todayIso();
        renderTotals();
      });
    }

    // Typing a mobile number looks up any patient already on file so the desk
    // can reuse the record instead of registering the same person again.
    const mobileInput = root.querySelector('#p-mobile');
    if (mobileInput) {
      const lookup = UI.debounce(() => lookupExistingPatients(mobileInput.value), 300);
      mobileInput.addEventListener('input', lookup);
      mobileInput.addEventListener('blur', () => lookupExistingPatients(mobileInput.value));
    }

    root.querySelector('#btn-register').addEventListener('click', registerPatient);
    root.querySelector('#p-name').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        registerPatient();
      }
    });
  }

  /**
   * Live lookup: as the desk types a mobile number, surface any patient that
   * already matches so the existing record can be selected instead of creating
   * a duplicate row for the same person.
   */
  async function lookupExistingPatients(rawQuery) {
    const notice = root.querySelector('#dup-notice');
    if (!notice) return;

    const key = digits(rawQuery);
    if (key.length < 4) {
      notice.classList.add('hidden');
      notice.innerHTML = '';
      return;
    }

    try {
      const rows = await Api.patients.search(rawQuery.trim(), 6);
      const matches = rows.filter((p) => {
        const mobile = digits(p.mobile);
        return mobile && (mobile.includes(key) || key.includes(mobile));
      });
      renderDuplicateNotice(matches);
    } catch (err) {
      notice.classList.add('hidden');
      notice.innerHTML = '';
    }
  }

  function renderDuplicateNotice(matches) {
    const notice = root.querySelector('#dup-notice');
    if (!notice) return;

    if (!matches.length) {
      notice.classList.add('hidden');
      notice.innerHTML = '';
      return;
    }

    notice.classList.remove('hidden');
    notice.innerHTML = `
      <p class="text-xs font-bold uppercase tracking-wide text-amber-800">
        Already on file &mdash; use the existing record instead of registering a duplicate
      </p>
      <div class="mt-2 space-y-1">
        ${matches
          .map(
            (p) => `
          <button type="button" data-dup-patient="${p.id}"
            class="flex w-full items-center justify-between gap-3 rounded-md border border-amber-200 bg-white px-3 py-2 text-left transition hover:bg-amber-100">
            <span class="min-w-0">
              <span class="block truncate text-sm font-semibold text-slate-800">${UI.escape(p.displayName)}</span>
              <span class="block text-xs text-slate-500">${UI.escape(p.mobile || 'no mobile')} &middot; MR ${UI.escape(p.mrNo)}${
                p.visitCount ? ` &middot; ${p.visitCount} visit(s)` : ''
              }${p.lastVisit ? ` &middot; last ${UI.date(p.lastVisit)}` : ''}</span>
            </span>
            <span class="shrink-0 text-[11px] font-bold text-amber-800">Use this record</span>
          </button>`
          )
          .join('')}
      </div>
      <p class="mt-2 text-[11px] text-amber-900">
        Different person? Ignore this and continue &mdash; a new patient record will be created.
      </p>`;

    notice.querySelectorAll('[data-dup-patient]').forEach((btn) => {
      btn.addEventListener('click', () => selectPatient(Number(btn.getAttribute('data-dup-patient'))));
    });
  }

  function showMrConflict(mrNo, message, duplicate) {
    UI.openModal({
      title: 'MR No. already in use',
      subtitle: 'No patient record was created.',
      size: 'sm',
      bodyHtml: `<p class="text-sm leading-relaxed text-slate-700">${UI.escape(
        message ||
          `MR No. ${mrNo} belongs to ${duplicate ? duplicate.displayName : 'another patient'}.`
      )}</p>
      <p class="mt-2 text-sm text-slate-700">${
        duplicate
          ? 'Use the existing record, or create a new patient with the next available MR No.'
          : 'Create a new patient with the next available MR No.'
      }</p>`,
      footerHtml: `
        ${
          duplicate
            ? '<button type="button" data-use-patient class="btn-secondary">Use existing patient</button>'
            : ''
        }
        <button type="button" data-create-new-mr class="btn-primary">Create New MR</button>`,
      onMount(modal) {
        const useButton = modal.$('[data-use-patient]');
        if (useButton) {
          useButton.addEventListener('click', async () => {
            modal.close();
            await selectPatient(duplicate.id);
          });
        }
        modal.$('[data-create-new-mr]').addEventListener('click', async () => {
          modal.close();
          root.querySelector('#p-mr').value = '';
          await registerPatient();
        });
      },
    });
  }

  async function registerPatient() {
    const fullName = root.querySelector('#p-name').value.trim();
    if (!fullName) {
      UI.toast('Please enter the patient\'s full name, or search for an existing patient above.', 'warning');
      return;
    }

    const mobile = root.querySelector('#p-mobile').value.trim();
    const mrNo = root.querySelector('#p-mr').value.trim();

    if (mrNo) {
      try {
        const matches = await Api.patients.search(mrNo, 10);
        const duplicate = matches.find((patient) => patient.mrNo === mrNo);
        if (duplicate) {
          showMrConflict(
            mrNo,
            `MR No. ${mrNo} belongs to ${duplicate.displayName}.`,
            duplicate
          );
          return;
        }
      } catch (err) {
        UI.toast(`Could not check whether this MR No. is already used: ${err.message}`, 'error', 8000);
        return;
      }
    }

    // Last line of defence: never silently duplicate a patient who is already
    // on file under the same mobile number.
    if (digits(mobile).length >= 4) {
      try {
        const rows = await Api.patients.search(mobile, 6);
        const existing = rows.find((p) => digits(p.mobile) === digits(mobile));
        if (existing) {
          const proceed = await UI.confirm({
            title: 'Patient already on file',
            message: `${existing.displayName} (MR No. ${existing.mrNo}) is already registered with mobile ${existing.mobile}. Create a separate new record anyway?`,
            confirmText: 'Create new record',
          });
          if (!proceed) {
            await selectPatient(existing.id);
            return;
          }
        }
      } catch (err) {
        UI.toast(`Could not check for an existing mobile record: ${err.message}`, 'warning', 7000);
      }
    }

    const button = root.querySelector('#btn-register');
    button.disabled = true;
    button.textContent = 'Saving...';

    try {
      const patient = await Api.patients.create({
        title: root.querySelector('#p-title').value,
        fullName,
        mrNo: mrNo || undefined,
        mobile,
        age: root.querySelector('#p-age').value.trim(),
        gender: root.querySelector('#p-gender').value,
      });
      setPatient(patient);
      UI.toast(`Patient registered with MR No. ${patient.mrNo}`, 'success');
      refreshNextMrNo();
    } catch (err) {
      if (err.status === 409 && err.details && err.details.field === 'mrNo') {
        showMrConflict(mrNo, err.message, null);
      } else {
        UI.toast(err.message, 'error', 7000);
      }
    } finally {
      button.disabled = false;
      button.textContent = 'Register & add to receipt';
    }
  }

  async function selectPatient(id) {
    try {
      const detail = await Api.patients.get(id);
      setPatient(detail.patient);
      if (detail.stats && detail.stats.visits) {
        UI.toast(
          `Returning patient ${detail.patient.displayName} - ${detail.stats.visits} previous visit(s).`,
          'info'
        );
      }
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  }

  /** Blank the new-patient form so an earlier patient's details never linger. */
  function clearNewPatientForm() {
    if (!root) return;
    const title = root.querySelector('#p-title');
    if (title) title.selectedIndex = 0;
    ['#p-name', '#p-mobile', '#p-age', '#p-gender', '#p-mr', '#patient-search'].forEach((selector) => {
      const field = root.querySelector(selector);
      if (field) field.value = '';
    });
    ['#dup-notice', '#patient-results'].forEach((selector) => {
      const note = root.querySelector(selector);
      if (note) {
        note.classList.add('hidden');
        note.innerHTML = '';
      }
    });
  }

  function setPatient(patient) {
    state.patient = patient;
    clearNewPatientForm();
    renderSelectedPatient();
  }

  function renderSelectedPatient() {
    if (!root) return;
    const statusBadge = root.querySelector('#patient-status');
    const pin = root.querySelector('#panel-patient-pin');
    const newForm = root.querySelector('#new-patient-form');
    const searchInput = root.querySelector('#patient-search');
    if (!pin || !newForm) return;

    if (state.patient) {
      const p = state.patient;
      if (statusBadge) {
        statusBadge.className = 'badge bg-emerald-100 text-emerald-800';
        statusBadge.textContent = `MR No. ${p.mrNo}`;
      }
      /* Compact sticky bar: this is the only patient info that stays
         visible while the desk scrolls down into the charge list. */
      pin.classList.remove('hidden');
      pin.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2 shadow">
          <p class="min-w-0 flex-1 text-xs text-emerald-900">
            <span class="text-sm font-bold">${UI.escape(p.displayName)}</span>
            &nbsp;&middot;&nbsp; MR No. <span class="font-mono font-bold">${UI.escape(p.mrNo)}</span>${
              p.mobile ? ` &middot; ${UI.escape(p.mobile)}` : ''
            }${p.age ? ` &middot; ${UI.escape(p.age)}` : ''}${
              p.gender ? ` &middot; ${UI.escape(p.gender)}` : ''
            }
          </p>
          <span class="flex shrink-0 flex-wrap items-center gap-2">
            ${
              App.isSuperAdmin()
                ? '<button type="button" id="edit-patient" class="btn-secondary">Edit patient</button>'
                : ''
            }
            <button type="button" id="change-patient" class="btn-secondary">Change patient</button>
          </span>
        </div>`;
      pin.querySelector('#change-patient').addEventListener('click', () => {
        state.patient = null;
        clearNewPatientForm();
        renderSelectedPatient();
        const nameField = root.querySelector('#p-name');
        if (nameField) nameField.focus();
      });
      const editBtn = pin.querySelector('#edit-patient');
      if (editBtn) {
        editBtn.addEventListener('click', () => {
          App.editPatient(p, (updated) => setPatient(updated));
        });
      }
      newForm.classList.add('hidden');
      if (searchInput) searchInput.value = '';
    } else {
      if (statusBadge) {
        statusBadge.className = 'badge bg-slate-100 text-slate-600';
        statusBadge.textContent = 'No patient selected';
      }
      pin.classList.add('hidden');
      pin.innerHTML = '';
      newForm.classList.remove('hidden');
    }
  }

  /* ------------------------------ charges -------------------------------- */

  function renderChargesPanel() {
    const container = root.querySelector('#panel-charges');
    if (!container) return;
    container.className = 'card';
    container.innerHTML = `
      <div class="card-header">
        <h2 class="card-title">Charges</h2>
        <div class="flex items-center gap-2">
          <span id="catalogue-count" class="text-xs text-slate-500"></span>
          <button type="button" id="btn-custom" class="btn-secondary">+ Custom charge</button>
        </div>
      </div>

      <div class="border-b border-slate-200 px-4 py-3">
        <div class="flex flex-wrap gap-2" id="category-tabs"></div>
        <div class="mt-3">
          <input
            id="service-search"
            type="text"
            class="field"
            autocomplete="off"
            placeholder="Search the price list (e.g. OCT, FFA, injection, SMILE, laser)"
          />
        </div>
        <div id="service-list" class="mt-3 max-h-72 overflow-y-auto rounded-md border border-slate-200"></div>
        <p id="vep-note" class="mt-2 hidden rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900"></p>
      </div>

      <div class="px-4 py-4">
        <div class="flex items-center justify-between pb-2">
          <h3 class="text-xs font-bold uppercase tracking-wide text-slate-500">Charge lines</h3>
          <button type="button" id="btn-clear-items" class="btn-ghost px-2 py-1 text-xs">Clear all</button>
        </div>
        <div class="overflow-x-auto rounded-md border border-slate-200">
          <table class="table-base">
            <thead>
              <tr>
                <th class="w-[46%]">Description</th>
                <th class="w-[12%] text-center">Qty</th>
                <th class="w-[18%] text-right">Rate</th>
                <th class="w-[18%] text-right">Amount</th>
                <th class="w-[6%]"></th>
              </tr>
            </thead>
            <tbody id="items-body"></tbody>
          </table>
        </div>
      </div>`;

    renderCategoryTabs();
    renderServiceList();
    renderItems();
    renderVepNote();

    root.querySelector('#service-search').addEventListener(
      'input',
      UI.debounce((e) => {
        state.search = e.target.value;
        renderServiceList();
      }, 150)
    );

    root.querySelector('#btn-custom').addEventListener('click', () => {
      if (!canAddChargeCategory('Custom')) {
        UI.toast('Special Diagnostic Test and procedure charges need separate receipts unless a Visit Charges line is included.', 'warning', 8000);
        return;
      }
      state.items.push(recalcItem(makeItem(null)));
      renderItems();
      renderTotals();
      const inputs = root.querySelectorAll('#items-body [data-field="description"]');
      if (inputs.length) inputs[inputs.length - 1].focus();
    });

    root.querySelector('#btn-clear-items').addEventListener('click', async () => {
      if (!state.items.length) return;
      const yes = await UI.confirm({
        title: 'Clear charge lines',
        message: 'Remove every line from this receipt?',
        confirmText: 'Clear',
        danger: true,
      });
      if (!yes) return;
      state.items = [];
      renderItems();
      renderTotals();
    });
  }

  function renderCategoryTabs() {
    const tabs = root.querySelector('#category-tabs');
    if (!tabs) return;
    const all = ['All', ...categories()];
    tabs.innerHTML = all
      .map(
        (c) =>
          `<button type="button" data-cat="${UI.escape(c)}" class="tab-chip ${
            state.category === c ? 'is-active' : ''
          }">${UI.escape(c === 'All' ? 'All charges' : c)}</button>`
      )
      .join('');
    tabs.querySelectorAll('[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.category = btn.getAttribute('data-cat');
        renderCategoryTabs();
        renderServiceList();
      });
    });
  }

  function renderServiceList() {
    const list = root.querySelector('#service-list');
    if (!list) return;
    const rows = filteredServices();
    const countEl = root.querySelector('#catalogue-count');
    if (countEl) countEl.textContent = `${rows.length} charge(s) shown`;

    if (!rows.length) {
      list.innerHTML = `<p class="px-3 py-6 text-center text-sm text-slate-500">No charge matches that search.</p>`;
      return;
    }

    list.innerHTML = rows
      .map(
        (s) => `
        <button type="button" data-service="${s.id}"
          class="flex w-full items-center justify-between gap-3 border-b border-slate-100 px-3 py-2 text-left transition last:border-b-0 hover:bg-brand-50">
          <span class="min-w-0">
            <span class="block text-sm font-medium text-slate-800">${UI.escape(s.name)}</span>
            <span class="block text-[11px] text-slate-400">${UI.escape(s.category)}</span>
          </span>
          <span class="shrink-0 text-right">
            ${
              s.priceType === 'manual'
                ? '<span class="badge bg-amber-100 text-amber-800">Manual</span>'
                : `<span class="block text-sm font-bold tabular-nums text-slate-700">${UI.money(s.price)}</span>`
            }
          </span>
        </button>`
      )
      .join('');

    list.querySelectorAll('[data-service]').forEach((btn) => {
      btn.addEventListener('click', () => addService(Number(btn.getAttribute('data-service'))));
    });
  }

  function addService(serviceId) {
    const service = activeServices().find((s) => s.id === serviceId);
    if (!service) return;
    if (!canAddChargeCategory(service.category)) {
      UI.toast('Special Diagnostic Test and procedure charges need separate receipts unless a Visit Charges line is included.', 'warning', 8000);
      return;
    }

    if (service.requiresCode && !state.items.some((i) => i.serviceCode === service.requiresCode)) {
      const parent = activeServices().find((s) => s.code === service.requiresCode);
      UI.toast(
        `${service.name} cannot be billed on its own. Add "${parent ? parent.name : service.requiresCode}" first, then add this.`,
        'warning',
        8000
      );
      return;
    }

    state.items.push(recalcItem(makeItem(service)));
    renderItems();
    renderTotals();
    renderVepNote();

    if (service.priceType === 'manual' && !state.postOp) {
      UI.toast(`"${service.name}" is a manual charge - type the amount charged in the Rate column.`, 'info', 6000);
    }

    const search = root.querySelector('#service-search');
    if (search) search.value = '';
    state.search = '';
    renderServiceList();
  }

  function renderVepNote() {
    const note = root.querySelector('#vep-note');
    if (!note) return;
    const vepService = activeServices().find((s) => s.code === 'VEP');
    if (vepService && !hasErg()) {
      note.innerHTML =
        'Rule: <span class="font-bold">VEP</span> can only be added together with the <span class="font-bold">ERG Package</span> &mdash; it cannot be done or billed alone.';
      note.classList.remove('hidden');
    } else {
      note.classList.add('hidden');
    }
  }

  function renderItems() {
    const body = root.querySelector('#items-body');
    if (!body) return;

    if (!state.items.length) {
      body.innerHTML = `<tr><td colspan="5" class="px-3 py-10 text-center text-sm text-slate-500">
        No charges yet. Pick a procedure from the list above, or use <span class="font-semibold">+ Custom charge</span>.
      </td></tr>`;
      return;
    }

    body.innerHTML = state.items
      .map(
        (item, index) => `
        <tr data-index="${index}">
          <td>
            <input data-field="description" class="field" value="${UI.escape(item.description)}"
              placeholder="Description${item.category ? ` (${UI.escape(item.category)})` : ''}" />
          </td>
          <td>
            <input data-field="qty" type="number" min="1" step="1" class="field text-center tabular-nums"
              value="${item.qty}" />
          </td>
          <td>
            <input data-field="unitPrice" type="number" min="0" step="1" class="field text-right tabular-nums"
              value="${state.postOp ? 0 : item.unitPrice}" ${state.postOp ? 'disabled' : ''} />
          </td>
          <td class="text-right text-sm font-bold tabular-nums text-slate-800">${UI.money(state.postOp ? 0 : item.amount)}</td>
          <td class="text-center">
            <button type="button" data-remove="${index}"
              class="rounded p-1 text-lg leading-none text-red-500 transition hover:bg-red-50 hover:text-red-700"
              title="Remove this line">&times;</button>
          </td>
        </tr>`
      )
      .join('');

    body.querySelectorAll('tr[data-index]').forEach((tr) => {
      const index = Number(tr.getAttribute('data-index'));
      tr.querySelector('[data-field="description"]').addEventListener('input', (e) => {
        state.items[index].description = e.target.value;
      });
      tr.querySelector('[data-field="qty"]').addEventListener('input', (e) => {
        state.items[index].qty = Math.max(Number(e.target.value || 0), 0);
        recalcItem(state.items[index]);
        e.target.closest('tr').children[3].textContent = UI.money(state.items[index].amount);
        renderTotals();
      });
      tr.querySelector('[data-field="unitPrice"]').addEventListener('input', (e) => {
        state.items[index].unitPrice = Math.max(Number(e.target.value || 0), 0);
        recalcItem(state.items[index]);
        e.target.closest('tr').children[3].textContent = UI.money(state.items[index].amount);
        renderTotals();
      });
      tr.querySelector('[data-remove]').addEventListener('click', () => {
        state.items.splice(index, 1);
        if (state.postOp && !state.items.length) {
          state.items.push({
            serviceId: null,
            serviceCode: null,
            postOpDefault: true,
            category: 'Visit Charges',
            description: 'Post-operative follow-up (no charge)',
            qty: 1,
            unitPrice: 0,
            amount: 0,
          });
        }
        renderItems();
        renderTotals();
        renderVepNote();
      });
    });
  }

  /* ---------------------------- internal + totals ------------------------ */

  function renderInternalPanel() {
    const container = root.querySelector('#panel-internal');
    const doctors = App.state.doctors || [];

    container.innerHTML = `
      <div class="card-header">
        <h2 class="card-title">Internal billing details</h2>
        <span class="badge bg-slate-100 text-slate-600">Not printed</span>
      </div>
      <div class="space-y-3 px-4 py-4">
        <div>
          <label class="field-label" for="f-doctor">Doctor name (referring / treating) <span class="text-red-600">*</span></label>
          <select id="f-doctor" class="field">
            <option value="">Select a doctor</option>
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
        <button type="button" id="f-post-op" class="${state.postOp ? 'btn-primary' : 'btn-secondary'} w-full"
          ${state.editReceiptId ? 'disabled' : ''}>
          ${state.postOp ? 'POST-OP · NO CHARGE (selected)' : 'POST-OP · Mark as no-charge visit'}
        </button>
        <button type="button" id="f-appointment" class="${state.appointmentStatus === 'unbooked' ? 'btn-primary' : 'btn-secondary'} w-full">
          ${state.appointmentStatus === 'unbooked' ? 'UNBOOKED / WALK-IN (selected)' : 'Booked appointment · click for unbooked'}
        </button>
        <div>
          <label class="field-label" for="f-discount">Discount (PKR)</label>
          <input id="f-discount" type="number" min="0" step="1" class="field text-right tabular-nums"
            ${state.postOp ? 'disabled' : ''}
            value="${UI.escape(state.discount)}" placeholder="0" />
        </div>
        <div>
          <label class="field-label" for="f-notes">Notes</label>
          <textarea id="f-notes" rows="3" class="field" placeholder="Anything the clinic should remember about this visit">${UI.escape(
            state.notes
          )}</textarea>
        </div>
        <p class="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-500">
          Doctor and discount are saved with the receipt for reporting and the
          daily closing report; a discount also shows on the printed receipt
          and the downloaded PDF. The payment method is configured in the Payment
          Method section on the receipt totals card — you can split payment across
          Cash, Card and Online. POST-OP receipts remain in the standard RS sequence,
          are recorded at zero charge, and appear separately in the dashboard.
        </p>
      </div>`;

    container.querySelector('#f-doctor').addEventListener('change', (e) => {
      state.doctorId = e.target.value;
      renderTotals();
    });
    container.querySelector('#f-post-op').addEventListener('click', () => {
      state.postOp = !state.postOp;
      if (state.postOp) {
        state.discount = '';
        state.paid = '';
        state.paidTouched = false;
        state.paymentSplits = [];
        if (!state.items.length) {
          state.items.push({
            serviceId: null,
            serviceCode: null,
            postOpDefault: true,
            category: 'Visit Charges',
            description: 'Post-operative follow-up (no charge)',
            qty: 1,
            unitPrice: 0,
            amount: 0,
          });
        }
      } else {
        state.items = state.items.filter((item) => !item.postOpDefault);
      }
      renderItems();
      renderInternalPanel();
      renderTotals();
    });
    container.querySelector('#f-appointment').addEventListener('click', () => {
      state.appointmentStatus = state.appointmentStatus === 'booked' ? 'unbooked' : 'booked';
      renderInternalPanel();
    });
    container.querySelector('#f-discount').addEventListener('input', (e) => {
      state.discount = e.target.value;
      if (Number(state.discount || 0) > subtotal()) {
        e.target.classList.add('border-red-400');
      } else {
        e.target.classList.remove('border-red-400');
      }
      renderTotals();
    });
    container.querySelector('#f-notes').addEventListener('input', (e) => {
      state.notes = e.target.value;
    });
  }

  function renderTotals() {
    const container = root.querySelector('#panel-totals');
    if (!container) return;

    const sub = subtotal();
    const disc = discountValue();
    const tot = total();
    const paid = paidValue();
    const bal = balanceValue();
    const editing = !!state.editReceiptId;
    const modes = paymentModes();

    const usedModes = (state.paymentSplits || []).map((s) => s.mode);
    const availableModes = modes.filter((m) => !usedModes.includes(m));
    const hasSplits = state.paymentSplits && state.paymentSplits.length > 0;

    // SVG icons for each mode (inline, no emoji)
    const modeIcon = {
      Cash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M6 12h.01M18 12h.01"/></svg>`,
      Card: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/><path d="M6 15h4"/></svg>`,
      Online: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>`,
    };

    const modeMeta = {
      Cash:   { key: 'cash',   label: 'Cash',   color: '#059669' },
      Card:   { key: 'card',   label: 'Card',   color: '#2f6fb5' },
      Online: { key: 'online', label: 'Online', color: '#7c3aed' },
    };

    // Balance state
    const balZero = bal === 0;
    const balOver = bal < 0; // overpaid

    container.innerHTML = `
      <div class="card-header">
        <h2 class="card-title">${editing ? 'Update receipt' : 'Receipt total'}</h2>
        <span class="badge bg-brand-100 text-brand-800">${state.items.length} line(s)</span>
      </div>
      <div class="pt-totals">

        <!-- ── Summary rows ── -->
        <div class="pt-summary">
          <div class="pt-row">
            <span class="pt-row__label">Sub-total</span>
            <span class="pt-row__value">${UI.money(sub)}</span>
          </div>
          <div class="pt-row">
            <span class="pt-row__label">Discount</span>
            <span class="pt-row__value">${UI.moneyOrNil(disc)}</span>
          </div>
          <div class="pt-row pt-row--total">
            <span class="pt-row__label">TOTAL</span>
            <span class="pt-row__total-value">${state.postOp ? 'Nil' : UI.money(tot)}</span>
          </div>
        </div>

        <!-- ── Payment method widget ── -->
        <div class="pmw ${state.postOp ? 'pmw--disabled' : ''}" id="payment-widget">

          <!-- Header -->
          <div class="pmw__head">
            <div class="pmw__head-left">
              <span class="pmw__head-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/></svg>
              </span>
              <span class="pmw__head-title">Payment Method</span>
            </div>
            ${hasSplits
              ? `<span class="pmw__split-badge">Split</span>`
              : `<span class="pmw__single-badge">Single</span>`
            }
          </div>

          <!-- Mode selector pills (only shown when no splits yet, or still have available modes) -->
          ${!state.postOp && availableModes.length > 0 ? `
            <div class="pmw__pill-row">
              ${availableModes.map((m) => `
                <button type="button" class="pmw__pill pmw__pill--${(modeMeta[m]||{}).key||'cash'}" data-add-mode="${UI.escape(m)}">
                  <span class="pmw__pill-icon">${modeIcon[m] || ''}</span>
                  <span class="pmw__pill-label">${UI.escape(m)}</span>
                  <span class="pmw__pill-plus">+</span>
                </button>
              `).join('')}
            </div>
          ` : ''}

          <!-- Amount input row for adding (shown when a pill is "active") -->
          <div class="pmw__entry" id="pmw-entry" style="display:none">
            <div class="pmw__entry-mode" id="pmw-entry-mode-label"></div>
            <div class="pmw__entry-field">
              <span class="pmw__entry-prefix">Rs.</span>
              <input
                type="number"
                id="pmw-entry-input"
                class="pmw__entry-input"
                min="0"
                step="1"
                placeholder="0"
                autocomplete="off"
                aria-label="Enter amount"
              />
            </div>
            <button type="button" class="pmw__entry-confirm" id="pmw-entry-confirm" aria-label="Confirm amount">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
            </button>
            <button type="button" class="pmw__entry-cancel" id="pmw-entry-cancel" aria-label="Cancel">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>

          <!-- Active split rows -->
          ${hasSplits ? `
            <div class="pmw__splits" id="pmw-splits">
              ${state.paymentSplits.map((split, idx) => `
                <div class="pmw__split-row pmw__split-row--${(modeMeta[split.mode]||{}).key||'cash'}" data-split-idx="${idx}">
                  <span class="pmw__split-icon">${modeIcon[split.mode] || ''}</span>
                  <span class="pmw__split-name">${UI.escape(split.mode)}</span>
                  <div class="pmw__split-amount-wrap">
                    <span class="pmw__split-currency">Rs.</span>
                    <input
                      type="number"
                      class="pmw__split-input"
                      data-split-amount="${idx}"
                      value="${split.amount || ''}"
                      min="0"
                      step="1"
                      placeholder="0"
                      ${state.postOp ? 'disabled' : ''}
                      aria-label="${UI.escape(split.mode)} amount"
                    />
                  </div>
                  <div class="pmw__split-bar-wrap">
                    <div class="pmw__split-bar" style="width:${tot > 0 ? Math.min(100, Math.round(Number(split.amount||0)/tot*100)) : 0}%"></div>
                  </div>
                  ${!state.postOp ? `
                    <button type="button" class="pmw__split-remove" data-split-remove="${idx}" aria-label="Remove ${UI.escape(split.mode)}">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                    </button>
                  ` : ''}
                </div>
              `).join('')}
            </div>

            ${!state.postOp ? `
              <button type="button" class="pmw__reset-btn" id="btn-clear-splits">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 .49-3.5"/></svg>
                Reset to single payment
              </button>
            ` : ''}
          ` : `
            <div class="pmw__single-state">
              <span class="pmw__single-icon pmw__single-icon--${(modeMeta[state.paymentMode]||{}).key||'cash'}">${modeIcon[state.paymentMode] || modeIcon.Cash}</span>
              <div class="pmw__single-text">
                <span class="pmw__single-mode">${UI.escape(state.paymentMode)}</span>
                <span class="pmw__single-sub">Full amount · tap a method above to split</span>
              </div>
              <span class="pmw__single-amount">${state.postOp ? 'Nil' : UI.money(tot)}</span>
            </div>
          `}
        </div>

        <!-- ── Paid / Balance strip ── -->
        <div class="pt-footer">
          <div class="pt-footer__col">
            <span class="pt-footer__label">Total Paid</span>
            <span class="pt-footer__paid ${hasSplits ? 'pt-footer__paid--split' : ''}">${state.postOp ? 'Nil' : UI.money(paid)}</span>
            ${hasSplits ? `<span class="pt-footer__modes">${usedModes.join(' + ')}</span>` : ''}
          </div>
          <div class="pt-footer__divider"></div>
          <div class="pt-footer__col pt-footer__col--right">
            <span class="pt-footer__label">Balance</span>
            <span class="pt-footer__balance ${balZero ? 'pt-footer__balance--zero' : balOver ? 'pt-footer__balance--over' : 'pt-footer__balance--due'}">${UI.moneyOrNil(bal)}</span>
          </div>
        </div>

        <!-- ── Action buttons ── -->
        <div class="pt-actions">
          <button type="button" id="btn-save-print" class="pt-btn-primary">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
            ${editing ? 'Save &amp; Reprint' : 'Save &amp; Print'}
          </button>
          <button type="button" id="btn-save" class="pt-btn-secondary">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
            Save only
          </button>
          <button type="button" id="btn-reset" class="pt-btn-ghost">Clear form</button>
        </div>
        <p class="pt-hint">${UI.escape(receiptSeriesHint())}</p>
      </div>`;

    // ── Pill click: open entry panel for that mode ──
    let activePillMode = null;
    container.querySelectorAll('[data-add-mode]').forEach((pill) => {
      pill.addEventListener('click', () => {
        activePillMode = pill.getAttribute('data-add-mode');
        // Mark pill as active
        container.querySelectorAll('[data-add-mode]').forEach((p) => p.classList.remove('pmw__pill--active'));
        pill.classList.add('pmw__pill--active');
        // Show entry panel
        const entry = container.querySelector('#pmw-entry');
        const label = container.querySelector('#pmw-entry-mode-label');
        const input = container.querySelector('#pmw-entry-input');
        if (entry) entry.style.display = 'flex';
        if (label) {
          const meta = modeMeta[activePillMode] || {};
          label.innerHTML = `<span class="pmw__entry-mode-dot" style="background:${meta.color||'#2f6fb5'}"></span>${UI.escape(activePillMode)}`;
        }
        // Pre-fill with remaining (total minus existing splits)
        if (input) {
          const alreadyAllocated = (state.paymentSplits || []).reduce((s, sp) => s + Number(sp.amount || 0), 0);
          const remaining = Math.max(0, tot - alreadyAllocated);
          input.value = remaining > 0 ? remaining : '';
          input.focus();
          input.select();
        }
      });
    });

    // ── Entry confirm ──
    const confirmBtn = container.querySelector('#pmw-entry-confirm');
    if (confirmBtn) {
      confirmBtn.addEventListener('click', () => {
        const input = container.querySelector('#pmw-entry-input');
        const amount = Number((input ? input.value : '') || 0);
        if (!activePillMode) return;
        state.paymentSplits.push({ mode: activePillMode, amount });
        state.paymentMode = state.paymentSplits.map((s) => s.mode).join('+');
        activePillMode = null;
        renderTotals();
        // Focus last split input
        const inputs = root.querySelectorAll('[data-split-amount]');
        if (inputs.length) inputs[inputs.length - 1].focus();
      });
    }

    // ── Entry cancel ──
    const cancelBtn = container.querySelector('#pmw-entry-cancel');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => {
        activePillMode = null;
        container.querySelectorAll('[data-add-mode]').forEach((p) => p.classList.remove('pmw__pill--active'));
        const entry = container.querySelector('#pmw-entry');
        if (entry) entry.style.display = 'none';
      });
    }

    // ── Entry input: Enter confirms, Escape cancels ──
    const entryInput = container.querySelector('#pmw-entry-input');
    if (entryInput) {
      entryInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); if (confirmBtn) confirmBtn.click(); }
        if (e.key === 'Escape') { e.preventDefault(); if (cancelBtn) cancelBtn.click(); }
      });
    }

    // ── Split amount inputs (live update) ──
    container.querySelectorAll('[data-split-amount]').forEach((input) => {
      input.addEventListener('input', (e) => {
        const idx = Number(e.target.getAttribute('data-split-amount'));
        state.paymentSplits[idx].amount = Number(e.target.value || 0);
        _updateTotalsDisplay(container, tot);
        // Update progress bar
        const row = e.target.closest('[data-split-idx]');
        if (row) {
          const bar = row.querySelector('.pmw__split-bar');
          if (bar) bar.style.width = tot > 0 ? Math.min(100, Math.round(state.paymentSplits[idx].amount / tot * 100)) + '%' : '0%';
        }
      });
    });

    // ── Split remove buttons ──
    container.querySelectorAll('[data-split-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-split-remove'));
        state.paymentSplits.splice(idx, 1);
        if (state.paymentSplits.length === 1) state.paymentMode = state.paymentSplits[0].mode;
        if (state.paymentSplits.length === 0) state.paymentMode = 'Cash';
        renderTotals();
      });
    });

    // ── Reset splits ──
    const clearBtn = container.querySelector('#btn-clear-splits');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        state.paymentSplits = [];
        state.paymentMode = 'Cash';
        state.paid = '';
        state.paidTouched = false;
        renderTotals();
      });
    }

    container.querySelector('#btn-save-print').addEventListener('click', () => save(true));
    container.querySelector('#btn-save').addEventListener('click', () => save(false));
    container.querySelector('#btn-reset').addEventListener('click', async () => {
      const yes = await UI.confirm({
        title: 'Clear the form',
        message: 'Discard everything entered on this screen?',
        confirmText: 'Clear form',
        danger: true,
      });
      if (!yes) return;
      resetForm();
      renderAll();
    });
  }

  /** Update only the balance / paid display portion without re-rendering the full widget. */
  function _updateTotalsDisplay(container, tot) {
    const paid = paidValue();
    const bal = balanceValue();
    const paidDisp = container.querySelector('.pt-footer__paid');
    if (paidDisp) paidDisp.textContent = UI.money(paid);
    const balDisp = container.querySelector('.pt-footer__balance');
    if (balDisp) {
      balDisp.textContent = UI.moneyOrNil(bal);
      balDisp.className = `pt-footer__balance ${bal === 0 ? 'pt-footer__balance--zero' : bal < 0 ? 'pt-footer__balance--over' : 'pt-footer__balance--due'}`;
    }
  }

  /* --------------------------------- save -------------------------------- */

  function validate() {
    if (!state.patient) {
      UI.toast('Select or register a patient first.', 'warning');
      return false;
    }
    if (!state.doctorId) {
      UI.toast('Select the doctor for this receipt.', 'warning');
      return false;
    }
    if (!state.items.length) {
      UI.toast('Add at least one charge to the receipt.', 'warning');
      return false;
    }
    const blank = state.items.findIndex((i) => !String(i.description || '').trim());
    if (blank >= 0) {
      UI.toast(`Line ${blank + 1} needs a description.`, 'warning');
      return false;
    }
    const zero = !state.postOp && state.items.find(
      (i) => !(Number(i.unitPrice) > 0) && i.serviceId && activeServices().some((s) => s.id === i.serviceId && s.priceType === 'manual')
    );
    if (zero) {
      UI.toast(`Type the amount charged for "${zero.description}".`, 'warning');
      return false;
    }
    if (discountValue() > subtotal()) {
      UI.toast('The discount cannot be greater than the sub-total.', 'warning');
      return false;
    }
    if (state.paymentSplits && state.paymentSplits.length > 0) {
      const splitSum = paidValue();
      if (splitSum > total() + 0.009) {
        UI.toast('The split payment amounts add up to more than the receipt total.', 'warning');
        return false;
      }
    }
    if (state.items.some((i) => i.serviceCode === 'VEP') && !hasErg()) {
      UI.toast('VEP can only be billed together with the ERG Package.', 'warning', 8000);
      return false;
    }
    if (selectedReceiptSeries() === 'mixed') {
      UI.toast('Special Diagnostic Test and procedure charges need separate receipts unless a Visit Charges line is included.', 'warning', 8000);
      return false;
    }
    return true;
  }

  function payload() {
    const hasSplits = state.paymentSplits && state.paymentSplits.length > 1;
    const paidAmt = state.postOp ? 0 : (state.paidTouched && !hasSplits ? Number(state.paid || 0) : paidValue());
    return {
      patientId: state.patient.id,
      receiptDate: root.querySelector('#p-date') ? root.querySelector('#p-date').value : UI.todayIso(),
      doctorId: state.doctorId ? Number(state.doctorId) : null,
      paymentMode: state.paymentSplits && state.paymentSplits.length > 0
        ? state.paymentSplits.map((s) => s.mode).join('+')
        : state.paymentMode,
      paymentBreakdown: hasSplits ? state.paymentSplits.map((s) => ({ mode: s.mode, amount: Number(s.amount || 0) })) : null,
      postOp: state.postOp,
      appointmentStatus: state.appointmentStatus,
      discount: state.postOp ? 0 : Number(state.discount || 0),
      paid: state.postOp ? 0 : paidAmt,
      notes: state.notes,
      items: state.items.map((i) => ({
        serviceId: i.serviceId,
        description: i.description,
        category: i.category,
        qty: Number(i.qty || 1),
        unitPrice: Number(i.unitPrice || 0),
      })),
    };
  }

  async function save(andPrint) {
    if (state.saving || !validate()) return;
    state.saving = true;

    const buttons = root.querySelectorAll('#btn-save-print, #btn-save');
    buttons.forEach((b) => {
      b.disabled = true;
    });

    try {
      let receipt;
      if (state.editReceiptId) {
        receipt = await Api.receipts.update(state.editReceiptId, payload());
        UI.toast(`Receipt S.No. ${receipt.sno} updated.`, 'success');
      } else {
        receipt = await Api.receipts.create(payload());
        UI.toast(`Receipt S.No. ${receipt.sno} saved for ${receipt.patient.displayName}.`, 'success');
      }

      if (andPrint) {
        try {
          const printed = await App.printReceipt(receipt.id);
          if (printed.isDuplicate) {
            UI.toast(`Re-print: S.No. ${receipt.sno} is now marked DUPLICATE.`, 'warning', 6000);
          }
        } catch (err) {
          UI.toast(`Saved, but the print view could not be opened: ${err.message}`, 'warning', 8000);
        }
      }

      resetForm();
      renderAll();
      App.go('records');
    } catch (err) {
      UI.toast(err.message, 'error', 9000);
    } finally {
      state.saving = false;
      buttons.forEach((b) => {
        b.disabled = false;
      });
    }
  }

  /* -------------------------------- loader ------------------------------- */

  function resetForm() {
    state.patient = null;
    state.items = [];
    state.date = UI.todayIso();
    state.doctorId = '';
    state.paymentMode = 'Cash';
    state.paymentSplits = [];
    state.postOp = false;
    state.appointmentStatus = 'booked';
    state.discount = '';
    state.paid = '';
    state.paidTouched = false;
    state.notes = '';
    state.category = 'All';
    state.search = '';
    state.editReceiptId = null;
  }

  function renderAll() {
    if (!root) return;
    root.innerHTML = shell();
    renderEditBanner();
    renderPatientPanel();
    renderChargesPanel();
    renderInternalPanel();
    renderTotals();
  }

  async function loadForEdit(receiptId) {
    const receipt = await Api.receipts.get(receiptId);
    state.patient = {
      id: receipt.patient.id,
      mrNo: receipt.patient.mrNo,
      title: receipt.patient.title,
      fullName: receipt.patient.fullName,
      displayName: receipt.patient.displayName,
      mobile: receipt.patient.mobile,
      age: receipt.patient.age,
      gender: receipt.patient.gender,
    };
    state.items = receipt.items.map((i) =>
      recalcItem({
        serviceId: i.serviceId,
        serviceCode: null,
        category: i.category,
        description: i.description,
        qty: i.qty,
        unitPrice: i.unitPrice,
        amount: i.amount,
      })
    );
    const services = activeServices();
    state.items.forEach((item) => {
      const svc = services.find((s) => s.id === item.serviceId);
      if (svc) {
        item.serviceCode = svc.code;
        item.category = item.category || svc.category;
        item.requiresHint = svc.requiresHint;
      }
    });
    state.date = receipt.date;
    state.doctorId = receipt.doctor ? receipt.doctor.id : '';
    state.paymentMode = receipt.paymentMode;
    state.paymentSplits = Array.isArray(receipt.paymentBreakdown) && receipt.paymentBreakdown.length > 1
      ? receipt.paymentBreakdown.map((e) => ({ mode: e.mode, amount: Number(e.amount || 0) }))
      : [];
    state.postOp = !!receipt.postOp;
    state.appointmentStatus = receipt.appointmentStatus || 'booked';
    state.discount = String(receipt.discount || '');
    state.paid = String(receipt.paid || '');
    state.paidTouched = true;
    state.notes = receipt.notes || '';
    state.editReceiptId = receipt.id;
  }

  async function render(container) {
    root = container;
    await Promise.all([App.loadServices(), App.loadDoctors()]);

    const editId = App.state.billingEditId;
    App.state.billingEditId = null;
    const presetPatientId = App.state.billingPresetPatientId;
    App.state.billingPresetPatientId = null;

    resetForm();
    if (editId) {
      try {
        await loadForEdit(editId);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }

    renderAll();

    if (!state.editReceiptId && presetPatientId) {
      await selectPatient(presetPatientId);
    }

    if (!state.editReceiptId && !state.patient) {
      const nameField = root.querySelector('#p-name');
      if (nameField) nameField.focus();
    }
  }

  return { render, loadForEdit };
})();

