'use strict';

/**
 * Thin fetch wrapper around the HMIS REST API.
 * The session travels in an httpOnly cookie, so no token juggling is needed.
 */

const Api = (() => {
  class ApiError extends Error {
    constructor(message, status, details) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.details = details || null;
    }
  }

  let onUnauthorized = () => {
    window.location.replace('/login');
  };

  function setUnauthorizedHandler(fn) {
    onUnauthorized = fn;
  }

  async function request(method, url, body) {
    const options = {
      method,
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    };
    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }

    let response;
    try {
      response = await fetch(url, options);
    } catch (err) {
      throw new ApiError(
        'Cannot reach the clinic server. Check this computer is still connected to the clinic network.',
        0
      );
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch (err) {
      payload = null;
    }

    if (response.status === 401 && !url.endsWith('/api/auth/login')) {
      onUnauthorized();
      throw new ApiError('Your session has ended. Please sign in again.', 401);
    }

    if (!response.ok || (payload && payload.ok === false)) {
      const message =
        (payload && payload.error) ||
        (response.status === 403
          ? 'You do not have permission to perform this action.'
          : `Request failed (${response.status}).`);
      throw new ApiError(message, response.status, payload && payload.details);
    }

    return payload ? payload.data : null;
  }

  function toQuery(params) {
    const search = new URLSearchParams();
    Object.keys(params || {}).forEach((key) => {
      const value = params[key];
      if (value !== undefined && value !== null && value !== '') search.append(key, value);
    });
    const str = search.toString();
    return str ? `?${str}` : '';
  }

  /* multipart upload (used by the developer-only patient import). */
  async function upload(url, file) {
    const form = new FormData();
    form.append('file', file);

    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
        body: form,
      });
    } catch (err) {
      throw new ApiError(
        'Cannot reach the clinic server. Check this computer is still connected to the clinic network.',
        0
      );
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch (err) {
      payload = null;
    }

    if (response.status === 401) {
      onUnauthorized();
      throw new ApiError('Your session has ended. Please sign in again.', 401);
    }

    if (!response.ok || (payload && payload.ok === false)) {
      const message =
        (payload && payload.error) ||
        (response.status === 403
          ? 'You do not have permission to perform this action.'
          : `Request failed (${response.status}).`);
      throw new ApiError(message, response.status, payload && payload.details);
    }

    return payload ? payload.data : null;
  }

  /**
   * Download a generated file (e.g. an Excel export). A refused request returns
   * a JSON envelope, which is surfaced as an ApiError instead of a download.
   */
  async function download(url, fallbackName) {
    let response;
    try {
      response = await fetch(url, { credentials: 'same-origin', headers: { Accept: '*/*' } });
    } catch (err) {
      throw new ApiError(
        'Cannot reach the clinic server. Check this computer is still connected to the clinic network.',
        0
      );
    }

    if (response.status === 401) {
      onUnauthorized();
      throw new ApiError('Your session has ended. Please sign in again.', 401);
    }

    if (!response.ok) {
      let message = `Export failed (${response.status}).`;
      try {
        const payload = await response.json();
        if (payload && payload.error) message = payload.error;
      } catch (err) {
        /* not a JSON error body */
      }
      throw new ApiError(message, response.status);
    }

    const disposition = response.headers.get('Content-Disposition') || '';
    const match = /filename="?([^";]+)"?/i.exec(disposition);
    const filename = (match && match[1]) || fallbackName || 'export.xlsx';

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 2000);
    return filename;
  }

  return {
    ApiError,
    setUnauthorizedHandler,
    request,
    download,
    toQuery,
    get: (url, params) => request('GET', url + toQuery(params)),
    post: (url, body) => request('POST', url, body),
    put: (url, body) => request('PUT', url, body),
    del: (url, body) => request('DELETE', url, body),
    /* --- endpoint shortcuts ------------------------------------------------ */
    auth: {
      me: () => request('GET', '/api/auth/me'),
      login: (username, password) => request('POST', '/api/auth/login', { username, password }),
      logout: () => request('POST', '/api/auth/logout', {}),
      changePassword: (currentPassword, newPassword) =>
        request('POST', '/api/auth/change-password', { currentPassword, newPassword }),
    },
    meta: () => request('GET', '/api/meta'),
    services: {
      list: (params) => request('GET', '/api/services' + toQuery(params)),
      categories: (params) => request('GET', '/api/services/categories' + toQuery(params)),
      addCategory: (body) => request('POST', '/api/services/categories', body),
      updateCategory: (id, body) => request('PUT', `/api/services/categories/${id}`, body),
      removeCategory: (id) => request('DELETE', `/api/services/categories/${id}`),
      create: (body) => request('POST', '/api/services', body),
      update: (id, body) => request('PUT', `/api/services/${id}`, body),
      remove: (id) => request('DELETE', `/api/services/${id}`),
    },
    doctors: {
      list: (params) => request('GET', '/api/doctors' + toQuery(params)),
      create: (body) => request('POST', '/api/doctors', body),
      update: (id, body) => request('PUT', `/api/doctors/${id}`, body),
      remove: (id) => request('DELETE', `/api/doctors/${id}`),
    },
    patients: {
      search: (q, limit) => request('GET', '/api/patients/search' + toQuery({ q, limit })),
      nextMrNo: () => request('GET', '/api/patients/next-mr-no'),
      get: (id) => request('GET', `/api/patients/${id}`),
      create: (body) => request('POST', '/api/patients', body),
      update: (id, body) => request('PUT', `/api/patients/${id}`, body),
      remove: (id) => request('DELETE', `/api/patients/${id}`),
      import: (file) => upload('/api/patients/import', file),
    },
    receipts: {
      list: (params) => request('GET', '/api/receipts' + toQuery(params)),
      get: (id) => request('GET', `/api/receipts/${id}`),
      create: (body) => request('POST', '/api/receipts', body),
      update: (id, body) => request('PUT', `/api/receipts/${id}`, body),
      remove: (id, body) => request('DELETE', `/api/receipts/${id}`, body),
      print: (id) => request('POST', `/api/receipts/${id}/print`, { renderVersion: 2 }),
      printPatient: (patientId) =>
        request('POST', '/api/receipts/print-patient', { patientId, renderVersion: 2 }),
    },
    expenses: {
      list: (params) => request('GET', '/api/expenses' + toQuery(params)),
      create: (body) => request('POST', '/api/expenses', body),
      update: (id, body) => request('PUT', `/api/expenses/${id}`, body),
      remove: (id) => request('DELETE', `/api/expenses/${id}`),
      /* expense categories - the dropdown offered on the expense form */
      categories: () => request('GET', '/api/expenses/categories'),
      addCategory: (name) => request('POST', '/api/expenses/categories', { name }),
      updateCategory: (id, body) => request('PUT', `/api/expenses/categories/${id}`, body),
      removeCategory: (id) => request('DELETE', `/api/expenses/categories/${id}`),
    },
    dashboard: {
      summary: (params) => request('GET', '/api/dashboard/summary' + toQuery(params)),
    },
    exports: {
      /* Excel download URLs (feed to Api.download). */
      receiptsUrl: (params) => '/api/exports/receipts.xlsx' + toQuery(params),
      dashboardUrl: (params) => '/api/exports/dashboard.xlsx' + toQuery(params),
      expensesUrl: (params) => '/api/exports/expenses.xlsx' + toQuery(params),
    },
    audit: {
      list: (params) => request('GET', '/api/audit' + toQuery(params)),
    },
    users: {
      list: () => request('GET', '/api/users'),
      create: (body) => request('POST', '/api/users', body),
      update: (id, body) => request('PUT', `/api/users/${id}`, body),
      remove: (id) => request('DELETE', `/api/users/${id}`),
    },
  };
})();

window.Api = Api;
