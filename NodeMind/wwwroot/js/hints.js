// Reusable Collapsible & Click-to-Expand Hint Component with localStorage Persistence
import { t } from './i18n.js';

const STORAGE_KEY = 'nodemind.hintsCollapsed';

function isValidDomElement(el) {
    return Boolean(
        el &&
        typeof el === 'object' &&
        el.nodeType === 1 &&
        el.classList &&
        typeof el.classList.add === 'function'
    );
}

function readCollapseMap() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch {
        return {};
    }
}

function writeCollapseMap(map) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
    } catch {}
}

export function isHintCollapsed(hintId = 'global') {
    const map = readCollapseMap();
    return Boolean(map[hintId]);
}

export function setHintCollapsed(hintId = 'global', collapsed = true) {
    const map = readCollapseMap();
    map[hintId] = Boolean(collapsed);
    writeCollapseMap(map);
}

/**
 * Enhances a hint pill element (`#canvas-status-pill` etc.) so it is clickable to open a full
 * detail dialog (preventing truncation on mobile/narrow screens), displays an info indicator,
 * and collapses into a compact corner circular `i` button persisted in localStorage.
 */
export class CollapsibleHintController {
    constructor(pillElOrOptions, options = {}) {
        let targetEl = pillElOrOptions;
        let opts = options || {};

        // Accept both (pillEl, { hintId, mountParent, onOpenDetail }) and ({ container, ... })
        if (!isValidDomElement(targetEl) && targetEl && typeof targetEl === 'object' && 'container' in targetEl) {
            opts = { ...targetEl, ...opts };
            targetEl = targetEl.container;
        }

        this.pillEl = isValidDomElement(targetEl) ? targetEl : null;
        this.mountParent = isValidDomElement(opts.mountParent) ? opts.mountParent : null;
        this.hintId = opts.hintId || 'workspace-status';
        this.onOpenDetail = typeof opts.onOpenDetail === 'function' ? opts.onOpenDetail : null;
        this.currentText = '';
        this.textSpan = null;
        this.detailIcon = null;
        this.collapseBtn = null;
        this.infoBtn = null;
        this.collapsed = isHintCollapsed(this.hintId);

        if (!this.pillEl) {
            console.warn('[NodeMind] CollapsibleHintController: invalid target element, skipping initialization.', pillElOrOptions);
            return;
        }

        this.build();
    }

    build() {
        if (!isValidDomElement(this.pillEl)) return;

        this.pillEl.classList.add('nm-hint-pill-enhanced', 'nm-hint-pill-interactive');
        this.pillEl.setAttribute('role', 'button');
        this.pillEl.setAttribute('tabindex', '0');
        this.pillEl.setAttribute('aria-haspopup', 'dialog');
        this.pillEl.replaceChildren();

        this.textSpan = document.createElement('span');
        this.textSpan.className = 'nm-hint-text nm-hint-pill-text';

        this.detailIcon = document.createElement('span');
        this.detailIcon.className = 'nm-hint-detail-icon';
        this.detailIcon.setAttribute('aria-hidden', 'true');
        this.detailIcon.innerHTML = '<svg viewBox="0 0 20 20" width="14" height="14"><circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 9v4.5M10 6.5h.01" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

        this.collapseBtn = document.createElement('button');
        this.collapseBtn.type = 'button';
        this.collapseBtn.className = 'nm-hint-collapse-btn';
        this.collapseBtn.textContent = '×';
        this.collapseBtn.addEventListener('pointerdown', (e) => {
            e.stopPropagation();
        });
        this.collapseBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.setCollapsed(true);
        });

        this.pillEl.append(this.textSpan, this.detailIcon, this.collapseBtn);

        const triggerOpen = (e) => {
            if (e.target?.closest('.nm-hint-collapse-btn')) return;
            e.stopPropagation();
            this.openDetailDialog();
        };

        this.pillEl.addEventListener('pointerdown', (e) => {
            if (e.target?.closest('.nm-hint-collapse-btn')) return;
            e.stopPropagation();
        });
        this.pillEl.addEventListener('click', triggerOpen);
        this.pillEl.addEventListener('keydown', (e) => {
            if (e.target?.closest('.nm-hint-collapse-btn')) return;
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                this.openDetailDialog();
            }
        });

        // Compact corner circular 'i' trigger button placed in mountParent or pill's parentElement
        this.infoBtn = document.createElement('button');
        this.infoBtn.type = 'button';
        this.infoBtn.className = 'nm-hint-info-fab';
        this.infoBtn.textContent = 'i';
        this.infoBtn.setAttribute('aria-label', t('hint.expand'));
        this.infoBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.setCollapsed(false);
        });

        const host = this.mountParent || this.pillEl.parentElement;
        host?.appendChild(this.infoBtn);
        this.refreshLabels();
        this.applyState();
        this.bindPositionGuard();
    }

    openDetailDialog() {
        if (this.onOpenDetail) {
            this.onOpenDetail(this.currentText);
        }
    }

    bindPositionGuard() {
        this.syncSafePosition();
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            window.addEventListener('resize', () => this.syncSafePosition());
        }
        try {
            const toolbar = document.getElementById('floating-toolbar');
            if (toolbar && typeof ResizeObserver === 'function') {
                this._ro = new ResizeObserver(() => this.syncSafePosition());
                this._ro.observe(toolbar);
            }
        } catch {}
    }

    // Dynamically keeps the collapsed 'i' button & expanded hint pill clear of #floating-toolbar
    syncSafePosition() {
        if (!this.pillEl && !this.infoBtn) return;
        let safeLeft = 12;
        const isDesktop = typeof window === 'undefined' || window.innerWidth > 768;
        const toolbar = document.getElementById('floating-toolbar');
        if (isDesktop) {
            safeLeft = 14;
            if (toolbar && !toolbar.hidden) {
                const rect = typeof toolbar.getBoundingClientRect === 'function' ? toolbar.getBoundingClientRect() : null;
                const tbWidth = (rect && rect.width > 0) ? rect.width : (toolbar.offsetWidth || 46);
                if (tbWidth > 0) {
                    const tbLeft = toolbar.offsetLeft || 14;
                    safeLeft = Math.round(tbLeft + tbWidth + 14);
                }
            }
        }
        const px = `${safeLeft}px`;
        if (this.infoBtn?.style) this.infoBtn.style.left = px;
        if (this.pillEl?.style) this.pillEl.style.left = px;
    }

    refreshLabels() {
        if (this.pillEl) {
            const openTip = t('hint.openDialogTip');
            this.pillEl.title = openTip;
            this.pillEl.setAttribute('aria-label', this.currentText ? `${this.currentText} — ${openTip}` : openTip);
        }
        if (this.collapseBtn) {
            this.collapseBtn.title = t('hint.collapse');
            this.collapseBtn.setAttribute('aria-label', t('hint.collapse'));
        }
        if (this.infoBtn) {
            this.infoBtn.title = t('hint.expand');
            this.infoBtn.setAttribute('aria-label', t('hint.expand'));
        }
    }

    setText(text) {
        this.currentText = String(text ?? '');
        if (this.textSpan) {
            this.textSpan.textContent = this.currentText;
        } else if (this.pillEl) {
            this.pillEl.textContent = this.currentText;
        }
        this.refreshLabels();
    }

    setCollapsed(nextCollapsed) {
        this.collapsed = Boolean(nextCollapsed);
        setHintCollapsed(this.hintId, this.collapsed);
        this.applyState();
    }

    applyState() {
        if (this.pillEl) {
            this.pillEl.hidden = this.collapsed;
        }
        if (this.infoBtn) {
            this.infoBtn.hidden = !this.collapsed;
        }
    }
}
