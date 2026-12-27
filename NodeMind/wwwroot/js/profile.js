import { applyI18n, getLang, setLang, onLangChange, t } from './i18n.js';
import { apiRequest, showToast, stopHeartbeat } from './api.js';
import { ModalManager } from './modals.js';

const modals = new ModalManager();
let profile = null;

function formatDateTime(iso) {
    if (!iso) return '-';
    try {
        return new Date(iso).toLocaleString(getLang() === 'en-US' ? 'en-US' : 'zh-TW', {
            year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
        });
    } catch {
        return iso;
    }
}

function renderAvatarEl(targetEl, p) {
    if (!targetEl) return;
    const shown = p.displayName || p.username;
    targetEl.replaceChildren();
    const imgSrc = p.avatarFileName
        ? `/api/auth/avatar/${encodeURIComponent(p.avatarFileName)}?t=${Date.now()}`
        : (p.googlePictureUrl || null);
    if (imgSrc) {
        const img = document.createElement('img');
        img.src = imgSrc;
        img.alt = shown;
        img.referrerPolicy = 'no-referrer';
        img.className = 'nm-avatar-img';
        img.addEventListener('error', () => {
            targetEl.replaceChildren();
            targetEl.textContent = (shown || '?')[0].toUpperCase();
        });
        targetEl.appendChild(img);
    } else {
        targetEl.textContent = (shown || '?')[0].toUpperCase();
    }
}

function renderProfile() {
    if (!profile) return;

    const shown = profile.displayName || profile.username;
    renderAvatarEl(document.getElementById('account-avatar'), profile);
    renderAvatarEl(document.getElementById('profile-avatar-preview'), profile);

    const un = document.getElementById('account-username');
    const em = document.getElementById('account-email');
    if (un) un.textContent = shown;
    if (em) em.textContent = profile.email;

    const btnRemoveAvatar = document.getElementById('btn-remove-avatar');
    if (btnRemoveAvatar) btnRemoveAvatar.hidden = !profile.avatarFileName;

    document.getElementById('prof-displayName').value = profile.displayName || '';
    document.getElementById('prof-username').value = profile.username || '';
    const emailInput = document.getElementById('prof-email');
    emailInput.value = profile.googleEmail || profile.email || '';
    emailInput.readOnly = Boolean(profile.isGoogleBound);
    emailInput.classList.toggle('nm-input-readonly', Boolean(profile.isGoogleBound));

    const googleBadgeRow = document.getElementById('prof-google-badge-row');
    const googleLinkRow = document.getElementById('prof-google-link-row');
    if (googleBadgeRow) googleBadgeRow.hidden = !profile.isGoogleBound;
    if (googleLinkRow) googleLinkRow.hidden = Boolean(profile.isGoogleBound);

    const pwdSection = document.getElementById('profile-password-section');
    if (pwdSection) pwdSection.hidden = !profile.hasLocalPassword;

    const bioEl = document.getElementById('prof-bio');
    if (bioEl) bioEl.value = profile.bio || '';
    updateBioCounter();

    const slugEl = document.getElementById('prof-slug');
    if (slugEl) slugEl.value = profile.publicProfileSlug || '';
    updatePublicProfileLinkUi(profile.publicProfileSlug || '');

    document.getElementById('prof-email-password').value = '';
    document.getElementById('prof-email-password-wrap').hidden = true;

    document.getElementById('prof-theme').value = profile.preferredTheme === 'light' ? 'light' : 'dark';
    document.getElementById('prof-lang').value = profile.preferredLanguage === 'en-US' ? 'en-US' : 'zh-TW';

    // Security Info & Single-Device Status (never exposes any Hash or Token!)
    const secList = document.getElementById('profile-security-list');
    secList.replaceChildren();
    const rows = [
        [t('profile.googleStatus'), profile.isGoogleBound ? `${t('profile.googleBoundBadge')} (${profile.googleEmail || profile.email})` : t('profile.googleUnbound')],
        [t('profile.createdAt'), formatDateTime(profile.createdAt)],
        [t('profile.sessionStatus'), t('profile.sessionActive')],
        [t('profile.lastHeartbeat'), formatDateTime(profile.sessionLastSeenAt)],
        [t('profile.idleTimeout'), t('profile.idleTimeoutVal', { mins: profile.sessionIdleTimeoutMinutes })],
        [t('profile.deviceBound'), profile.hasRegisteredDevice ? t('profile.deviceBoundYes') : t('profile.deviceBoundNo')]
    ];
    for (const [k, v] of rows) {
        const row = document.createElement('div');
        row.className = 'nm-kv-row';
        const kl = document.createElement('span');
        kl.className = 'nm-kv-key';
        kl.textContent = k;
        const vl = document.createElement('strong');
        vl.className = 'nm-kv-val';
        vl.textContent = v;
        row.append(kl, vl);
        secList.appendChild(row);
    }

    // Diagram Statistics Summary
    const statsRow = document.getElementById('profile-stats-row');
    statsRow.replaceChildren();
    [
        [profile.ownedCount, t('profile.statOwned')],
        [profile.sharedCount, t('profile.statShared')],
        [profile.publicCount, t('profile.statPublic')]
    ].forEach(([num, label]) => {
        const box = document.createElement('div');
        box.className = 'nm-stat-box';
        const n = document.createElement('div');
        n.className = 'nm-stat-num';
        n.textContent = String(num);
        const l = document.createElement('div');
        l.className = 'nm-stat-label';
        l.textContent = label;
        box.append(n, l);
        statsRow.appendChild(box);
    });
}

function updateBioCounter() {
    const bioEl = document.getElementById('prof-bio');
    const counterEl = document.getElementById('prof-bio-counter');
    if (bioEl && counterEl) {
        counterEl.textContent = `${bioEl.value.length} / 500`;
    }
}

function updatePublicProfileLinkUi(slug) {
    const clean = (slug || '').trim();
    const previewLink = document.getElementById('link-preview-public-profile');
    const copyBtn = document.getElementById('btn-copy-public-profile');
    if (previewLink) {
        if (clean) {
            previewLink.href = `/u/${encodeURIComponent(clean)}`;
            previewLink.classList.remove('is-disabled');
        } else {
            previewLink.href = '#';
            previewLink.classList.add('is-disabled');
        }
    }
    if (copyBtn) {
        copyBtn.disabled = !clean;
    }
}

async function logoutAndRedirect() {
    stopHeartbeat();
    try { await apiRequest('/api/auth/logout', { method: 'POST', skipAuthRedirect: true }); } catch {}
    window.location.href = '/login';
}

function bindEvents() {
    onLangChange(() => renderProfile());

    document.addEventListener('click', (e) => {
        if (!e.target.closest('.nm-dropdown')) {
            document.querySelectorAll('.nm-dropdown-menu').forEach(m => { m.hidden = true; });
        }
    });

    // Top-nav account menu & #btn-logout are handled by decoupled session-heartbeat.js
    document.getElementById('btn-release-device')?.addEventListener('click', logoutAndRedirect);

    const setThemeLive = async (next) => {
        document.documentElement.setAttribute('data-theme', next);
        localStorage.setItem('nodemind_theme', next);
        if (profile) profile.preferredTheme = next;
        const sel = document.getElementById('prof-theme');
        if (sel) sel.value = next;
        try {
            await apiRequest('/api/auth/preferences', { method: 'PATCH', body: { preferredTheme: next } });
            showToast(t('profile.prefSaved'), 'success');
        } catch (err) {
            showToast(err.message, 'error');
        }
    };

    const setLangLive = async (next) => {
        setLang(next);
        if (profile) profile.preferredLanguage = next;
        const sel = document.getElementById('prof-lang');
        if (sel) sel.value = next;
        try {
            await apiRequest('/api/auth/preferences', { method: 'PATCH', body: { preferredLanguage: next } });
            showToast(t('profile.prefSaved'), 'success');
        } catch (err) {
            showToast(err.message, 'error');
        }
    };

    document.getElementById('btn-toggle-theme')?.addEventListener('click', () => {
        const curr = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
        setThemeLive(curr === 'dark' ? 'light' : 'dark');
    });
    document.getElementById('btn-toggle-lang')?.addEventListener('click', () => {
        setLangLive(getLang() === 'zh-TW' ? 'en-US' : 'zh-TW');
    });
    document.getElementById('prof-theme')?.addEventListener('change', (e) => setThemeLive(e.target.value));
    document.getElementById('prof-lang')?.addEventListener('change', (e) => setLangLive(e.target.value));

    // Reveal current password field when Email changes
    document.getElementById('prof-email')?.addEventListener('input', (e) => {
        if (!profile) return;
        const changed = e.target.value.trim().toLowerCase() !== (profile.email || '').toLowerCase();
        document.getElementById('prof-email-password-wrap').hidden = !changed;
    });

    // Avatar Upload & Remove
    document.getElementById('profile-avatar-input')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const fd = new FormData();
        fd.append('file', file);
        try {
            const res = await apiRequest('/api/auth/avatar', { method: 'POST', body: fd, isFormData: true });
            profile.avatarFileName = res.avatarFileName;
            renderProfile();
            showToast(t('profile.avatarUpdated'), 'success');
        } catch (err) {
            showToast(err.message, 'error');
        } finally {
            e.target.value = '';
        }
    });

    document.getElementById('btn-remove-avatar')?.addEventListener('click', async () => {
        try {
            await apiRequest('/api/auth/avatar', { method: 'DELETE' });
            profile.avatarFileName = null;
            renderProfile();
            showToast(t('profile.avatarRemoved'), 'success');
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    // Bio counter & public profile link copy
    document.getElementById('prof-bio')?.addEventListener('input', updateBioCounter);
    document.getElementById('btn-copy-public-profile')?.addEventListener('click', async () => {
        const slug = (profile?.publicProfileSlug || document.getElementById('prof-slug')?.value || '').trim();
        if (!slug) return;
        const url = `${window.location.origin}/u/${encodeURIComponent(slug)}`;
        try {
            await navigator.clipboard.writeText(url);
            showToast(t('profile.publicLinkCopied'), 'success');
        } catch {
            showToast(url, 'info');
        }
    });

    // Basic Profile Form
    document.getElementById('profile-basic-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const displayName = document.getElementById('prof-displayName').value.trim();
        const username = document.getElementById('prof-username').value.trim();
        const email = document.getElementById('prof-email').value.trim();
        const bio = document.getElementById('prof-bio').value.trim();
        const publicProfileSlug = document.getElementById('prof-slug')?.value.trim() || '';
        const currentPassword = document.getElementById('prof-email-password').value;

        const btn = document.getElementById('btn-save-basic');
        btn.disabled = true;
        try {
            const res = await apiRequest('/api/auth/profile', {
                method: 'PUT',
                body: {
                    displayName,
                    username,
                    email,
                    bio,
                    publicProfileSlug: publicProfileSlug || null,
                    currentPassword: currentPassword || null
                }
            });
            Object.assign(profile, res.user);
            renderProfile();
            showToast(t('profile.basicSaved'), 'success');
        } catch (err) {
            showToast(err.message, 'error');
        } finally {
            btn.disabled = false;
        }
    });

    // Change Password Form
    document.getElementById('profile-password-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const currentPassword = document.getElementById('pwd-current').value;
        const newPassword = document.getElementById('pwd-new').value;
        const confirmPassword = document.getElementById('pwd-confirm').value;

        if (newPassword !== confirmPassword) {
            showToast(t('auth.passwordMismatch'), 'error');
            return;
        }

        const btn = document.getElementById('btn-change-password');
        btn.disabled = true;
        try {
            await apiRequest('/api/auth/change-password', {
                method: 'POST',
                body: { currentPassword, newPassword }
            });
            document.getElementById('pwd-current').value = '';
            document.getElementById('pwd-new').value = '';
            document.getElementById('pwd-confirm').value = '';
            showToast(t('profile.passwordChanged'), 'success');
        } catch (err) {
            showToast(err.message, 'error');
        } finally {
            btn.disabled = false;
        }
    });

    // Danger Zone: Delete Account Modal (Password for legacy accounts; Username or DELETE for Google passwordless accounts)
    document.getElementById('btn-delete-account')?.addEventListener('click', () => {
        const hasPwd = Boolean(profile?.hasLocalPassword);
        const desc = document.createElement('p');
        desc.style.margin = '0';
        desc.style.lineHeight = '1.6';
        desc.textContent = hasPwd
            ? t('profile.deleteAccountConfirm')
            : t('profile.deleteGoogleConfirm', { username: profile?.username || 'DELETE' });

        const inputLabel = document.createElement('label');
        inputLabel.textContent = hasPwd
            ? t('profile.currentPassword')
            : t('profile.deleteConfirmLabel', { username: profile?.username || 'DELETE' });
        const confirmInput = document.createElement('input');
        confirmInput.type = hasPwd ? 'password' : 'text';
        confirmInput.className = 'nm-input';
        confirmInput.autocomplete = hasPwd ? 'current-password' : 'off';
        if (!hasPwd) confirmInput.placeholder = profile?.username || 'DELETE';

        const field = document.createElement('div');
        field.className = 'nm-field';
        field.append(inputLabel, confirmInput);

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'nm-btn';
        cancelBtn.textContent = t('common.cancel');
        cancelBtn.addEventListener('click', () => modals.close());

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'nm-btn nm-btn-danger';
        delBtn.textContent = t('profile.deleteAccountBtn');
        delBtn.addEventListener('click', async () => {
            const val = confirmInput.value.trim();
            if (!val) return;
            delBtn.disabled = true;
            try {
                stopHeartbeat();
                await apiRequest('/api/auth/account', {
                    method: 'DELETE',
                    body: hasPwd ? { currentPassword: confirmInput.value } : { confirmText: val },
                    skipAuthRedirect: true
                });
                modals.close();
                window.location.href = '/login';
            } catch (err) {
                showToast(err.message, 'error');
                delBtn.disabled = false;
            }
        });

        modals.open(t('profile.dangerTitle'), [desc, field], [cancelBtn, delBtn]);
        setTimeout(() => confirmInput.focus(), 30);
    });
}

async function init() {
    applyI18n(document);
    bindEvents();

    const params = new URLSearchParams(window.location.search);
    if (params.get('linked') === '1') {
        showToast(t('profile.googleLinkedSuccess'), 'success');
    } else if (params.get('error') === 'google_already_bound') {
        showToast(t('profile.googleAlreadyBound'), 'error');
    } else if (params.get('error') === 'google_not_configured') {
        showToast(t('auth.googleNotConfigured'), 'warning');
    }

    try {
        profile = await apiRequest('/api/auth/profile');
        document.documentElement.setAttribute('data-theme', profile.preferredTheme === 'light' ? 'light' : 'dark');
        localStorage.setItem('nodemind_theme', profile.preferredTheme === 'light' ? 'light' : 'dark');
        setLang(profile.preferredLanguage || 'zh-TW');
        renderProfile();
    } catch (err) {
        showToast(err.message || t('err.UNKNOWN'), 'error');
    }
}

document.addEventListener('DOMContentLoaded', init);
