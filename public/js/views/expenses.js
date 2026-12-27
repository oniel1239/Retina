'use strict';

/**
 * Daily expenses module.
 *
 * Recording an expense is open to all staff, and a new expense category can be
 * added straight from the form. Editing / deleting an expense, and retiring a
 * category, are Super Admin only and are written to the audit log.
 */

window.Views = window.Views || {};

window.Views.expenses = (() => {
  const state = {
    from: UI.todayIso(),
    to: UI.todayIso(),
  };

  const NEW_CATEGORY = '__new__';

  let root = null;
  /** Expense categories from the API: { id, name, isActive, used }. */
  let categories = [];

  /** Names offered in the dropdown, keeping an already-chosen name visible
      even if it has since been retired. */
  function selectableNames(selected) {
    const names = categories.filter((c) => c.isActive).map((c) => c.name);
    if (selected && names.indexOf(selected) === -1) names.push(selected);
    return names;
  }

  function optionsHtml(selected, { placeholder = 'Select a category...' } = {}) {
    const names = selectableNames(selected);
    return (
      (placeholder ? `<option value="">${UI.escape(placeholder)}</option>` : '') +
      names
        .map(
          (name) =>
            `<option value="${UI.escape(name)}"${name === selected ? ' selected' : ''}>${UI.escape(name)}</option>`
        )
        .join('') +
      `<option value="${NEW_CATEGORY}">+ Add a new category...</option>`
    );
  }

  /** The dropdown is rebuilt (not re-rendered) so a new category can appear
      immediately, already selected. */
  function refreshCategorySelect(selected) {
    const select = root.querySelector('#x-category');
    if (!select) return;
    select.innerHTML = optionsHtml(selected || '');
    if (App.state.meta) {
      App.state.meta.expenseCategories = categories.filter((c) => c.isActive).map((c) => c.name);
    }
  }

  async function loadCategories(selected) {
    categories = await Api.expenses.categories();
    refreshCategorySelect(selected);
  }

  function form() {
    const canManage = App.isSuperAdmin();
    return `
      <div class="card mb-4">
        <div class="card-header">
          <h2 class="card-title">Record an expense</h2>
          ${
            canManage
              ? '<button type="button" id="x-manage" class="btn-secondary">Manage categories</button>'
              : '<span class="text-[11px] text-slate-400">Saved against the selected date</span>'
          }
        </div>
        <div class="grid gap-3 px-4 py-4 md:grid-cols-12">
          <div class="md:col-span-3">
            <label class="field-label" for="x-date">Date</label>
            <input id="x-date" type="date" class="field" value="${UI.todayIso()}" />
          </div>
          <div class="md:col-span-4">
            <label class="field-label" for="x-category">Category</label>
            <select id="x-category" class="field">${optionsHtml('')}</select>
          </div>
          <div class="md:col-span-5">
            <label class="field-label" for="x-description">Description</label>
            <input id="x-description" class="field" placeholder="What was the expense for?" />
          </div>
          <div class="md:col-span-3">
            <label class="field-label" for="x-amount">Amount (PKR)</label>
            <input id="x-amount" type="number" min="0" step="1" class="field text-right tabular-nums" placeholder="0" />
          </div>
          <div class="flex items-end md:col-span-4">
            <button type="button" id="x-save" class="btn-primary w-full">Add expense</button>
          </div>
          <div id="x-new-wrap" class="hidden md:col-span-12">
            <div class="flex flex-wrap items-end gap-2 rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-2">
              <div class="min-w-[220px] flex-1">
                <label class="field-label" for="x-new-category">New category name</label>
                <input id="x-new-category" class="field" maxlength="80" placeholder="e.g. Contact lens stock" />
              </div>
              <button type="button" id="x-add-category" class="btn-primary">Add category</button>
              <button type="button" id="x-cancel-category" class="btn-secondary">Cancel</button>
            </div>
          </div>
        </div>
      </div>`;
  }

  function listPanel() {
    return `
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Expense register</h2>
          <div class="flex flex-wrap items-center gap-3">
            <div id="x-summary" class="text-xs font-semibold text-slate-500"></div>
            <button type="button" id="x-export-excel" class="btn-secondary">Export Excel</button>
            <button type="button" id="x-export-pdf" class="btn-secondary">Export PDF</button>
          </div>
        </div>
        <div class="flex flex-wrap items-end gap-3 border-b border-slate-200 px-4 py-3">
          <div>
            <label class="field-label" for="x-from">From</label>
            <input id="x-from" type="date" class="field" value="${UI.escape(state.from)}" />
          </div>
          <div>
            <label class="field-label" for="x-to">To</label>
            <input id="x-to" type="date" class="field" value="${UI.escape(state.to)}" />
          </div>
          <button type="button" id="x-today" class="tab-chip">Today</button>
          <button type="button" id="x-month" class="tab-chip">This month</button>
          <button type="button" id="x-apply" class="btn-primary">Apply</button>
        </div>
        <div class="overflow-x-auto">
          <table class="table-base min-w-[720px]">
            <thead>
              <tr>
                <th>Date</th>
                <th>Category</th>
                <th>Description</th>
                <th>Added by</th>
                <th class="text-right">Amount</th>
                <th class="text-right">Actions</th>
              </tr>
            </thead>
            <tbody id="x-body"></tbody>
          </table>
        </div>
      </div>`;
  }

  async function load() {
    const body = root.querySelector('#x-body');
    body.innerHTML = UI.skeletonRows(6, 4);
    try {
      const result = await Api.expenses.list({ from: state.from, to: state.to });
      root.querySelector('#x-summary').textContent = `${result.meta.count} entry(ies) &middot; ${UI.money(
        result.meta.total
      )}`;

      if (!result.rows.length) {
        body.innerHTML = UI.emptyRow(6, 'No expenses recorded in this range.');
        return;
      }

      body.innerHTML = result.rows
        .map(
          (e) => `
          <tr>
            <td class="whitespace-nowrap">${UI.date(e.date)}</td>
            <td class="font-medium text-slate-800">${UI.escape(e.category)}</td>
            <td class="text-xs text-slate-600">${UI.escape(e.description || '-')}</td>
            <td class="text-xs text-slate-500">${UI.escape(e.addedBy || '-')}</td>
            <td class="text-right font-bold tabular-nums">${UI.money(e.amount)}</td>
            <td>
              <div class="flex justify-end gap-1">
                ${
                  App.isSuperAdmin()
                    ? `<button type="button" data-act="edit" data-id="${e.id}" class="btn-secondary px-2 py-1 text-xs">Edit</button>
                       <button type="button" data-act="del" data-id="${e.id}" class="btn-danger px-2 py-1 text-xs">Delete</button>`
                    : '<span class="text-[11px] text-slate-400">Super Admin only</span>'
                }
              </div>
            </td>
          </tr>`
        )
        .join('');

      bindRows(result.rows);
    } catch (err) {
      body.innerHTML = UI.emptyRow(6, err.message);
    }
  }

  function bindRows(rows) {
    root.querySelectorAll('#x-body [data-act]').forEach((btn) => {
      const id = Number(btn.getAttribute('data-id'));
      const row = rows.find((r) => r.id === id);
      const act = btn.getAttribute('data-act');

      btn.addEventListener('click', async () => {
        if (act === 'del') {
          const yes = await UI.confirm({
            title: 'Delete this expense',
            message: `${row.category} - ${UI.money(row.amount)} on ${UI.date(row.date)} will be removed from all reports. This is recorded in the audit log.`,
            confirmText: 'Delete',
            danger: true,
          });
          if (!yes) return;
          try {
            await Api.expenses.remove(id);
            UI.toast('Expense deleted.', 'success');
            await load();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
          return;
        }

        if (act === 'edit') {
          UI.openModal({
            title: 'Edit expense',
            subtitle: `${row.category} &middot; added by ${row.addedBy || 'unknown'}`,
            size: 'sm',
            bodyHtml: `
              <div class="space-y-3">
                <div>
                  <label class="field-label" for="e-date">Date</label>
                  <input id="e-date" type="date" class="field" value="${UI.escape(row.date)}" />
                </div>
                <div>
                  <label class="field-label" for="e-category">Category</label>
                  <select id="e-category" class="field">${optionsHtml(row.category, { placeholder: '' })}</select>
                </div>
                <div>
                  <label class="field-label" for="e-description">Description</label>
                  <input id="e-description" class="field" value="${UI.escape(row.description || '')}" />
                </div>
                <div>
                  <label class="field-label" for="e-amount">Amount (PKR)</label>
                  <input id="e-amount" type="number" min="0" step="1" class="field text-right tabular-nums" value="${UI.escape(
                    String(row.amount)
                  )}" />
                </div>
              </div>`,
            footerHtml: `
              <button type="button" data-modal-close class="btn-secondary">Cancel</button>
              <button type="button" data-act="save" class="btn-primary">Save changes</button>`,
            onMount(api) {
              api.$('[data-act="save"]').addEventListener('click', async () => {
                const button = api.$('[data-act="save"]');
                const category = api.$('#e-category').value;
                if (category === NEW_CATEGORY) {
                  UI.toast('Add the new category from the expense form first.', 'warning');
                  return;
                }
                button.disabled = true;
                try {
                  await Api.expenses.update(id, {
                    date: api.$('#e-date').value,
                    category,
                    description: api.$('#e-description').value,
                    amount: api.$('#e-amount').value,
                  });
                  UI.toast('Expense updated.', 'success');
                  api.close();
                  await load();
                } catch (err) {
                  UI.toast(err.message, 'error');
                  button.disabled = false;
                }
              });
            },
          });
        }
      });
    });
  }

  /* ------------------------- category management --------------------------- */

  function toggleNewCategory(show) {
    const wrap = root.querySelector('#x-new-wrap');
    const input = root.querySelector('#x-new-category');
    if (!wrap) return;
    wrap.classList.toggle('hidden', !show);
    if (show) input.focus();
    else input.value = '';
  }

  async function addCategory() {
    const input = root.querySelector('#x-new-category');
    const button = root.querySelector('#x-add-category');
    const name = input.value.trim();
    if (!name) {
      UI.toast('Type the name of the new category.', 'warning');
      return;
    }

    button.disabled = true;
    try {
      const created = await Api.expenses.addCategory(name);
      await loadCategories(created.name);
      toggleNewCategory(false);
      UI.toast(`Category "${created.name}" added.`, 'success');
    } catch (err) {
      UI.toast(err.message, 'error');
    } finally {
      button.disabled = false;
    }
  }

  function openManageCategories() {
    UI.openModal({
      title: 'Expense categories',
      subtitle: 'Retiring a category keeps it on the expenses already recorded against it.',
      bodyHtml: '<div id="mc-list" class="divide-y divide-slate-200"></div>',
      footerHtml: '<button type="button" data-modal-close class="btn-secondary">Close</button>',
      onMount(api) {
        const list = api.$('#mc-list');

        function draw() {
          if (!categories.length) {
            list.innerHTML = '<p class="py-6 text-center text-sm text-slate-500">No categories yet.</p>';
            return;
          }
          list.innerHTML = categories
            .map(
              (c) => `
              <div class="flex items-center justify-between gap-3 py-2">
                <div class="min-w-0">
                  <div class="truncate text-sm font-medium ${c.isActive ? 'text-slate-800' : 'text-slate-400 line-through'}">${UI.escape(
                    c.name
                  )}</div>
                  <div class="text-[11px] text-slate-500">${c.used ? `${c.used} expense(s)` : 'not used yet'}${
                    c.isActive ? '' : ' &middot; retired'
                  }</div>
                </div>
                <button type="button" data-cat="${c.id}" data-on="${c.isActive ? '0' : '1'}" class="btn-secondary px-2 py-1 text-xs">
                  ${c.isActive ? 'Retire' : 'Restore'}
                </button>
              </div>`
            )
            .join('');

          list.querySelectorAll('[data-cat]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const catId = Number(btn.getAttribute('data-cat'));
              const switchOn = btn.getAttribute('data-on') === '1';
              btn.disabled = true;
              try {
                if (switchOn) await Api.expenses.updateCategory(catId, { isActive: true });
                else await Api.expenses.removeCategory(catId);
                await loadCategories();
                draw();
                UI.toast(switchOn ? 'Category restored.' : 'Category retired.', 'success');
              } catch (err) {
                UI.toast(err.message, 'error');
                btn.disabled = false;
              }
            });
          });
        }

        draw();
      },
    });
  }

  /* --------------------------------- exports ------------------------------- */

  function filterParams() {
    return { from: state.from, to: state.to };
  }

  async function exportExcel(button) {
    button.disabled = true;
    try {
      const name = await Api.download(Api.exports.expensesUrl(filterParams()), 'expenses.xlsx');
      UI.toast(`Saved ${name}`, 'success');
    } catch (err) {
      UI.toast(err.message, 'error');
    } finally {
      button.disabled = false;
    }
  }

  /* ---------------------------------- bind --------------------------------- */

  function bind() {
    const select = root.querySelector('#x-category');
    const manageBtn = root.querySelector('#x-manage');

    if (manageBtn) manageBtn.addEventListener('click', openManageCategories);

    select.addEventListener('change', () => toggleNewCategory(select.value === NEW_CATEGORY));

    root.querySelector('#x-add-category').addEventListener('click', addCategory);
    root.querySelector('#x-cancel-category').addEventListener('click', () => {
      select.value = '';
      toggleNewCategory(false);
    });
    root.querySelector('#x-new-category').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        addCategory();
      }
    });

    root.querySelector('#x-save').addEventListener('click', async () => {
      const button = root.querySelector('#x-save');
      const category = select.value;
      const payload = {
        date: root.querySelector('#x-date').value,
        category,
        description: root.querySelector('#x-description').value.trim(),
        amount: root.querySelector('#x-amount').value,
      };

      if (category === NEW_CATEGORY) {
        UI.toast('Add the new category first, then choose it from the list.', 'warning');
        return;
      }
      if (!category) {
        UI.toast('Please choose an expense category.', 'warning');
        return;
      }
      if (!(Number(payload.amount) > 0)) {
        UI.toast('Please enter an amount greater than zero.', 'warning');
        return;
      }

      button.disabled = true;
      try {
        await Api.expenses.create(payload);
        UI.toast('Expense recorded.', 'success');
        select.value = '';
        root.querySelector('#x-description').value = '';
        root.querySelector('#x-amount').value = '';
        state.from = payload.date;
        state.to = payload.date;
        root.querySelector('#x-from').value = state.from;
        root.querySelector('#x-to').value = state.to;
        await load();
      } catch (err) {
        UI.toast(err.message, 'error');
      } finally {
        button.disabled = false;
      }
    });

    root.querySelector('#x-apply').addEventListener('click', () => {
      state.from = root.querySelector('#x-from').value;
      state.to = root.querySelector('#x-to').value;
      load();
    });

    root.querySelector('#x-today').addEventListener('click', () => {
      state.from = UI.todayIso();
      state.to = state.from;
      root.querySelector('#x-from').value = state.from;
      root.querySelector('#x-to').value = state.to;
      load();
    });

    root.querySelector('#x-month').addEventListener('click', () => {
      state.from = `${UI.todayIso().slice(0, 7)}-01`;
      state.to = UI.todayIso();
      root.querySelector('#x-from').value = state.from;
      root.querySelector('#x-to').value = state.to;
      load();
    });

    root.querySelector('#x-export-excel').addEventListener('click', (event) => exportExcel(event.currentTarget));
    root.querySelector('#x-export-pdf').addEventListener('click', () => {
      App.openReport(Object.assign({ type: 'expenses' }, filterParams()));
    });
  }

  async function render(container) {
    root = container;
    /* Seed from the shared cache so the dropdown is usable straight away; the
       live list below replaces it as soon as the API answers. */
    categories = ((App.state.meta && App.state.meta.expenseCategories) || []).map((name) => ({
      name,
      isActive: true,
    }));

    root.innerHTML = form() + listPanel();
    bind();

    await Promise.all([load(), loadCategories().catch(() => {})]);
  }

  return { render };
})();
