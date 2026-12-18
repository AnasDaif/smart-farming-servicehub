// api.js - all HTTP calls to the server live here

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error || `Request failed (${status})`);
    this.status = status;
    this.fields = body?.fields || {};
  }
}

async function request(method, url, { body, token } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

export const api = {
  fields: () => request('GET', '/api/fields'),
  stats: () => request('GET', '/api/stats'),
  listRequests: (filters) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);
    return request('GET', `/api/requests?${params}`);
  },
  createRequest: (data) => request('POST', '/api/requests', { body: data }),
  updateRequest: (id, data, token) => request('PATCH', `/api/requests/${encodeURIComponent(id)}`, { body: data, token }),
  deleteRequest: (id, token) => request('DELETE', `/api/requests/${encodeURIComponent(id)}`, { token }),
  login: (username, password) => request('POST', '/api/login', { body: { username, password } }),
  logout: (token) => request('POST', '/api/logout', { token }),
};
