// Independent Authenticated Shell Module:
// Runs Heartbeat & Account Menu / Logout completely decoupled from Canvas/Editor modules
// so Logout ALWAYS works even if a page-specific script encounters an error.

import { apiRequest, refreshCsrfToken, startHeartbeat, stopHeartbeat } from './api.js';

async function performLogout() {
    stopHeartbeat();
    try {
        await apiRequest('/api/auth/logout', { method: 'POST', skipAuthRedirect: true });
    } catch (err) {
        // Retry once with refreshed CSRF token in case token went stale
        if (err && err.status === 400) {
            await refreshCsrfToken();
            try {
                await apiRequest('/api/auth/logout', { method: 'POST', skipAuthRedirect: true });
            } catch {}
        }
    }
    window.location.href = '/login';
}

function bindDecoupledAuthControls() {
    const btnAccount = document.getElementById('btn-account-menu');
    const accountMenu = document.getElementById('account-dropdown-menu');

    if (btnAccount && accountMenu && !btnAccount.dataset.authBound) {
        btnAccount.dataset.authBound = '1';
        btnAccount.addEventListener('click', (e) => {
            e.stopPropagation();
            const willOpen = accountMenu.hidden;
            document.querySelectorAll('.nm-dropdown-menu').forEach(m => { m.hidden = true; });
            accountMenu.hidden = !willOpen;
        });

        document.addEventListener('click', (e) => {
            if (!e.target.closest('#account-menu-wrap')) {
                accountMenu.hidden = true;
            }
        });
    }

    const btnLogout = document.getElementById('btn-logout');
    if (btnLogout && !btnLogout.dataset.authBound) {
        btnLogout.dataset.authBound = '1';
        btnLogout.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (accountMenu) accountMenu.hidden = true;

            if (typeof window.__nodeMindBeforeLogout === 'function') {
                window.__nodeMindBeforeLogout(() => performLogout());
            } else {
                performLogout();
            }
        });
    }
}

if (document.body?.dataset.authenticated === 'true') {
    startHeartbeat();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bindDecoupledAuthControls);
    } else {
        bindDecoupledAuthControls();
    }
}
