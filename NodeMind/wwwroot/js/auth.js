import { applyI18n, getLang, setLang, t } from './i18n.js';
import { apiRequest, computeLightweightFingerprint, getOrCreateDeviceToken, refreshCsrfToken } from './api.js';

function initThemeToggle() {
    const btn = document.getElementById('btn-auth-theme') || document.getElementById('btn-toggle-theme');
    if (!btn) return;
    btn.addEventListener('click', () => {
        const curr = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
        const next = curr === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        localStorage.setItem('nodemind_theme', next);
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
    if (takeoverBox) {
        takeoverBox.hidden = true;
    }
}

document.addEventListener('DOMContentLoaded', () => {
    applyI18n(document);
    initThemeToggle();
    initLangToggle();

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
                const params = new URLSearchParams(window.location.search);
                const ret = params.get('returnUrl');
                window.location.href = (ret && ret.startsWith('/') && !ret.startsWith('//')) ? ret : '/';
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

    const regForm = document.getElementById('register-form');
    if (regForm) {
        regForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            clearError();

            const username = document.getElementById('reg-username').value.trim();
            const email = document.getElementById('reg-email').value.trim();
            const password = document.getElementById('reg-password').value;
            const confirmPassword = document.getElementById('reg-confirm').value;

            if (!username || !email || !password) {
                showError(t('auth.fieldsRequired'));
                return;
            }
            if (password !== confirmPassword) {
                showError(t('auth.passwordMismatch'));
                return;
            }

            const submitBtn = document.getElementById('btn-register-submit');
            submitBtn.disabled = true;
            try {
                const deviceToken = getOrCreateDeviceToken();
                const deviceFingerprint = await computeLightweightFingerprint();
                const preferredTheme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
                const preferredLanguage = getLang();

                const res = await apiRequest('/api/auth/register', {
                    method: 'POST',
                    body: {
                        username,
                        email,
                        password,
                        deviceToken,
                        deviceFingerprint,
                        preferredTheme,
                        preferredLanguage
                    },
                    skipAuthRedirect: true
                });
                if (res?.deviceToken) {
                    localStorage.setItem('nodemind_device_token', res.deviceToken);
                }
                window.location.href = '/';
            } catch (err) {
                showError(err.message || t('err.UNKNOWN'));
                await refreshCsrfToken();
            } finally {
                submitBtn.disabled = false;
            }
        });
    }
});
