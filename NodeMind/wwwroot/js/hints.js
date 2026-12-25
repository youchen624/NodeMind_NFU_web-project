// Reusable Collapsible Hint Component with localStorage Persistence (Requirement 14)
import { t } from './i18n.js';

const STORAGE_KEY = 'nodemind.hintsCollapsed';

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
 * Enhances a hint pill element (`#canvas-status-pill` etc.) so it displays a trailing
 * "Collapse" button and collapses into a compact corner circular `i` button persisted in localStorage.
 */
export class CollapsibleHintController {
    constructor(pillEl, { hintId = 'workspace-status' } = {}) {
        this.pillEl = pillEl;
        this.hintId = hintId;
        this.textSpan = null;
        this.collapseBtn = null;
        this.infoBtn = null;
        this.collapsed = isHintCollapsed(hintId);

        if (this.pillEl) {
            this.build();
        }
    }

    build() {
        this.pillEl.classList.add('nm-hint-pill-enhanced');
        this.pillEl.replaceChildren();

        this.textSpan = document.createElement('span');
        this.textSpan.className = 'nm-hint-pill-text';

        this.collapseBtn = document.createElement('button');
        this.collapseBtn.type = 'button';
        this.collapseBtn.className = 'nm-hint-collapse-btn';
        this.collapseBtn.textContent = '×';
        this.collapseBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.setCollapsed(true);
        });

        this.pillEl.append(this.textSpan, this.collapseBtn);

        // Compact corner circular 'i' trigger button placed right beside the pill in the workspace
        this.infoBtn = document.createElement('button');
        this.infoBtn.type = 'button';
        this.infoBtn.className = 'nm-hint-info-fab';
        this.infoBtn.textContent = 'i';
        this.infoBtn.setAttribute('aria-label', t('hint.expand'));
        this.infoBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.setCollapsed(false);
        });

        this.pillEl.parentElement?.appendChild(this.infoBtn);
        this.refreshLabels();
        this.applyState();
    }

    refreshLabels() {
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
        if (this.textSpan) {
            this.textSpan.textContent = text;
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
