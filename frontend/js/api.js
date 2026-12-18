const API = {
  async request(path, options = {}) {
    const res = await fetch(path, {
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      },
      ...options
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  },

  register(payload) {
    return this.request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  login(payload) {
    return this.request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  logout() {
    return this.request('/api/auth/logout', { method: 'POST' });
  },

  me() {
    return this.request('/api/auth/me');
  },

  updatePublicKey(publicKeyJwk) {
    return this.request('/api/auth/public-key', {
      method: 'POST',
      body: JSON.stringify({ publicKeyJwk })
    });
  },

  getSummary() {
    return this.request('/api/wallet/summary');
  },

  sendOnline(payload) {
    return this.request('/api/wallet/send-online', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  repayDue(amount) {
    return this.request('/api/wallet/repay', {
      method: 'POST',
      body: JSON.stringify({ amount })
    });
  },

  syncOffline(items) {
    return this.request('/api/wallet/sync-offline', {
      method: 'POST',
      body: JSON.stringify({ items })
    });
  }
};
