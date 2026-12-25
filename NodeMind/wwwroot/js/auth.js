import { applyI18n, getLang, setLang, onLangChange, t } from './i18n.js';
import { apiRequest, refreshCsrfToken } from './api.js';

function initThemeToggle() {
    const btn = document.getElementById('btn-auth-theme') || document.getElementById('btn-toggle-theme');
    if (!btn) return;
    btn.addEventListener('click', () => {
        const curr = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
        const next = curr === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        localStorage.setItem('nodemind_theme', next);
        const meta = document.getElementById('meta-theme-color');
        if (meta) meta.setAttribute('content', next === 'light' ? '#ffffff' : '#0f172a');
    });
}

function initLangToggle() {
    const btn = document.getElementById('btn-auth-lang') || document.getElementById('btn-toggle-lang');
    if (!btn) return;
    btn.addEventListener('click', () => {
        setLang(getLang() === 'zh-TW' ? 'en-US' : 'zh-TW');
    });
}

function showError(msg) {
    const box = document.getElementById('auth-error-box');
    if (!box) return;
    box.textContent = msg;
    box.hidden = false;
}

function clearError() {
    const box = document.getElementById('auth-error-box');
    if (box) {
        box.textContent = '';
        box.hidden = true;
    }
    const takeoverBox = document.getElementById('auth-takeover-box');
    if (takeoverBox) takeoverBox.hidden = true;
}

let authConfig = { googleConfigured: true, allowLegacyPasswordLogin: false };

function renderUrlErrorBanner() {
    const params = new URLSearchParams(window.location.search);
    const err = params.get('error');
    if (!err) return;
    if (err === 'already_logged_in') {
        const mins = Number(params.get('remaining'));
        if (mins > 0) {
            showError(t('err.AUTH_ALREADY_LOGGED_IN_WITH_TIME', { minutes: mins }));
        } else {
            showError(t('err.AUTH_ALREADY_LOGGED_IN_OTHER_DEVICE'));
        }
    } else if (err === 'google_not_configured') {
        showError(t('auth.googleNotConfigured'));
    } else if (err === 'google_email_conflict') {
        const legacyEnabled = Boolean(authConfig.allowLegacyPasswordLogin);
        showError(legacyEnabled ? t('auth.googleEmailConflictLegacy') : t('auth.googleEmailConflictNoLegacy'));
        if (legacyEnabled) {
            const details = document.getElementById('legacy-login-details');
            if (details) details.open = true;
        }
    } else if (err === 'google_auth_failed') {
        showError(t('auth.googleAuthFailed'));
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    applyI18n(document);
    initThemeToggle();
    initLangToggle();

    onLangChange(() => {
        renderUrlErrorBanner();
        const warnBox = document.getElementById('auth-config-warn');
        if (warnBox && !warnBox.hidden) {
            warnBox.textContent = t('auth.googleNotConfigured');
        }
    });

    // Preserve returnUrl on Google login button
    const params = new URLSearchParams(window.location.search);
    const ret = params.get('returnUrl');
    const googleBtn = document.getElementById('btn-google-signin');
    if (googleBtn && ret && ret.startsWith('/') && !ret.startsWith('//')) {
        googleBtn.href = `/api/auth/google/login?returnUrl=${encodeURIComponent(ret)}`;
    }

    // Fetch backend auth configuration FIRST so conflict messages match real legacy-login availability
    try {
        const cfg = await apiRequest('/api/auth/config', { skipAuthRedirect: true });
        if (cfg) {
            authConfig = {
                googleConfigured: Boolean(cfg.googleConfigured),
                allowLegacyPasswordLogin: Boolean(cfg.allowLegacyPasswordLogin)
            };
        }
        const warnBox = document.getElementById('auth-config-warn');
        if (!authConfig.googleConfigured) {
            if (warnBox) {
                warnBox.textContent = t('auth.googleNotConfigured');
                warnBox.hidden = false;
            }
            if (googleBtn) {
                googleBtn.classList.add('is-disabled');
                googleBtn.setAttribute('aria-disabled', 'true');
                googleBtn.addEventListener('click', (e) => {
                    e.preventDefault();
                    showError(t('auth.googleNotConfigured'));
                });
            }
        }
        if (authConfig.allowLegacyPasswordLogin) {
            const legacyWrap = document.getElementById('legacy-login-wrap');
            if (legacyWrap) legacyWrap.hidden = false;
        }
    } catch {}

    renderUrlErrorBanner();

    const loginForm = document.getElementById('login-form');
    if (loginForm) {
        const submitLogin = async (forceTakeover = false) => {
            clearError();

            const identifier = document.getElementById('login-identifier').value.trim();
            const password = document.getElementById('login-password').value;
            if (!identifier || !password) {
                showError(t('auth.fieldsRequired'));
                return;
            }

            const submitBtn = document.getElementById('btn-login-submit');
            const takeoverBtn = document.getElementById('btn-force-takeover');
            submitBtn.disabled = true;
            if (takeoverBtn) takeoverBtn.disabled = true;
            try {
                const res = await apiRequest('/api/auth/login', {
                    method: 'POST',
                    body: { identifier, password, forceTakeover },
                    skipAuthRedirect: true
                });
                if (res?.user) {
                    localStorage.setItem('nodemind_theme', res.user.preferredTheme || 'dark');
                    localStorage.setItem('nodemind_lang', res.user.preferredLanguage || 'zh-TW');
                }
                window.location.href = (ret && ret.startsWith('/') && !ret.startsWith('//')) ? ret : '/diagrams';
            } catch (err) {
                if (err.status === 409 && err.errorCode === 'AUTH_ALREADY_LOGGED_IN_OTHER_DEVICE' && err.data?.remainingMinutes) {
                    showError(t('err.AUTH_ALREADY_LOGGED_IN_WITH_TIME', { minutes: err.data.remainingMinutes }));
                    if (err.data.allowForceTakeover) {
                        const takeoverBox = document.getElementById('auth-takeover-box');
                        if (takeoverBox) takeoverBox.hidden = false;
                    }
                } else {
                    showError(err.message || t('err.UNKNOWN'));
                }
                await refreshCsrfToken();
            } finally {
                submitBtn.disabled = false;
                if (takeoverBtn) takeoverBtn.disabled = false;
            }
        };

        loginForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            await submitLogin(false);
        });

        document.getElementById('btn-force-takeover')?.addEventListener('click', async () => {
            await submitLogin(true);
        });
    }
});
