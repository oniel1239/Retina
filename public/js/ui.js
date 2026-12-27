'use strict';

/**
 * Shared UI helpers: formatting, toasts, modals and confirm dialogs.
 * Loaded as a classic script and exposed on `window.UI`.
 */

const UI = (() => {
  /* ----------------------------- formatting ------------------------------ */

  const moneyFormatter = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

  /** 12345.5 -> "12,345.5"   (PKR is written without a symbol on receipts) */
  function money(value) {
    const n = Number(value || 0);
    const rounded = Math.round(n * 100) / 100;
    return rounded === 0 ? 'Nil' : moneyFormatter.format(rounded);
  }

  /** Balance-style field: 0 is shown as "Nil". */
  function moneyOrNil(value) {
    const n = Math.round(Number(value || 0) * 100) / 100;
    return n === 0 ? 'Nil' : money(n);
  }

  /** "2026-12-23" -> "23/12/2026" */
  function date(iso) {
    if (!iso) return '';
    const str = String(iso).slice(0, 10);
    const [y, m, d] = str.split('-');
    if (!y || !m || !d) return str;
    return `${d}/${m}/${y}`;
  }

  /** "2026-12-23" -> "23-Dec-2026" */
  function dateLong(iso) {
    if (!iso) return '';
    const str = String(iso).slice(0, 10);
    const [y, m, d] = str.split('-').map(Number);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    if (!y) return str;
    return `${String(d).padStart(2, '0')}-${months[m - 1]}-${y}`;
  }

  function dateTime(value) {
    if (!value) return '';
    const d = new Date(String(value).replace(' ', 'T'));
    if (isNaN(d.getTime())) return String(value);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(
      d.getMinutes()
    )}`;
  }

  function todayIso(d) {
    const now = d || new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }

  function addDays(iso, days) {
    const d = new Date(`${iso}T00:00:00`);
    d.setDate(d.getDate() + days);
    return todayIso(d);
  }

  function escape(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /* -------------------------------- toasts ------------------------------- */

  function toastContainer() {
    let el = document.getElementById('toast-stack');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast-stack';
      el.className = 'pointer-events-none fixed right-4 top-4 z-[9999] flex w-80 flex-col gap-2';
      document.body.appendChild(el);
    }
    return el;
  }

  const TOAST_STYLES = {
    success: 'border-emerald-300 bg-emerald-50 text-emerald-900',
    error: 'border-red-300 bg-red-50 text-red-900',
    warning: 'border-amber-300 bg-amber-50 text-amber-900',
    info: 'border-brand-300 bg-brand-50 text-brand-900',
  };

  function toast(message, type = 'info', timeout = 4200) {
    const container = toastContainer();
    const el = document.createElement('div');
    el.className = `pointer-events-auto rounded-lg border px-4 py-3 text-sm font-medium shadow-lg ${
      TOAST_STYLES[type] || TOAST_STYLES.info
    }`;
    el.setAttribute('role', 'status');
    el.textContent = message;
    container.appendChild(el);

    setTimeout(() => {
      el.style.transition = 'opacity .25s, transform .25s';
      el.style.opacity = '0';
      el.style.transform = 'translateX(12px)';
      setTimeout(() => el.remove(), 260);
    }, timeout);
    return el;
  }

  /* -------------------------------- modal -------------------------------- */

  /**
   * Open a modal. Returns { close, root, body }.
   * `render(api)` must return the inner HTML; attach listeners afterwards via
   * the second argument of openModal (onMount).
   */
  function openModal({ title, subtitle, bodyHtml, footerHtml, size = 'md', onMount, closeLabel = 'Close' }) {
    const widths = { sm: 'max-w-md', md: 'max-w-2xl', lg: 'max-w-4xl', xl: 'max-w-6xl' };
    const overlay = document.createElement('div');
    overlay.className = 'fixed inset-0 z-[9000] flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4 sm:p-8';
    overlay.innerHTML = `
      <div class="card w-full ${widths[size] || widths.md} my-auto" role="dialog" aria-modal="true">
        <div class="card-header">
          <div>
            <h3 class="text-base font-bold text-slate-800">${escape(title)}</h3>
            ${subtitle ? `<p class="mt-0.5 text-xs text-slate-500">${escape(subtitle)}</p>` : ''}
          </div>
          <button type="button" data-modal-close class="modal-close-x" aria-label="${escape(closeLabel)}" title="${escape(closeLabel)}">
            <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
            </svg>
          </button>
        </div>
        <div data-modal-body class="px-4 py-4">${bodyHtml || ''}</div>
        ${
          footerHtml
            ? `<div data-modal-footer class="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-4 py-3">${footerHtml}</div>`
            : ''
        }
      </div>`;

    const close = () => {
      if (overlay.dataset.closed === '1') return;
      overlay.dataset.closed = '1';
      overlay.remove();
      document.removeEventListener('keydown', onKey);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') close();
    };

    // Closes from three places: the X in the header, a footer button that also
    // carries data-modal-close, the Escape key, or a click on the dimmed overlay.
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });
    overlay.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-modal-close]');
      if (btn) close();
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(overlay);

    const api = {
      root: overlay,
      body: overlay.querySelector('[data-modal-body]'),
      footer: overlay.querySelector('[data-modal-footer]'),
      close,
      $(selector) {
        return overlay.querySelector(selector);
      },
      $$(selector) {
        return Array.from(overlay.querySelectorAll(selector));
      },
    };

    if (typeof onMount === 'function') onMount(api);
    return api;
  }

  /** Yes/No dialog. Resolves true when confirmed. */
  function confirm({
    title = 'Please confirm',
    message = '',
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    danger = false,
  } = {}) {
    return new Promise((resolve) => {
      let settled = false;
      const modal = openModal({
        title,
        size: 'sm',
        bodyHtml: `<p class="text-sm leading-relaxed text-slate-700">${escape(message)}</p>`,
        footerHtml: `
          <button type="button" data-act="cancel" class="btn-secondary">${escape(cancelText)}</button>
          <button type="button" data-act="ok" class="${danger ? 'btn-danger' : 'btn-primary'}">${escape(confirmText)}</button>`,
        onMount(api) {
          const done = (value) => {
            if (settled) return;
            settled = true;
            resolve(value);
            api.close();
          };
          api.$('[data-act="cancel"]').addEventListener('click', () => done(false));
          api.$('[data-act="ok"]').addEventListener('click', () => done(true));
          api.root.addEventListener('click', (e) => {
            if (e.target === api.root) done(false);
          });
        },
      });
      void modal;
    });
  }

  /** Prompt for a short piece of text. Resolves the string or null. */
  function prompt({
    title = 'Enter a value',
    label = '',
    value = '',
    placeholder = '',
    confirmText = 'Save',
    required = true,
    type = 'text',
    autocomplete = 'off',
    maxLength,
    preserveWhitespace = false,
  } = {}) {
    return new Promise((resolve) => {
      let settled = false;
      const modal = openModal({
        title,
        size: 'sm',
        bodyHtml: `
          ${label ? `<label class="field-label" for="prompt-input">${escape(label)}</label>` : ''}
          <input id="prompt-input" type="${type === 'password' ? 'password' : 'text'}" class="field"
            autocomplete="${escape(autocomplete)}" ${Number.isInteger(maxLength) ? `maxlength="${maxLength}"` : ''}
            value="${escape(value)}" placeholder="${escape(placeholder)}" />
          <p data-prompt-error class="mt-2 hidden text-sm font-medium text-red-600"></p>`,
        footerHtml: `
          <button type="button" data-act="cancel" class="btn-secondary">Cancel</button>
          <button type="button" data-act="ok" class="btn-primary">${escape(confirmText)}</button>`,
        onMount(api) {
          const input = api.$('#prompt-input');
          const error = api.$('[data-prompt-error]');
          input.focus();
          input.select();

          const done = (result) => {
            if (settled) return;
            if (result !== null && required && !String(result).trim()) {
              error.textContent = 'This field cannot be empty.';
              error.classList.remove('hidden');
              return;
            }
            settled = true;
            const text = result === null ? null : String(result);
            resolve(text === null ? null : preserveWhitespace ? text : text.trim());
            api.close();
          };

          api.$('[data-act="cancel"]').addEventListener('click', () => done(null));
          api.$('[data-act="ok"]').addEventListener('click', () => done(input.value));
          input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') done(input.value);
          });
        },
      });
      void modal;
    });
  }

  /* ------------------------------- elements ------------------------------ */

  function debounce(fn, wait = 300) {
    let timer = null;
    return function debounced(...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), wait);
    };
  }

  function emptyRow(colspan, message) {
    return `<tr><td colspan="${colspan}" class="px-3 py-8 text-center text-sm text-slate-500">${escape(
      message
    )}</td></tr>`;
  }

  function skeletonRows(colspan, rows = 4) {
    return Array.from({ length: rows })
      .map(
        () =>
          `<tr><td colspan="${colspan}" class="px-3 py-3"><div class="h-4 w-full animate-pulse rounded bg-slate-200"></div></td></tr>`
      )
      .join('');
  }

  const PAYMENT_BADGE = {
    Cash: 'bg-emerald-100 text-emerald-800',
    Card: 'bg-brand-100 text-brand-800',
    'Online': 'bg-violet-100 text-violet-800',
  };

  function paymentBadge(mode) {
    // mode can be a single value ("Cash") or compound ("Cash+Card")
    if (!mode) return `<span class="badge bg-slate-100 text-slate-700">—</span>`;
    const parts = String(mode).split('+');
    if (parts.length === 1) {
      const cls = PAYMENT_BADGE[mode] || 'bg-slate-100 text-slate-700';
      return `<span class="badge ${cls}">${escape(mode)}</span>`;
    }
    // Split payment: show stacked small badges
    return `<span class="payment-badge-split">${parts.map((p) => {
      const cls = PAYMENT_BADGE[p.trim()] || 'bg-slate-100 text-slate-700';
      return `<span class="badge ${cls}">${escape(p.trim())}</span>`;
    }).join('')}</span>`;
  }

  return {
    money,
    moneyOrNil,
    date,
    dateLong,
    dateTime,
    todayIso,
    addDays,
    escape,
    toast,
    openModal,
    confirm,
    prompt,
    debounce,
    emptyRow,
    skeletonRows,
    paymentBadge,
  };
})();

window.UI = UI;

