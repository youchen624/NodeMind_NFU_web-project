import { applyI18n, onLangChange, t } from './i18n.js';
import { apiRequest, showToast } from './api.js';
import { ModalManager } from './modals.js';
import { initPublicNavChrome, renderPublicDiagramCard, renderPaginationBar, closePublicMenus } from './explore.js';

const PAGE_SIZE = 12;

function initPublicProfilePage() {
    const shell = document.querySelector('[data-page="public-profile"]');
    if (!shell) return;

    const slug = (shell.dataset.profileSlug || '').trim();
    const modals = new ModalManager();
    const gridEl = document.getElementById('profile-diagrams-grid');
    const paginationEl = document.getElementById('profile-diagrams-pagination');
    const countEl = document.getElementById('public-profile-count');

    let currentPage = 1;
    let lastData = null;

    function readPageFromUrl() {
        const params = new URLSearchParams(window.location.search);
        const p = parseInt(params.get('page') || '1', 10);
        currentPage = Number.isFinite(p) && p >= 1 ? p : 1;
    }

    function writePageToUrl() {
        const params = new URLSearchParams();
        if (currentPage > 1) params.set('page', String(currentPage));
        const qs = params.toString();
        const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
        window.history.replaceState(null, '', nextUrl);
    }

    function renderList(data) {
        closePublicMenus();
        lastData = data;
        if (!gridEl) return;
        gridEl.replaceChildren();

        const diagrams = data?.diagrams;
        if (countEl && diagrams) {
            countEl.textContent = String(diagrams.totalCount);
        }

        if (!diagrams || !diagrams.items || diagrams.items.length === 0) {
            gridEl.className = 'nm-mgr-empty-wrap';
            const empty = document.createElement('div');
            empty.className = 'nm-empty-state';
            const h = document.createElement('h3');
            h.textContent = t('publicProfile.noDiagrams');
            empty.appendChild(h);
            gridEl.appendChild(empty);
            renderPaginationBar(paginationEl, { page: 1, totalPages: 1, totalCount: 0, onPageChange: () => {} });
            return;
        }

        gridEl.className = 'nm-mgr-grid nm-explore-grid';
        for (const item of diagrams.items) {
            gridEl.appendChild(renderPublicDiagramCard(item, {
                modals,
                showAuthor: false,
                onChanged: () => fetchProfileDiagrams()
            }));
        }

        renderPaginationBar(paginationEl, {
            page: diagrams.page,
            totalPages: diagrams.totalPages,
            totalCount: diagrams.totalCount,
            onPageChange: (nextPage) => {
                currentPage = nextPage;
                writePageToUrl();
                fetchProfileDiagrams();
                window.scrollTo({ top: 0, behavior: 'smooth' });
            }
        });
    }

    async function fetchProfileDiagrams() {
        if (!slug) return;
        try {
            const data = await apiRequest(
                `/api/public/users/${encodeURIComponent(slug)}?page=${currentPage}&pageSize=${PAGE_SIZE}`,
                { skipAuthRedirect: true }
            );
            currentPage = data?.diagrams?.page || 1;
            writePageToUrl();
            renderList(data);
        } catch (err) {
            showToast(err.message || t('err.UNKNOWN'), 'error');
        }
    }

    document.getElementById('btn-copy-this-profile')?.addEventListener('click', async () => {
        const url = `${window.location.origin}/u/${encodeURIComponent(slug)}`;
        try {
            await navigator.clipboard.writeText(url);
            showToast(t('profile.publicLinkCopied'), 'success');
        } catch {
            showToast(url, 'info');
        }
    });

    window.addEventListener('popstate', () => {
        readPageFromUrl();
        fetchProfileDiagrams();
    });

    onLangChange(() => {
        if (lastData) renderList(lastData);
    });

    applyI18n(document);
    initPublicNavChrome();
    readPageFromUrl();
    fetchProfileDiagrams();
}

document.addEventListener('DOMContentLoaded', initPublicProfilePage);
