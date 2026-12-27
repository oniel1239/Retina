'use strict';

/**
 * Master data - the charges price list and the doctors list.
 * This whole section is restricted to Super Admins (enforced on the server too).
 */

window.Views = window.Views || {};

window.Views.master = (() => {
  const state = { tab: 'charges' };
  let root = null;

  /* -------------------------------- charges ------------------------------ */

  async function renderCharges() {
    const services = await Api.services.list({ includeInactive: 1 });
    const container = root.querySelector('#master-body');

    const grouped = [];
    services.forEach((s) => {
      let group = grouped.find((g) => g.category === s.category);
      if (!group) {
        group = { category: s.category, items: [] };
        grouped.push(group);
      }
      group.items.push(s);
    });

    container.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <p class="text-xs text-slate-500">
          ${services.length} charges &middot; Charges List (Updated 1st Nov 2026, PKR)
        </p>
        <button type="button" id="add-charge" class="btn-primary">+ Add charge</button>
      </div>
      ${grouped
        .map(
          (group) => `
        <div class="border-t border-slate-200">
          <div class="bg-slate-50 px-4 py-2">
            <h3 class="text-xs font-bold uppercase tracking-wide text-slate-600">${UI.escape(group.category)}</h3>
          </div>
          <div class="overflow-x-auto">
            <table class="table-base min-w-[860px]">
              <thead>
                <tr>
                  <th>Description</th>
                  <th>Code</th>
                  <th class="text-right">Charge (PKR)</th>
                  <th>Type</th>
                  <th>Diagnostics group</th>
                  <th>Rule</th>
                  <th class="text-center">Status</th>
                  <th class="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                ${group.items
                  .map(
                    (s) => `
                  <tr data-charge-row="${s.id}"
                    class="cursor-pointer transition-colors hover:bg-brand-50 ${s.isActive ? '' : 'opacity-55'}">
                    <td class="font-medium text-slate-800">${UI.escape(s.name)}</td>
                    <td class="font-mono text-[11px] text-slate-500">${UI.escape(s.code)}</td>
                    <td class="text-right font-bold tabular-nums">
                      ${s.priceType === 'manual' ? '<span class="badge bg-amber-100 text-amber-800">Manual</span>' : UI.money(s.price)}
                    </td>
                    <td class="text-xs">${s.priceType === 'manual' ? 'Manual entry' : 'Fixed'}</td>
                    <td class="text-xs text-slate-500">${UI.escape(s.diagGroup || '-')}</td>
                    <td class="text-[11px] text-amber-700">
                      ${s.requiresCode ? `Requires ${UI.escape(s.requiresCode)}` : '-'}
                    </td>
                    <td class="text-center">
                      ${
                        s.isActive
                          ? '<span class="badge bg-emerald-100 text-emerald-800">Active</span>'
                          : '<span class="badge bg-slate-200 text-slate-600">Inactive</span>'
                      }
                    </td>
                    <td>
                      <div class="flex justify-end gap-1">
                        <button type="button" data-edit="${s.id}" class="btn-secondary px-2 py-1 text-xs">Edit</button>
                        <button type="button" data-del="${s.id}" class="btn-danger px-2 py-1 text-xs">Delete</button>
                      </div>
                    </td>
                  </tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>`
        )
        .join('')}`;

    container.querySelector('#add-charge').addEventListener('click', () => chargeModal(null));
    container.querySelectorAll('[data-edit]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const service = services.find((s) => s.id === Number(btn.getAttribute('data-edit')));
        chargeModal(service);
      })
    );
    container.querySelectorAll('[data-del]').forEach((btn) =>
      btn.addEventListener('click', () => deleteCharge(Number(btn.getAttribute('data-del')), services))
    );
    container.querySelectorAll('[data-charge-row]').forEach((row) =>
      row.addEventListener('click', (event) => {
        if (event.target.closest('button')) return;
        const service = services.find((item) => item.id === Number(row.getAttribute('data-charge-row')));
        if (service) chargeModal(service);
      })
    );
  }

  async function renderCategories() {
    const categories = await Api.services.categories();
    const container = root.querySelector('#master-body');
    container.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <p class="text-xs text-slate-500">Manage charge categories. Categories with charges must be reassigned before deletion.</p>
        <button type="button" id="add-service-category" class="btn-primary">+ Add category</button>
      </div>
      <div class="overflow-x-auto border-t border-slate-200">
        <table class="table-base min-w-full">
          <thead>
            <tr><th>Category</th><th class="text-center">Charges</th><th class="text-right">Actions</th></tr>
          </thead>
          <tbody>
            ${
              categories.length
                ? categories
                    .map(
                      (category) => `
              <tr data-category-row="${category.id}"
                class="cursor-pointer transition-colors hover:bg-brand-50">
                <td class="font-medium text-slate-800">${UI.escape(category.name)}</td>
                <td class="text-center tabular-nums">${category.count}</td>
                <td>
                  <div class="flex justify-end gap-1">
                    <button type="button" data-category-edit="${category.id}" class="btn-secondary px-2 py-1 text-xs">Edit</button>
                    <button type="button" data-category-delete="${category.id}" class="btn-danger px-2 py-1 text-xs">Delete</button>
                  </div>
                </td>
              </tr>`
                    )
                    .join('')
                : UI.emptyRow(3, 'No categories configured.')
            }
          </tbody>
        </table>
      </div>`;

    container.querySelector('#add-service-category').addEventListener('click', () =>
      editServiceCategory(null)
    );
    container.querySelectorAll('[data-category-edit]').forEach((button) =>
      button.addEventListener('click', () => {
        const category = categories.find((item) => item.id === Number(button.getAttribute('data-category-edit')));
        if (category) editServiceCategory(category);
      })
    );
    container.querySelectorAll('[data-category-delete]').forEach((button) =>
      button.addEventListener('click', () => {
        const category = categories.find((item) => item.id === Number(button.getAttribute('data-category-delete')));
        if (category) deleteServiceCategory(category);
      })
    );
    container.querySelectorAll('[data-category-row]').forEach((row) =>
      row.addEventListener('click', (event) => {
        if (event.target.closest('button')) return;
        const category = categories.find((item) => item.id === Number(row.getAttribute('data-category-row')));
        if (category) editServiceCategory(category);
      })
    );
  }

  async function editServiceCategory(category) {
    const name = await UI.prompt({
      title: category ? 'Rename category' : 'Add category',
      label: 'Category name',
      value: category ? category.name : '',
      placeholder: 'e.g. Special Diagnostic Test',
      confirmText: category ? 'Save' : 'Add category',
    });
    if (name === null) return;
    const normalizedName = name.trim();
    if (!normalizedName) {
      UI.toast('Category name is required.', 'error');
      return;
    }
    if (category && normalizedName === category.name) return;

    try {
      const saved = category
        ? await Api.services.updateCategory(category.id, { name: normalizedName })
        : await Api.services.addCategory({ name: normalizedName });
      syncCategoryMeta(category ? category.name : null, saved);
      App.invalidateServices();
      UI.toast(category ? 'Category updated.' : 'Category added.', 'success');
      await renderCategories();
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  }

  async function deleteServiceCategory(category) {
    const yes = await UI.confirm({
      title: 'Delete category',
      message: `Delete "${category.name}"? Categories assigned to charges must be reassigned first. Past receipt history will be preserved.`,
      confirmText: 'Delete',
      danger: true,
    });
    if (!yes) return;
    try {
      const result = await Api.services.removeCategory(category.id);
      syncCategoryMeta(category.name, null);
      UI.toast(result.message, 'success');
      await renderCategories();
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  }

  function syncCategoryMeta(previousName, category) {
    if (!App.state.meta) return;
    const categories = App.state.meta.categories || [];
    const updated = categories.filter(
      (item) => item.name !== previousName && (!category || item.name !== category.name)
    );
    if (category) {
      updated.push({
        id: category.id,
        name: category.name,
        services: category.count,
        sortOrder: category.sortOrder,
      });
    }
    updated.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
    App.state.meta.categories = updated;
  }

  function ensureMetaCategory(name) {
    if (!App.state.meta) return;
    const categories = App.state.meta.categories || [];
    if (categories.some((category) => category.name === name)) return;
    const sortOrder = categories.reduce(
      (max, category) => Math.max(max, Number(category.sortOrder) || 0),
      0
    );
    categories.push({ name, services: 0, sortOrder: sortOrder + 1 });
    App.state.meta.categories = categories;
  }

  function chargeModal(service) {
    const editing = !!service;
    const categories = (App.state.meta && App.state.meta.categories) || [];
    const categoryNames = Array.from(
      new Set([...categories.map((category) => category.name), ...(editing ? [service.category] : [])].filter(Boolean))
    );

    UI.openModal({
      title: editing ? 'Edit charge' : 'Add a charge',
      subtitle: editing ? service.code : 'Adds a new line to the clinic price list',
      size: 'lg',
      bodyHtml: `
        <div class="grid gap-3 md:grid-cols-12">
          <div class="md:col-span-6">
            <label class="field-label" for="cs-category">Category</label>
            <select id="cs-category" class="field">
              <option value="" ${editing ? '' : 'selected'} disabled>Select a category</option>
              ${categoryNames
                .map(
                  (category) =>
                    `<option value="${UI.escape(category)}" ${editing && service.category === category ? 'selected' : ''}>${UI.escape(category)}</option>`
                )
                .join('')}
              <option value="__new_category__">Add a new category...</option>
            </select>
            <input id="cs-new-category" class="field mt-2 hidden" placeholder="Enter a new category" />
          </div>
          <div class="md:col-span-6">
            <label class="field-label" for="cs-priceType">Charge type</label>
            <select id="cs-priceType" class="field">
              <option value="fixed" ${!editing || service.priceType === 'fixed' ? 'selected' : ''}>Fixed price</option>
              <option value="manual" ${editing && service.priceType === 'manual' ? 'selected' : ''}>Manual entry (type amount each time)</option>
            </select>
          </div>
          <div class="md:col-span-12">
            <label class="field-label" for="cs-name">Description</label>
            <input id="cs-name" class="field" value="${UI.escape(editing ? service.name : '')}" />
          </div>
          <div class="md:col-span-4">
            <label class="field-label" for="cs-price">Charge (PKR)</label>
            <input id="cs-price" type="number" min="0" step="1" class="field text-right tabular-nums" value="${
              editing ? service.price : ''
            }" />
          </div>
          <div class="md:col-span-4">
            <label class="field-label" for="cs-diag">Diagnostics group</label>
            <input id="cs-diag" class="field" value="${UI.escape(
              editing ? service.diagGroup || '' : ''
            )}" placeholder="e.g. OCT, FFA, Visual Fields" />
            <p class="mt-1 text-[11px] text-slate-500">Used by the diagnostics-wise dashboard breakdown.</p>
          </div>
          <div class="md:col-span-4">
            <label class="field-label" for="cs-requires">Requires (rule)</label>
            <input id="cs-requires" class="field" value="${UI.escape(
              editing ? service.requiresCode || '' : ''
            )}" placeholder="e.g. ERG_PKG" />
            <p class="mt-1 text-[11px] text-slate-500">Prevents billing this charge unless the named code is present.</p>
          </div>
          ${
            editing
              ? `<div class="md:col-span-12">
                   <label class="flex items-center gap-2 text-sm text-slate-700">
                     <input id="cs-active" type="checkbox" class="h-4 w-4 rounded border-slate-300" ${
                       service.isActive ? 'checked' : ''
                     } />
                     Available on the billing screen
                   </label>
                 </div>`
              : ''
          }
        </div>
        <p data-cs-error class="mt-3 hidden rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"></p>`,
      footerHtml: `
        <button type="button" data-modal-close class="btn-secondary">Cancel</button>
        <button type="button" data-act="save" class="btn-primary">${editing ? 'Save changes' : 'Add charge'}</button>`,
      onMount(api) {
        const error = api.$('[data-cs-error]');
        const category = api.$('#cs-category');
        const newCategory = api.$('#cs-new-category');
        category.addEventListener('change', () => {
          const isNewCategory = category.value === '__new_category__';
          newCategory.classList.toggle('hidden', !isNewCategory);
          if (isNewCategory) newCategory.focus();
        });
        api.$('[data-act="save"]').addEventListener('click', async () => {
          const button = api.$('[data-act="save"]');
          const payload = {
            category:
              category.value === '__new_category__' ? newCategory.value.trim() : category.value.trim(),
            name: api.$('#cs-name').value.trim(),
            price: api.$('#cs-price').value || 0,
            priceType: api.$('#cs-priceType').value,
            diagGroup: api.$('#cs-diag').value.trim(),
            requiresCode: api.$('#cs-requires').value.trim(),
          };
          if (editing) payload.isActive = api.$('#cs-active').checked;

          error.classList.add('hidden');
          if (!payload.category || !payload.name) {
            error.textContent = 'Category and description are both required.';
            error.classList.remove('hidden');
            return;
          }

          button.disabled = true;
          try {
            if (editing) {
              await Api.services.update(service.id, payload);
            } else {
              await Api.services.create(payload);
            }
            ensureMetaCategory(payload.category);
            App.invalidateServices();
            UI.toast(editing ? 'Charge updated.' : 'Charge added.', 'success');
            api.close();
            await renderCharges();
          } catch (err) {
            error.textContent = err.message;
            error.classList.remove('hidden');
            button.disabled = false;
          }
        });
      },
    });
  }

  async function deleteCharge(id, services) {
    const service = services.find((s) => s.id === id);
    const yes = await UI.confirm({
      title: 'Delete charge',
      message: `Remove "${service.name}" from the price list? If it has already been billed it will be de-activated instead of removed, so past receipts stay intact.`,
      confirmText: 'Delete',
      danger: true,
    });
    if (!yes) return;
    try {
      const result = await Api.services.remove(id);
      App.invalidateServices();
      UI.toast(result.message, result.deactivated ? 'warning' : 'success');
      await renderCharges();
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  }

  /* -------------------------------- doctors ------------------------------ */

  async function renderDoctors() {
    const doctors = await Api.doctors.list({ includeInactive: 1 });
    const container = root.querySelector('#master-body');

    container.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <p class="text-xs text-slate-500">
          Doctors appear in the internal "Doctor name" dropdown used for the doctor-wise report.
          They are never printed on a patient receipt.
        </p>
        <button type="button" id="add-doctor" class="btn-primary">+ Add doctor</button>
      </div>
      <div class="overflow-x-auto border-t border-slate-200">
        <table class="table-base max-w-3xl">
          <thead>
            <tr><th>Doctor</th><th class="text-center">Status</th><th class="text-right">Actions</th></tr>
          </thead>
          <tbody>
            ${
              doctors.length
                ? doctors
                    .map(
                      (d) => `
              <tr class="${d.isActive ? '' : 'opacity-55'}">
                <td class="font-medium text-slate-800">${UI.escape(d.name)}</td>
                <td class="text-center">
                  ${
                    d.isActive
                      ? '<span class="badge bg-emerald-100 text-emerald-800">Active</span>'
                      : '<span class="badge bg-slate-200 text-slate-600">Inactive</span>'
                  }
                </td>
                <td>
                  <div class="flex justify-end gap-1">
                    <button type="button" data-edit="${d.id}" class="btn-secondary px-2 py-1 text-xs">Rename</button>
                    <button type="button" data-toggle="${d.id}" class="btn-secondary px-2 py-1 text-xs">${
                      d.isActive ? 'De-activate' : 'Re-activate'
                    }</button>
                    <button type="button" data-del="${d.id}" class="btn-danger px-2 py-1 text-xs">Delete</button>
                  </div>
                </td>
              </tr>`
                    )
                    .join('')
                : UI.emptyRow(3, 'No doctors configured.')
            }
          </tbody>
        </table>
      </div>`;

    container.querySelector('#add-doctor').addEventListener('click', async () => {
      const name = await UI.prompt({
        title: 'Add doctor',
        label: 'Doctor name',
        placeholder: 'e.g. Dr. Ahmed',
        confirmText: 'Add doctor',
      });
      if (!name) return;
      try {
        await Api.doctors.create({ name });
        App.invalidateDoctors();
        UI.toast('Doctor added.', 'success');
        await renderDoctors();
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    });

    container.querySelectorAll('[data-edit]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const doctor = doctors.find((d) => d.id === Number(btn.getAttribute('data-edit')));
        const name = await UI.prompt({
          title: 'Rename doctor',
          label: 'Doctor name',
          value: doctor.name,
          confirmText: 'Save',
        });
        if (!name || name === doctor.name) return;
        try {
          await Api.doctors.update(doctor.id, { name });
          App.invalidateDoctors();
          UI.toast('Doctor updated.', 'success');
          await renderDoctors();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      })
    );

    container.querySelectorAll('[data-toggle]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const doctor = doctors.find((d) => d.id === Number(btn.getAttribute('data-toggle')));
        try {
          await Api.doctors.update(doctor.id, { name: doctor.name, isActive: !doctor.isActive });
          App.invalidateDoctors();
          UI.toast('Doctor updated.', 'success');
          await renderDoctors();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      })
    );

    container.querySelectorAll('[data-del]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const doctor = doctors.find((d) => d.id === Number(btn.getAttribute('data-del')));
        const yes = await UI.confirm({
          title: 'Delete doctor',
          message: `Remove "${doctor.name}" from the list? If receipts already reference this doctor, the entry is de-activated instead.`,
          confirmText: 'Delete',
          danger: true,
        });
        if (!yes) return;
        try {
          const result = await Api.doctors.remove(doctor.id);
          App.invalidateDoctors();
          UI.toast(result.message, result.deactivated ? 'warning' : 'success');
          await renderDoctors();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      })
    );
  }

  /* -------------------------------- layout ------------------------------- */

  function tabs() {
    return `
      <div class="mb-4 flex flex-wrap gap-2">
        <button type="button" data-tab="charges" class="tab-chip">Charges price list</button>
        <button type="button" data-tab="categories" class="tab-chip">Categories</button>
        <button type="button" data-tab="doctors" class="tab-chip">Doctors</button>
      </div>`;
  }

  function paintTabs() {
    root.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-tab') === state.tab);
    });
  }

  async function renderTab() {
    paintTabs();
    root.querySelector('#master-body').innerHTML =
      '<div class="p-6"><div class="h-24 animate-pulse rounded bg-slate-200"></div></div>';
    if (state.tab === 'charges') await renderCharges();
    else if (state.tab === 'categories') await renderCategories();
    else await renderDoctors();
  }

  async function render(container) {
    root = container;
    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Charges &amp; Doctors</h2>
          <span class="badge ${
            App.isDeveloper() ? 'bg-purple-100 text-purple-800' : 'bg-amber-100 text-amber-800'
          }">${App.isDeveloper() ? 'Developer' : 'Super Admin'}</span>
        </div>
        <div class="px-4 pt-4">${tabs()}</div>
        <div id="master-body"></div>
      </div>`;

    root.querySelectorAll('[data-tab]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        state.tab = btn.getAttribute('data-tab');
        await renderTab();
      })
    );

    await renderTab();
  }

  return { render };
})();
