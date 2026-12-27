'use strict';

/**
 * Application shell: session bootstrap, navigation, routing and shared caches.
 */

const App = (() => {
  const THEME_KEY = 'retina-hmis-theme';
  const state = {
    user: null,
    meta: null,
    services: null,
    doctors: null,
    routes: [
      { key: 'billing', label: 'New Receipt', admin: false },
      { key: 'records', label: 'Receipts', admin: false },
      { key: 'dashboard', label: 'Dashboard', admin: false },
      { key: 'expenses', label: 'Expenses', admin: false },
      { key: 'master', label: 'Charges & Doctors', admin: true },
      { key: 'staff', label: 'Staff', admin: true, dev: true },
      { key: 'audit', label: 'Audit Log', admin: true },
    ],
  };

  const viewRoot = () => document.getElementById('view-root');

  function applyTheme(theme) {
    const isDark = theme === 'dark';
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
    const button = document.getElementById('btn-theme');
    if (!button) return;
    button.setAttribute('aria-pressed', String(isDark));
    button.setAttribute('aria-label', `Switch to ${isDark ? 'light' : 'dark'} mode`);
    button.title = `Switch to ${isDark ? 'light' : 'dark'} mode`;
    document.getElementById('theme-icon').textContent = isDark ? '☀' : '☾';
    document.getElementById('theme-label').textContent = isDark ? 'Day mode' : 'Night mode';
  }

  function initializeTheme() {
    let theme = 'light';
    try {
      if (localStorage.getItem(THEME_KEY) === 'dark') theme = 'dark';
    } catch (err) {
      // Browser storage may be disabled; the in-memory theme still works.
    }
    applyTheme(theme);
  }

  function toggleTheme() {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch (err) {
      UI.toast('Theme changed for this session, but the browser could not save your preference.', 'warning');
    }
  }

  /* ------------------------------ session -------------------------------- */

  function isDeveloper() {
    return !!(state.user && state.user.role === 'developer');
  }

  function isSuperAdmin() {
    return !!(state.user && (state.user.role === 'super_admin' || state.user.role === 'developer'));
  }

  function canEdit() {
    return isSuperAdmin();
  }

  function canDelete() {
    return isSuperAdmin();
  }

  async function boot() {
    initializeTheme();
    Api.setUnauthorizedHandler(() => {
      // The session ended (expired, or the account signed in on another PC).
      // Leave a short note for the sign-in screen, then send the user back.
      try {
        sessionStorage.setItem(
          'hmis_notice',
          'Your session has ended. If your account was signed in on another computer, that is why.'
        );
      } catch (err) {
        /* private mode - the message is optional */
      }
      window.location.replace('/login');
    });

    try {
      state.user = await Api.auth.me();
    } catch (err) {
      window.location.replace('/login');
      return;
    }

    renderUser();
    applyRoleVisibility();

    document.getElementById('today-badge').textContent = `Today: ${UI.date(UI.todayIso())}`;

    try {
      state.meta = await Api.meta();
    } catch (err) {
      state.meta = {
        clinic: {},
        titles: ['Mr.', 'Ms.', 'Mrs.', 'Master', 'Baby'],
        genders: ['Male', 'Female', 'Other'],
        paymentModes: ['Cash', 'Card', 'Online'],
        expenseCategories: ['Miscellaneous'],
        today: UI.todayIso(),
      };
      UI.toast(err.message, 'error', 8000);
    }

    buildMobileNav();
    bindChrome();
    await checkDatabase();
    if (state.user.mustChangePassword) {
      openChangePassword(true);
      return;
    }
    window.addEventListener('hashchange', route);
    route();
  }

  async function checkDatabase() {
    try {
      const res = await fetch('/api/health', { credentials: 'same-origin' });
      const json = await res.json();
      if (!json.ok) {
        UI.toast(
          'The MySQL database is not reachable. Nothing can be saved until it is back online.',
          'error',
          12000
        );
      }
    } catch (err) {
      /* health check is advisory only */
    }
  }

  function renderUser() {
    document.getElementById('user-name').textContent = state.user.fullName || state.user.username;
    document.getElementById('user-role').textContent = isDeveloper()
      ? 'Developer (owner)'
      : isSuperAdmin()
        ? 'Super Admin'
        : 'Receptionist (create / view / print)';
  }

  function applyRoleVisibility() {
    const admin = isSuperAdmin();
    const dev = isDeveloper();
    document.querySelectorAll('[data-admin-only]').forEach((el) => {
      el.classList.toggle('hidden', !admin);
      if (admin) el.classList.add('contents');
    });
    document.querySelectorAll('[data-admin-action]').forEach((el) => {
      el.classList.toggle('hidden', !admin);
    });
    document.querySelectorAll('[data-dev-only]').forEach((el) => {
      el.classList.toggle('hidden', !dev);
      if (dev) el.classList.add('contents');
    });
  }

  /* ------------------------------ navigation ----------------------------- */

  function buildMobileNav() {
    const container = document.getElementById('mobile-nav');
    if (!container) return;
    container.innerHTML = state.routes
      .filter((r) => (!r.admin || isSuperAdmin()) && (!r.dev || isDeveloper()))
      .map(
        (r) =>
          `<a href="#/${r.key}" data-route="${r.key}" class="tab-chip">${UI.escape(r.label)}</a>`
      )
      .join('');
  }

  function currentRoute() {
    const hash = (window.location.hash || '#/billing').replace(/^#\/?/, '');
    const key = hash.split('?')[0] || 'billing';
    const found = state.routes.find((r) => r.key === key);
    if (!found) return 'billing';
    if (found.dev && !isDeveloper()) {
      UI.toast('That section is available to the system developer only.', 'warning');
      return 'billing';
    }
    if (found.admin && !isSuperAdmin()) {
      UI.toast('That section is available to Super Admins only.', 'warning');
      return 'billing';
    }
    return key;
  }

  async function route() {
    const key = currentRoute();
    if (`#/${key}` !== window.location.hash) {
      window.location.hash = `#/${key}`;
      return; // hashchange will re-enter route()
    }

    document.querySelectorAll('.nav-link, [data-route].tab-chip').forEach((link) => {
      link.classList.toggle('is-active', link.getAttribute('data-route') === key);
    });

    const view = window.Views && window.Views[key];
    if (!view) {
      viewRoot().innerHTML = `<div class="card p-6 text-sm text-slate-600">Screen "${UI.escape(
        key
      )}" is not available.</div>`;
      return;
    }

    viewRoot().innerHTML = '';
    try {
      await view.render(viewRoot());
    } catch (err) {
      viewRoot().innerHTML = `<div class="card p-6 text-sm font-medium text-red-700">${UI.escape(
        err.message || 'Could not load this screen.'
      )}</div>`;
    }
  }

  function go(key) {
    window.location.hash = `#/${key}`;
  }

  /* -------------------------------- chrome ------------------------------- */

  function bindChrome() {
    document.getElementById('btn-theme').addEventListener('click', toggleTheme);

    const logoutBtn = document.getElementById('btn-logout');
    logoutBtn.addEventListener('click', async () => {
      const yes = await UI.confirm({
        title: 'Sign out',
        message: 'Close this session and return to the sign-in screen?',
        confirmText: 'Sign out',
      });
      if (!yes) return;
      try {
        await Api.auth.logout();
      } catch (err) {
        /* ignore - we redirect anyway */
      }
      window.location.replace('/login');
    });

    document.getElementById('btn-password').addEventListener('click', openChangePassword);
  }

  function openChangePassword(required = false) {
    UI.openModal({
      title: required ? 'Set a secure password to continue' : 'Change my password',
      subtitle: required
        ? 'Your current password is too weak or was issued as a temporary password.'
        : `Signed in as ${state.user.username}`,
      size: 'sm',
      bodyHtml: `
        <form id="pw-form" class="space-y-4">
          <div>
            <label class="field-label" for="pw-current">Current password</label>
            <input id="pw-current" type="password" class="field" autocomplete="current-password" />
          </div>
          <div>
            <label class="field-label" for="pw-new">New password (12-72 characters)</label>
            <input id="pw-new" type="password" class="field" autocomplete="new-password" maxlength="72" />
          </div>
          <div>
            <label class="field-label" for="pw-confirm">Confirm new password</label>
            <input id="pw-confirm" type="password" class="field" autocomplete="new-password" />
          </div>
          <p data-pw-error class="hidden rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"></p>
        </form>`,
      footerHtml: `
        ${required ? '' : '<button type="button" data-modal-close class="btn-secondary">Cancel</button>'}
        <button type="button" data-act="save" class="btn-primary">Update password</button>`,
      onMount(api) {
        // The password pop-up always keeps its close (X) cross, and the
        // standard close paths (X, Escape key, clicking the overlay) work
        // for both the "change password" and the "set a password" prompts.
        const error = api.$('[data-pw-error]');
        api.$('[data-act="save"]').addEventListener('click', async () => {
          const current = api.$('#pw-current').value;
          const next = api.$('#pw-new').value;
          const confirm = api.$('#pw-confirm').value;

          error.classList.add('hidden');
          if (next !== confirm) {
            error.textContent = 'The new passwords do not match.';
            error.classList.remove('hidden');
            return;
          }
          if (next.length < 12 || new TextEncoder().encode(next).length > 72) {
            error.textContent = 'Use at least 12 characters and no more than 72 UTF-8 bytes.';
            error.classList.remove('hidden');
            return;
          }

          const btn = api.$('[data-act="save"]');
          btn.disabled = true;
          btn.textContent = 'Saving...';
          try {
            await Api.auth.changePassword(current, next);
            UI.toast('Your password has been updated.', 'success');
            if (required) {
              window.location.reload();
              return;
            }
            api.close();
          } catch (err) {
            error.textContent = err.message;
            error.classList.remove('hidden');
            btn.disabled = false;
            btn.textContent = 'Update password';
          }
        });
      },
    });
  }

  /* ------------------------------ data cache ----------------------------- */

  async function loadServices(force) {
    if (!state.services || force) state.services = await Api.services.list();
    return state.services;
  }

  async function loadDoctors(force) {
    if (!state.doctors || force) state.doctors = await Api.doctors.list();
    return state.doctors;
  }

  function invalidateServices() {
    state.services = null;
  }

  function invalidateDoctors() {
    state.doctors = null;
  }

  /* --------------------------- receipt printing -------------------------- */

  /**
   * Print a receipt: registers the print (increments print_count and decides
   * the DUPLICATE flag) then opens the print view.
   */
  async function printReceipt(id) {
    const result = await Api.receipts.print(id);
    openReceiptWindow(id, { duplicate: result.isDuplicate, autoPrint: true });
    return result;
  }

  /** Preview without registering a print. */
  function previewReceipt(id) {
    openReceiptWindow(id, { duplicate: null, autoPrint: false });
  }

  async function printPatientReceipts(patientId, withLetterhead) {
    const win = window.open('about:blank', '_blank', 'width=900,height=1000');
    if (!win) {
      UI.toast('The print window was blocked. Please allow pop-ups for this site.', 'warning', 8000);
      return;
    }

    try {
      if (withLetterhead) {
        /* Download all PDF opens the combined letterhead preview without
           registering a print yet. The user can tick DUPLICATE on Download
           PDF in the toolbar, then click Download PDF to save one real PDF. */
        const detail = await Api.patients.get(patientId);
        const receipts = detail.receipts || [];
        if (!receipts.length) {
          win.close();
          UI.toast('This patient has no receipts to download.', 'warning');
          return;
        }

        const params = new URLSearchParams({
          patientId: String(patientId),
          ids: receipts.map((receipt) => receipt.id).join(','),
          dups: receipts.map(() => '0').join(','),
          branding: 'clinic',
        });
        win.location.replace(`/print/receipt/${receipts[0].id}?${params.toString()}`);
        return;
      }

      const result = await Api.receipts.printPatient(patientId);
      if (!result.receipts.length) {
        win.close();
        UI.toast('This patient has no receipts to print.', 'warning');
        return;
      }

      const params = new URLSearchParams({
        patientId: String(patientId),
        ids: result.receipts.map((receipt) => receipt.id).join(','),
        dups: result.receipts.map((receipt) => (receipt.isDuplicate ? '1' : '0')).join(','),
        autoprint: '1',
      });
      win.location.replace(`/print/receipt/${result.receipts[0].id}?${params.toString()}`);
    } catch (err) {
      win.close();
      UI.toast(`Could not prepare the patient's receipts: ${err.message}`, 'error', 8000);
    }
  }

  function openReceiptWindow(id, { duplicate = null, autoPrint = false } = {}) {
    const params = new URLSearchParams();
    if (duplicate !== null) params.set('dup', duplicate ? '1' : '0');
    if (autoPrint) params.set('autoprint', '1');
    const url = `/print/receipt/${id}${params.toString() ? `?${params}` : ''}`;
    const win = window.open(url, '_blank', 'width=900,height=1000');
    if (!win) {
      UI.toast('The print window was blocked. Please allow pop-ups for this site.', 'warning', 8000);
    }
    return win;
  }

  function openClosingReport(params) {
    const search = new URLSearchParams(params || {});
    const win = window.open(`/print/closing?${search.toString()}`, '_blank', 'width=1000,height=1000');
    if (!win) {
      UI.toast('The print window was blocked. Please allow pop-ups for this site.', 'warning', 8000);
    }
    return win;
  }

  /**
   * Open the printable (Save-as-PDF) report for the receipts register or the
   * dashboard, carrying the current filters across.
   */
  function openReport(params) {
    const search = new URLSearchParams(params || {});
    const win = window.open(`/print/report?${search.toString()}`, '_blank', 'width=1100,height=1000');
    if (!win) {
      UI.toast('The report window was blocked. Please allow pop-ups for this site.', 'warning', 8000);
    }
    return win;
  }

  /**
   * Shared "edit patient details" dialog (Super Admin only). Used by the
   * patient-history view and the New Receipt patient card. `onSaved` runs after
   * a successful save so the caller can refresh whatever it is showing.
   */
  function editPatient(patient, onSaved) {
    const meta = state.meta || {};
    const titles = meta.titles || ['Mr.', 'Ms.', 'Mrs.', 'Master', 'Baby'];
    const genders = meta.genders || ['Male', 'Female', 'Other'];

    UI.openModal({
      title: 'Edit patient details',
      subtitle: `MR No. ${patient.mrNo} · your change is recorded in the audit log`,
      size: 'md',
      bodyHtml: `
        <div class="grid gap-3 sm:grid-cols-12">
          <div class="sm:col-span-3">
            <label class="field-label" for="e-title">Title</label>
            <select id="e-title" class="field">
              ${titles
                .map(
                  (t) =>
                    `<option value="${UI.escape(t)}" ${patient.title === t ? 'selected' : ''}>${UI.escape(
                      t
                    )}</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="sm:col-span-9">
            <label class="field-label" for="e-name">Full name</label>
            <input id="e-name" class="field" value="${UI.escape(patient.fullName || '')}" placeholder="Patient's full name" />
          </div>
          <div class="sm:col-span-5">
            <label class="field-label" for="e-mobile">Mobile number</label>
            <input id="e-mobile" class="field" inputmode="tel" value="${UI.escape(
              patient.mobile || ''
            )}" placeholder="03xx-xxxxxxx" />
          </div>
          <div class="sm:col-span-3">
            <label class="field-label" for="e-age">Age <span class="font-normal normal-case">(optional)</span></label>
            <input id="e-age" class="field" value="${UI.escape(patient.age || '')}" placeholder="e.g. 45" />
          </div>
          <div class="sm:col-span-4">
            <label class="field-label" for="e-gender">Gender <span class="font-normal normal-case">(optional)</span></label>
            <select id="e-gender" class="field">
              <option value="">Not specified</option>
              ${genders
                .map(
                  (g) => `<option value="${UI.escape(g)}" ${patient.gender === g ? 'selected' : ''}>${UI.escape(g)}</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="sm:col-span-5">
            <label class="field-label" for="e-mr">MR No.</label>
            <input id="e-mr" class="field font-mono" inputmode="numeric" maxlength="12" value="${UI.escape(
              patient.mrNo || ''
            )}" />
          </div>
          <div class="sm:col-span-12">
            <label class="field-label" for="e-address">Address <span class="font-normal normal-case">(optional)</span></label>
            <input id="e-address" class="field" value="${UI.escape(patient.address || '')}" placeholder="Optional" />
          </div>
          <div class="sm:col-span-12">
            <div id="e-error" class="hidden rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"></div>
          </div>
        </div>`,
      footerHtml: `
        <button type="button" data-act="cancel" class="btn-secondary">Cancel</button>
        <button type="button" data-act="save" class="btn-primary">Save changes</button>`,
      onMount(modal) {
        const error = modal.$('#e-error');
        const saveBtn = modal.$('[data-act="save"]');
        const showError = (msg) => {
          error.textContent = msg;
          error.classList.remove('hidden');
        };

        modal.$('[data-act="cancel"]').addEventListener('click', modal.close);

        saveBtn.addEventListener('click', async () => {
          error.classList.add('hidden');
          const body = {
            title: modal.$('#e-title').value,
            fullName: modal.$('#e-name').value.trim(),
            mrNo: modal.$('#e-mr').value.trim(),
            mobile: modal.$('#e-mobile').value.trim(),
            age: modal.$('#e-age').value.trim(),
            gender: modal.$('#e-gender').value,
            address: modal.$('#e-address').value.trim(),
          };
          if (!body.fullName) {
            showError('Patient name is required.');
            return;
          }

          const label = saveBtn.textContent;
          saveBtn.disabled = true;
          saveBtn.textContent = 'Saving...';
          try {
            const updated = await Api.patients.update(patient.id, body);
            UI.toast('Patient details updated.', 'success');
            modal.close();
            if (typeof onSaved === 'function') onSaved(updated);
          } catch (err) {
            showError(err.message);
          } finally {
            saveBtn.disabled = false;
            saveBtn.textContent = label;
          }
        });
      },
    });
  }

  return {
    state,
    boot,
    go,
    route,
    isDeveloper,
    isSuperAdmin,
    canEdit,
    canDelete,
    loadServices,
    loadDoctors,
    invalidateServices,
    invalidateDoctors,
    printReceipt,
    previewReceipt,
    printPatientReceipts,
    openClosingReport,
    openReport,
    editPatient,
    viewRoot,
  };
})();

window.App = App;

document.addEventListener('DOMContentLoaded', () => {
  App.boot();
});

