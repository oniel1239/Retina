'use strict';

/**
 * Staff account management and the audit trail viewer.
 *
 * Staff account management is exclusive to the system developer. Other staff
 * reach the audit log only.
 */

window.Views = window.Views || {};

window.Views.staff = (() => {
  const state = {
    tab: 'users',
    // Default to "all dates": a today-only range made it look as though only
    // the signed-in user's entries were being recorded.
    audit: { entity: '', action: '', from: '', to: '', limit: 200 },
  };
  let root = null;

  /* --------------------------------- users ------------------------------- */

  async function renderUsers() {
    const users = await Api.users.list();
    const container = root.querySelector('#staff-body');

    container.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <p class="text-xs text-slate-500">
          ${users.length} account(s). Only the system developer can add accounts or reset passwords.
          Super Admins can edit and delete records; Reception accounts can only create, view and print.
        </p>
        <button type="button" id="add-user" class="btn-primary">+ Add account</button>
      </div>
      <div class="overflow-x-auto border-t border-slate-200">
        <table class="table-base min-w-[760px]">
          <thead>
            <tr>
              <th>Username</th>
              <th>Name</th>
              <th>Role</th>
              <th class="text-center">Status</th>
              <th>Last sign-in</th>
              <th class="text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${users
              .map(
                (u) => `
              <tr class="${u.isActive ? '' : 'opacity-55'}">
                <td class="font-mono text-xs font-bold text-slate-700">${UI.escape(u.username)}
                  ${App.state.user && App.state.user.id === u.id ? '<span class="badge bg-brand-100 text-brand-800">you</span>' : ''}
                </td>
                <td>${UI.escape(u.fullName)}</td>
                <td>
                  ${
                    u.role === 'developer'
                      ? '<span class="badge bg-purple-100 text-purple-800">Developer</span>'
                      : u.role === 'super_admin'
                        ? '<span class="badge bg-brand-100 text-brand-800">Super Admin</span>'
                        : '<span class="badge bg-slate-100 text-slate-700">Receptionist</span>'
                  }
                </td>
                <td class="text-center">
                  ${
                    u.isActive
                      ? '<span class="badge bg-emerald-100 text-emerald-800">Active</span>'
                      : '<span class="badge bg-slate-200 text-slate-600">Disabled</span>'
                  }
                </td>
                <td class="text-xs text-slate-500">${u.lastLoginAt ? UI.dateTime(u.lastLoginAt) : 'never'}</td>
                <td>
                  <div class="flex justify-end gap-1">
                    <button type="button" data-edit="${u.id}" class="btn-secondary px-2 py-1 text-xs">Edit</button>
                    <button type="button" data-pw="${u.id}" class="btn-secondary px-2 py-1 text-xs">Reset password</button>
                    <button type="button" data-del="${u.id}" class="btn-danger px-2 py-1 text-xs">Disable</button>
                  </div>
                </td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>`;

    container.querySelector('#add-user').addEventListener('click', () => userModal(null));
    container.querySelectorAll('[data-edit]').forEach((btn) =>
      btn.addEventListener('click', () => userModal(users.find((u) => u.id === Number(btn.getAttribute('data-edit')))))
    );
    container.querySelectorAll('[data-pw]').forEach((btn) =>
      btn.addEventListener('click', () => resetPassword(users.find((u) => u.id === Number(btn.getAttribute('data-pw')))))
    );
    container.querySelectorAll('[data-del]').forEach((btn) =>
      btn.addEventListener('click', () => disableUser(users.find((u) => u.id === Number(btn.getAttribute('data-del')))))
    );
  }

  function userModal(user) {
    const editing = !!user;
    UI.openModal({
      title: editing ? `Edit account: ${user.username}` : 'Add a staff account',
      size: 'md',
      bodyHtml: `
        <div class="grid gap-3 md:grid-cols-2">
          <div>
            <label class="field-label" for="u-username">Username</label>
            <input id="u-username" class="field" value="${UI.escape(editing ? user.username : '')}" ${
              editing ? 'disabled' : ''
            } placeholder="e.g. Reception2" />
          </div>
          <div>
            <label class="field-label" for="u-fullname">Display name</label>
            <input id="u-fullname" class="field" value="${UI.escape(editing ? user.fullName : '')}" />
          </div>
          <div>
            <label class="field-label" for="u-role">Role</label>
            <select id="u-role" class="field">
              <option value="receptionist" ${
                editing && user.role === 'receptionist' ? 'selected' : ''
              }>Receptionist - create / view / print only</option>
              <option value="super_admin" ${
                editing && user.role === 'super_admin' ? 'selected' : ''
              }>Super Admin - full access incl. edit &amp; delete</option>
              <option value="developer" ${
                editing && user.role === 'developer' ? 'selected' : ''
              }>Developer - owner, full access + staff &amp; imports</option>
            </select>
          </div>
          ${
            editing
              ? `<div class="flex items-end">
                   <label class="flex items-center gap-2 pb-2 text-sm text-slate-700">
                     <input id="u-active" type="checkbox" class="h-4 w-4 rounded border-slate-300" ${
                       user.isActive ? 'checked' : ''
                     } />
                     Account active
                   </label>
                 </div>`
              : `<div>
                   <label class="field-label" for="u-password">Temporary password</label>
                   <input id="u-password" type="password" class="field" placeholder="12-72 characters" maxlength="72" autocomplete="new-password" />
                 </div>`
          }
        </div>
        <p data-u-error class="mt-3 hidden rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"></p>`,
      footerHtml: `
        <button type="button" data-modal-close class="btn-secondary">Cancel</button>
        <button type="button" data-act="save" class="btn-primary">${editing ? 'Save changes' : 'Create account'}</button>`,
      onMount(api) {
        const error = api.$('[data-u-error]');
        api.$('[data-act="save"]').addEventListener('click', async () => {
          const button = api.$('[data-act="save"]');
          const payload = {
            fullName: api.$('#u-fullname').value.trim(),
            role: api.$('#u-role').value,
          };
          if (!editing) {
            payload.username = api.$('#u-username').value.trim();
            payload.password = api.$('#u-password').value;
            if (!payload.username || !payload.password) {
              error.textContent = 'Username and a temporary password are required.';
              error.classList.remove('hidden');
              return;
            }
          } else {
            payload.isActive = api.$('#u-active').checked;
          }

          button.disabled = true;
          try {
            if (editing) await Api.users.update(user.id, payload);
            else await Api.users.create(payload);
            UI.toast(editing ? 'Account updated.' : 'Account created.', 'success');
            api.close();
            await renderUsers();
          } catch (err) {
            error.textContent = err.message;
            error.classList.remove('hidden');
            button.disabled = false;
          }
        });
      },
    });
  }

  async function resetPassword(user) {
    const password = await UI.prompt({
      title: `Reset password for ${user.username}`,
      label: 'New password (12-72 characters)',
      placeholder: 'Enter a unique temporary password',
      confirmText: 'Reset password',
      type: 'password',
      autocomplete: 'new-password',
      maxLength: 72,
      preserveWhitespace: true,
    });
    if (!password) return;
    if (password.length < 12 || new TextEncoder().encode(password).length > 72) {
      UI.toast('Use at least 12 characters and no more than 72 UTF-8 bytes.', 'warning');
      return;
    }
    try {
      await Api.users.update(user.id, { fullName: user.fullName, role: user.role, password });
      UI.toast(`Password reset for ${user.username}. Ask them to change it after signing in.`, 'success', 7000);
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  }

  async function disableUser(user) {
    const yes = await UI.confirm({
      title: `Disable ${user.username}`,
      message: 'The account will be de-activated immediately: the person can no longer sign in. The account row and its history are kept.',
      confirmText: 'Disable account',
      danger: true,
    });
    if (!yes) return;
    try {
      const result = await Api.users.remove(user.id);
      UI.toast(result.message, 'success');
      await renderUsers();
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  }

  /* ------------------------------ audit trail ---------------------------- */

  const ACTION_BADGE = {
    create: 'bg-emerald-100 text-emerald-800',
    update: 'bg-brand-100 text-brand-800',
    delete: 'bg-red-100 text-red-800',
    print: 'bg-amber-100 text-amber-800',
    login: 'bg-slate-100 text-slate-700',
    login_failed: 'bg-red-100 text-red-700',
    logout: 'bg-slate-100 text-slate-700',
  };

  async function renderAudit() {
    const container = root.querySelector('#staff-body');
    const a = state.audit;

    container.innerHTML = `
      ${
        App.isDeveloper()
          ? ''
          : `<p class="border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-500">
               Showing only <span class="font-semibold text-slate-700">your own</span> activity.
               The system developer (Oniel) can see every staff member's entries.
             </p>`
      }
      <div class="flex flex-wrap items-end gap-3 border-b border-slate-200 px-4 py-3">
        <div>
          <label class="field-label" for="au-entity">Record type</label>
          <select id="au-entity" class="field">
            <option value="">All</option>
            ${['receipt', 'patient', 'expense', 'service', 'doctor', 'user']
              .map((e) => `<option value="${e}" ${a.entity === e ? 'selected' : ''}>${e}</option>`)
              .join('')}
          </select>
        </div>
        <div>
          <label class="field-label" for="au-action">Action</label>
          <select id="au-action" class="field">
            <option value="">All</option>
            ${['create', 'update', 'delete', 'print', 'login', 'login_failed', 'logout']
              .map((x) => `<option value="${x}" ${a.action === x ? 'selected' : ''}>${x}</option>`)
              .join('')}
          </select>
        </div>
        <div>
          <label class="field-label" for="au-from">From</label>
          <input id="au-from" type="date" class="field" value="${UI.escape(a.from)}" />
        </div>
        <div>
          <label class="field-label" for="au-to">To</label>
          <input id="au-to" type="date" class="field" value="${UI.escape(a.to)}" />
        </div>
        <button type="button" id="au-apply" class="btn-primary">Apply</button>
        <button type="button" id="au-all" class="btn-secondary">Show all dates</button>
      </div>
      <div id="au-list" class="divide-y divide-slate-100"></div>`;

    container.querySelector('#au-apply').addEventListener('click', () => {
      state.audit.entity = container.querySelector('#au-entity').value;
      state.audit.action = container.querySelector('#au-action').value;
      state.audit.from = container.querySelector('#au-from').value;
      state.audit.to = container.querySelector('#au-to').value;
      loadAudit();
    });

    container.querySelector('#au-all').addEventListener('click', () => {
      state.audit.from = '';
      state.audit.to = '';
      container.querySelector('#au-from').value = '';
      container.querySelector('#au-to').value = '';
      loadAudit();
    });

    await loadAudit();
  }

  async function loadAudit() {
    const list = root.querySelector('#au-list');
    list.innerHTML = '<div class="p-6"><div class="h-24 animate-pulse rounded bg-slate-200"></div></div>';
    try {
      const rows = await Api.audit.list(state.audit);
      if (!rows.length) {
        list.innerHTML = '<p class="px-4 py-10 text-center text-sm text-slate-500">No audit entries for these filters.</p>';
        return;
      }

      list.innerHTML = rows
        .map((r) => {
          const hasValues =
            (r.oldValue && Object.keys(r.oldValue).length) || (r.newValue && Object.keys(r.newValue).length);
          return `
          <div class="px-4 py-3">
            <div class="flex flex-wrap items-center gap-2">
              <span class="badge ${
                ACTION_BADGE[r.action] || 'bg-slate-100 text-slate-700'
              }">${UI.escape(r.action)}</span>
              <span class="badge bg-slate-100 text-slate-700">${UI.escape(r.entity)}${
                r.entityId ? ` #${UI.escape(r.entityId)}` : ''
              }</span>
              <span class="text-sm text-slate-700">${UI.escape(r.summary || '')}</span>
              <span class="ml-auto text-[11px] text-slate-400">
                ${UI.dateTime(r.createdAt)} &middot; ${UI.escape(r.username || 'system')} (${
                  UI.escape(r.role || '-')
                }) &middot; ${UI.escape(r.ipAddress || '-')}
              </span>
            </div>
            ${
              hasValues
                ? `<details class="mt-2">
                     <summary class="cursor-pointer text-[11px] font-semibold uppercase tracking-wide text-slate-400 hover:text-slate-600">
                       View before / after values
                     </summary>
                     <div class="mt-2 grid gap-2 md:grid-cols-2">
                       <div>
                         <p class="mb-1 text-[11px] font-bold uppercase text-slate-400">Before</p>
                         <pre class="max-h-56 overflow-auto rounded-md bg-slate-50 p-2 text-[11px] leading-relaxed text-slate-600">${UI.escape(
                           JSON.stringify(r.oldValue, null, 2) || 'null'
                         )}</pre>
                       </div>
                       <div>
                         <p class="mb-1 text-[11px] font-bold uppercase text-slate-400">After</p>
                         <pre class="max-h-56 overflow-auto rounded-md bg-slate-50 p-2 text-[11px] leading-relaxed text-slate-600">${UI.escape(
                           JSON.stringify(r.newValue, null, 2) || 'null'
                         )}</pre>
                       </div>
                     </div>
                   </details>`
                : ''
            }
          </div>`;
        })
        .join('');
    } catch (err) {
      list.innerHTML = `<p class="px-4 py-10 text-center text-sm text-red-600">${UI.escape(err.message)}</p>`;
    }
  }

  /* -------------------------------- layout ------------------------------- */

  async function renderTab() {
    root.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-tab') === state.tab);
    });
    root.querySelector('#staff-body').innerHTML =
      '<div class="p-6"><div class="h-24 animate-pulse rounded bg-slate-200"></div></div>';
    if (state.tab === 'users') await renderUsers();
    else await renderAudit();
  }

  async function render(container) {
    root = container;
    const canManage = App.isDeveloper();
    if (!canManage) state.tab = 'audit';

    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">${canManage ? 'Staff accounts &amp; audit log' : 'Audit log'}</h2>
          <span class="badge ${
            canManage ? 'bg-purple-100 text-purple-800' : 'bg-amber-100 text-amber-800'
          }">${canManage ? 'Developer' : 'Super Admin'}</span>
        </div>
        <div class="flex flex-wrap gap-2 px-4 pt-4">
          ${
            canManage
              ? '<button type="button" data-tab="users" class="tab-chip">Staff accounts</button>'
              : ''
          }
          <button type="button" data-tab="audit" class="tab-chip">Audit log</button>
        </div>
        <div id="staff-body" class="mt-4"></div>
      </div>`;

    root.querySelectorAll('[data-tab]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        state.tab = btn.getAttribute('data-tab');
        await renderTab();
      })
    );

    await renderTab();
  }

  return { render, openTab: (tab) => { state.tab = tab; } };
})();

/* The sidebar "Audit Log" link reuses this view, starting on the audit tab. */
window.Views.audit = {
  render(container) {
    window.Views.staff.openTab('audit');
    return window.Views.staff.render(container);
  },
};
