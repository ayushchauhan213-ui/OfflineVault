if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js').catch(() => {});
  });
}

function isOnlineStatus() {
  return navigator.onLine;
}

function renderSidebar(activePage) {
  const container = document.getElementById('sidebarContainer');
  if (!container) return;

  const online = isOnlineStatus();
  const links = [
    { href: 'dashboard.html', label: 'Dashboard' },
    { href: 'send.html', label: 'Send / Offline QR' },
    { href: 'receive.html', label: 'Receive / QR' },
    { href: 'scan.html', label: 'Scan / Upload QR' },
    { href: 'offline-queue.html', label: 'Offline Queue' },
    { href: 'history.html', label: 'History & Repay' },
    { href: 'settings.html', label: 'Settings' }
  ];

  const navHtml = links
    .map(
      (item) =>
        `<a href="/${item.href}" class="nav-link-custom ${activePage === item.href ? 'active' : ''}">${item.label}</a>`
    )
    .join('');

  container.innerHTML = `
    <aside class="sidebar">
      <div class="sidebar-brand">OfflineCredit</div>
      <div id="netBadge" class="net-pill ${online ? 'online' : 'offline'}">
        <span>●</span> ${online ? 'Online' : 'Offline Mode'}
      </div>
      ${navHtml}
      <a href="#" id="logoutLink" class="nav-link-custom mt-auto text-danger">Logout</a>
    </aside>
  `;

  window.addEventListener('online', () => {
    const badge = document.getElementById('netBadge');
    if (badge) {
      badge.className = 'net-pill online';
      badge.innerHTML = '<span>●</span> Online';
    }
  });

  window.addEventListener('offline', () => {
    const badge = document.getElementById('netBadge');
    if (badge) {
      badge.className = 'net-pill offline';
      badge.innerHTML = '<span>●</span> Offline Mode';
    }
  });

  const logoutLink = document.getElementById('logoutLink');
  if (logoutLink) {
    logoutLink.addEventListener('click', async (e) => {
      e.preventDefault();
      try {
        await API.logout();
      } catch (_) {}
      localStorage.removeItem('offlinecredit_user');
      window.location.href = '/index.html';
    });
  }
}

async function ensureAuthAndKeys() {
  const cached = localStorage.getItem('offlinecredit_user');
  if (!cached && !navigator.onLine) {
    window.location.href = '/index.html';
    return null;
  }

  try {
    const data = await API.me();
    localStorage.setItem('offlinecredit_user', JSON.stringify(data.user));
    const { publicJwk } = await OfflineCrypto.ensureKeyPair();
    if (!data.user.public_key_jwk && publicJwk) {
      await API.updatePublicKey(publicJwk).catch(() => {});
    }
    return data.user;
  } catch (err) {
    if (cached && !navigator.onLine) {
      return JSON.parse(cached);
    }
    window.location.href = '/index.html';
    return null;
  }
}
