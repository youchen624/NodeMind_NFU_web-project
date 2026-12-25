import { translateError, t } from './i18n.js';

let csrfToken = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || '';
let heartbeatTimer = null;

export function showToast(message, type = 'info', durationMs = 3400) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `nm-toast nm-toast-${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
        el.style.opacity = '0';
        el.style.transition = 'opacity 0.2s';
        setTimeout(() => el.remove(), 220);
    }, durationMs);
}

export async function refreshCsrfToken() {
    try {
        const res = await fetch('/api/auth/csrf', { credentials: 'same-origin' });
        if (res.ok) {
            const data = await res.json();
            if (data?.token) {
                csrfToken = data.token;
                const meta = document.querySelector('meta[name="csrf-token"]');
                if (meta) meta.setAttribute('content', csrfToken);
            }
        }
    } catch {
        // Ignore transient CSRF refresh failure
    }
}

export async function apiRequest(url, { method = 'GET', body = null, isFormData = false, skipAuthRedirect = false } = {}) {
    const headers = {};
    if (method !== 'GET' && method !== 'HEAD') {
        headers['X-CSRF-TOKEN'] = csrfToken;
    }
    if (body !== null && !isFormData) {
        headers['Content-Type'] = 'application/json';
    }

    let response;
    try {
        response = await fetch(url, {
            method,
            headers,
            credentials: 'same-origin',
            body: body === null ? undefined : (isFormData ? body : JSON.stringify(body))
        });
    } catch {
        throw { status: 0, errorCode: 'NETWORK', message: translateError('NETWORK') };
    }

    let data = null;
    const ct = response.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
        try {
            data = await response.json();
        } catch {
            data = null;
        }
    }

    if (!response.ok) {
        if (response.status === 401 && !skipAuthRedirect) {
            showToast(t('auth.sessionExpired'), 'error');
            setTimeout(() => { window.location.href = '/login'; }, 900);
        }
        const errorCode = data?.errorCode || (response.status === 403 ? 'FORBIDDEN' : 'UNKNOWN');
        throw {
            status: response.status,
            errorCode,
            data,
            message: translateError(errorCode)
        };
    }

    return data;
}

export function startHeartbeat() {
    stopHeartbeat();
    // Every 2 minutes (120,000 ms) keep session alive
    heartbeatTimer = setInterval(async () => {
        try {
            await apiRequest('/api/auth/heartbeat', { method: 'POST' });
        } catch {
            stopHeartbeat();
        }
    }, 120000);
}

export function stopHeartbeat() {
    if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
    }
}

export function getOrCreateDeviceToken() {
    const key = 'nodemind_device_token';
    let token = localStorage.getItem(key);
    if (!token) {
        if (crypto?.randomUUID) {
            token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
        } else {
            token = Math.random().toString(36).slice(2) + Date.now().toString(36);
        }
        localStorage.setItem(key, token);
    }
    return token;
}

export async function computeLightweightFingerprint() {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    const lang = navigator.language || '';
    const screenInfo = `${window.screen?.width || 0}x${window.screen?.height || 0}x${window.screen?.colorDepth || 0}`;
    const platform = navigator.platform || '';
    const raw = `${tz}|${lang}|${screenInfo}|${platform}`;

    if (window.crypto?.subtle) {
        const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
        return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    }
    return raw;
}
