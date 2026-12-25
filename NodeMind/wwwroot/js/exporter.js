import { t, getLang } from './i18n.js';
import { apiRequest, showToast } from './api.js';
import {
    getEffectiveBox,
    groupParallelEdges,
    computeEdgeGeometry,
    getStrokeDashArray,
    wrapTextLines,
    measureTextWidth,
    getDescendantIds,
    getDirectChildren,
    computeNodesBoundingBox
} from './geometry.js';

const MAX_EXPORT_PREVIEW_DEPTH = 16;
const MAX_PNG_DIMENSION = 8192;
const MAX_PNG_PIXELS = 48_000_000;
const EXPORT_FONT_FAMILY = 'Inter, "Noto Sans TC", "Microsoft JhengHei", system-ui, -apple-system, sans-serif';

function xmlEscape(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function colorKey(color) {
    return String(color || 'default').replace(/[^a-zA-Z0-9]/g, '_');
}

function resolveCssValue(val, css, fallback) {
    const raw = String(val ?? '').trim();
    if (!raw) return fallback;
    const m = /^var\(\s*(--[a-zA-Z0-9-_]+)(?:\s*,\s*([^)]+))?\s*\)$/.exec(raw);
    if (m) {
        const resolved = css ? css.getPropertyValue(m[1]).trim() : '';
        return resolved || (m[2] ? m[2].trim() : fallback);
    }
    return raw;
}

function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeFileName(title, ext) {
    const cleaned = String(title || 'nodemind')
        .replace(/[\\/:*?"<>|]+/g, '_')
        .trim()
        .slice(0, 80) || 'nodemind';
    return `${cleaned}.${ext}`;
}

export function exportDiagramJson(storeOrDiagram) {
    const d = storeOrDiagram?.diagram ? storeOrDiagram.diagram : storeOrDiagram;
    if (!d) return;

    if (storeOrDiagram?.isDirty) {
        showToast(t('export.unsavedNotice'), 'warning');
    }

    const theme = document.documentElement.getAttribute('data-theme') || 'dark';
    const payload = {
        schemaVersion: '2.1',
        exportedAt: new Date().toISOString(),
        theme,
        language: getLang(),
        title: d.title,
        description: d.description,
        backgroundColor: d.backgroundColor,
        gridEnabled: d.gridEnabled,
        gridSnapEnabled: d.gridSnapEnabled,
        gridSize: d.gridSize,
        gridStyle: d.gridStyle,
        defaultEdgeCurve: d.defaultEdgeCurve,
        defaultEdgeLineStyle: d.defaultEdgeLineStyle,
        defaultEdgeArrowType: d.defaultEdgeArrowType,
        viewportX: d.viewportX,
        viewportY: d.viewportY,
        viewportZoom: d.viewportZoom,
        nodes: d.nodes,
        edges: d.edges
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    triggerDownload(blob, safeFileName(d.title, 'json'));
    showToast(t('export.jsonDone'), 'success');
}

async function fetchExternalAsDataUri(url) {
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const blob = await res.blob();
    return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
}

function isDefaultContainerPlaceholderTitle(title) {
    const clean = (title || '').trim();
    return !clean || clean === '群組容器' || clean === 'Group Container' || clean === '容器';
}

/**
 * Core shared standalone SVG builder used by BOTH SVG export AND PNG rasterization!
 * - Automatically excludes all sticky-note marker objects (`nodeType === 'sticky'`).
 * - NEVER skips deep nested text via screen-pixel LOD (renders up to MAX_EXPORT_PREVIEW_DEPTH = 16).
 * - Guarantees globally unique <clipPath> and <marker> IDs (`nm-exp-{seq}-...`) so nested SVGs never collide.
 * - Resolves every CSS `var(--...)` into concrete hex/rgba colors so Blob->Canvas rasterization never loses styling.
 * - Tracks `minEffectiveFontPx` across all nested <svg viewBox> scales so PNG export can boost scale automatically.
 */
export async function buildStandaloneSvgPayload(storeOrDiagram, { stripUnsafeExternalImages = false } = {}) {
    const isStore = Boolean(storeOrDiagram?.diagram);
    const d = isStore ? storeOrDiagram.diagram : storeOrDiagram;
    if (!d) return null;

    const shareToken = isStore ? storeOrDiagram.shareToken : null;
    const scopeParentId = isStore ? (storeOrDiagram.currentScopeParentId || null) : null;

    const css = typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement) : null;
    const bgFill = resolveCssValue(d.backgroundColor, css, resolveCssValue('var(--bg-canvas)', css, '#0b1120'));
    const textPrimary = resolveCssValue('var(--text-primary)', css, '#f1f5f9');
    const textMuted = resolveCssValue('var(--text-muted)', css, '#94a3b8');
    const edgeLabelBg = resolveCssValue('var(--edge-label-bg)', css, 'rgba(15,23,42,0.92)');
    const defaultEdgeColor = resolveCssValue('var(--edge-default-color)', css, '#94a3b8');
    const defaultBorderColor = resolveCssValue('var(--node-default-border)', css, '#38bdf8');

    // Exclude sticky-note markers from SVG & PNG exports (Requirement 8)
    const exportableNodes = (d.nodes || []).filter(n => n.nodeType !== 'sticky');
    const scopeNodes = getDirectChildren(exportableNodes, scopeParentId);
    const scopeNodeIds = new Set(scopeNodes.map(n => n.id));
    const scopeEdges = (d.edges || []).filter(e => scopeNodeIds.has(e.sourceNodeId) && scopeNodeIds.has(e.targetNodeId));

    const imageHrefMap = new Map();
    const corsSkippedNodeIds = new Set();
    let corsFallbackCount = 0;

    for (const node of exportableNodes) {
        if (node.nodeType === 'container') continue;
        if (node.imageSourceType === 'upload' && node.imageFileName) {
            try {
                const q = shareToken ? `?shareToken=${encodeURIComponent(shareToken)}` : '';
                const res = await apiRequest(`/api/diagrams/${d.id}/images/${encodeURIComponent(node.imageFileName)}/data-uri${q}`, { skipAuthRedirect: true });
                if (res?.dataUri) imageHrefMap.set(node.id, res.dataUri);
            } catch {
                // Skip missing server file
            }
        } else if (node.imageSourceType === 'url' && node.imageExternalUrl) {
            try {
                imageHrefMap.set(node.id, await fetchExternalAsDataUri(node.imageExternalUrl));
            } catch {
                corsFallbackCount++;
                if (stripUnsafeExternalImages) {
                    corsSkippedNodeIds.add(node.id);
                } else {
                    imageHrefMap.set(node.id, node.imageExternalUrl);
                }
            }
        }
    }

    const baseBox = computeNodesBoundingBox(scopeNodes, scopeEdges);
    let minX = baseBox.x;
    let minY = baseBox.y;
    let maxX = baseBox.x + baseBox.w;
    let maxY = baseBox.y + baseBox.h;

    const expandBox = (x, y) => {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
    };

    const scopeById = new Map(scopeNodes.map(n => [n.id, n]));
    const scopePar = groupParallelEdges(scopeEdges);
    for (const edge of scopeEdges) {
        const src = scopeById.get(edge.sourceNodeId);
        const tgt = scopeById.get(edge.targetNodeId);
        if (!src || !tgt) continue;
        const info = scopePar.get(edge.id) || { index: 0, count: 1 };
        const geom = computeEdgeGeometry(edge, src, tgt, info);
        expandBox(geom.labelX - 70, geom.labelY - 30);
        expandBox(geom.labelX + 70, geom.labelY + 30);
        if (edge.sourceNodeId === edge.targetNodeId) {
            const b = getEffectiveBox(src);
            const r = 60 + info.index * 28;
            expandBox(b.x - r, b.y - r);
            expandBox(b.x + b.w + r, b.y + b.h + r);
        }
    }

    const pad = 44;
    const vbX = Math.floor(minX - pad);
    const vbY = Math.floor(minY - pad);
    const vbW = Math.max(200, Math.ceil((maxX - minX) + pad * 2));
    const vbH = Math.max(150, Math.ceil((maxY - minY) + pad * 2));

    let uidSeq = 0;
    const nextUid = (prefix) => `nm-exp-${++uidSeq}-${prefix}`;

    let minEffectiveFontPx = Infinity;
    let maxRenderedDepth = 0;
    const recordFontSize = (fs, scale) => {
        const eff = fs * scale;
        if (eff > 0 && eff < minEffectiveFontPx) {
            minEffectiveFontPx = eff;
        }
    };

    const defsParts = [];
    const markerMap = new Map();
    const ensureMarkerKey = (rawColor) => {
        const concrete = resolveCssValue(rawColor, css, defaultEdgeColor);
        const k = colorKey(concrete);
        if (!markerMap.has(k)) {
            const endId = nextUid(`arrow-end-${k}`);
            const startId = nextUid(`arrow-start-${k}`);
            defsParts.push(
                `<marker id="${endId}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">` +
                `<path d="M 0 1.2 L 9.2 5 L 0 8.8 z" fill="${xmlEscape(concrete)}" /></marker>`
            );
            defsParts.push(
                `<marker id="${startId}" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="7" markerHeight="7" orient="auto">` +
                `<path d="M 10 1.2 L 0.8 5 L 10 8.8 z" fill="${xmlEscape(concrete)}" /></marker>`
            );
            markerMap.set(k, { endId, startId, concrete });
        }
        return markerMap.get(k);
    };

    const renderShapeSvg = (node, b, fill, stroke, sw, dashAttr) => {
        const shape = node.shape === 'container' ? 'rounded' : node.shape;
        if (shape === 'ellipse') {
            return `<ellipse cx="${b.x + b.w / 2}" cy="${b.y + b.h / 2}" rx="${b.w / 2}" ry="${b.h / 2}" fill="${xmlEscape(fill)}" stroke="${xmlEscape(stroke)}" stroke-width="${sw}"${dashAttr} />`;
        }
        if (shape === 'diamond') {
            const pts = `${b.x + b.w / 2},${b.y} ${b.x + b.w},${b.y + b.h / 2} ${b.x + b.w / 2},${b.y + b.h} ${b.x},${b.y + b.h / 2}`;
            return `<polygon points="${pts}" fill="${xmlEscape(fill)}" stroke="${xmlEscape(stroke)}" stroke-width="${sw}"${dashAttr} />`;
        }
        if (shape === 'pill') {
            const r = Math.min(b.w, b.h) / 2;
            return `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${r}" ry="${r}" fill="${xmlEscape(fill)}" stroke="${xmlEscape(stroke)}" stroke-width="${sw}"${dashAttr} />`;
        }
        if (shape === 'rect') {
            return `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="${xmlEscape(fill)}" stroke="${xmlEscape(stroke)}" stroke-width="${sw}"${dashAttr} />`;
        }
        const r = Math.min(node.borderRadius ?? 8, b.w / 2, b.h / 2);
        return `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${r}" ry="${r}" fill="${xmlEscape(fill)}" stroke="${xmlEscape(stroke)}" stroke-width="${sw}"${dashAttr} />`;
    };

    const renderCheckBadgeSvg = (node, b) => {
        if (!node.isChecked || b.w < 34 || b.h < 28) return '';
        const size = 16;
        const inset = node.shape === 'diamond' ? Math.min(18, b.w * 0.16) : (node.shape === 'ellipse' ? 12 : 7);
        const cx = b.x + b.w - size - inset;
        const cy = b.y + b.h - size - inset;
        return `<g>` +
            `<rect x="${cx}" y="${cy}" width="${size}" height="${size}" rx="4.5" fill="#10b981" stroke="#059669" stroke-width="1.2" />` +
            `<path d="M ${cx + 3.5} ${cy + 8.3} L ${cx + 6.7} ${cy + 11.4} L ${cx + 12.6} ${cy + 4.9}" fill="none" stroke="#ffffff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" />` +
            `</g>`;
    };

    const renderTextSvg = (node, b, areaTop, areaH, textColor, currentScale) => {
        if (!node.title || !node.title.trim()) return '';
        const fs = Math.max(10, Math.min(72, Number(node.fontSize) || 14));
        recordFontSize(fs, currentScale);
        const lh = fs * 1.28;
        const hPad = node.shape === 'diamond' ? b.w * 0.28 : (node.shape === 'ellipse' ? b.w * 0.16 : 12);
        const lines = wrapTextLines(node.title, Math.max(28, b.w - hPad * 2), fs, Math.max(1, Math.floor((areaH - 6) / lh)));
        const totalH = lines.length * lh;
        const startY = areaTop + (areaH - totalH) / 2 + fs * 0.85;
        const tspans = lines.map((ln, idx) =>
            `<tspan x="${b.x + b.w / 2}" dy="${idx === 0 ? 0 : lh}">${xmlEscape(ln)}</tspan>`
        ).join('');
        return `<text x="${b.x + b.w / 2}" y="${startY}" text-anchor="middle" fill="${xmlEscape(textColor)}" font-size="${fs}" font-weight="500" font-family="${xmlEscape(EXPORT_FONT_FAMILY)}">${tspans}</text>`;
    };

    const renderEdgeSvg = (edge, geom, currentScale) => {
        const mk = ensureMarkerKey(edge.color || defaultEdgeColor);
        const sw = edge.strokeWidth || 2;
        const dash = getStrokeDashArray(edge.lineStyle, sw);
        const attrs = [
            `d="${geom.d}"`,
            `fill="none"`,
            `stroke="${xmlEscape(mk.concrete)}"`,
            `stroke-width="${sw}"`,
            `stroke-linecap="round"`,
            `stroke-linejoin="round"`
        ];
        if (dash) attrs.push(`stroke-dasharray="${dash}"`);
        if (edge.arrowType === 'forward' || edge.arrowType === 'both') attrs.push(`marker-end="url(#${mk.endId})"`);
        if (edge.arrowType === 'backward' || edge.arrowType === 'both') attrs.push(`marker-start="url(#${mk.startId})"`);

        let labelSvg = '';
        if (edge.label && edge.label.trim()) {
            const fs = 12;
            recordFontSize(fs, currentScale);
            const textW = measureTextWidth(edge.label, fs);
            const boxW = textW + 16;
            const boxH = 22;
            labelSvg =
                `<rect x="${geom.labelX - boxW / 2}" y="${geom.labelY - boxH / 2}" width="${boxW}" height="${boxH}" rx="5" fill="${xmlEscape(edgeLabelBg)}" stroke="${xmlEscape(mk.concrete)}" stroke-width="0.9" />` +
                `<text x="${geom.labelX}" y="${geom.labelY + 4}" text-anchor="middle" fill="${xmlEscape(textPrimary)}" font-size="${fs}" font-weight="500" font-family="${xmlEscape(EXPORT_FONT_FAMILY)}">${xmlEscape(edge.label)}</text>`;
        }
        return `<g><path ${attrs.join(' ')} />${labelSvg}</g>`;
    };

    const renderNodeSvg = (node, depth = 0, visited = new Set(), currentScale = 1) => {
        if (depth > maxRenderedDepth) maxRenderedDepth = depth;
        const b = getEffectiveBox(node);
        const rawFill = resolveCssValue(node.fillColor, css, '#1e293b');
        const fill = (!rawFill || rawFill === 'transparent' || rawFill === 'none') ? 'none' : rawFill;
        const stroke = node.borderStyle === 'none' ? 'none' : resolveCssValue(node.borderColor, css, defaultBorderColor);
        const sw = node.borderStyle === 'none' ? 0 : (node.borderWidth ?? 2);
        const dash = getStrokeDashArray(node.borderStyle, sw);
        const dashAttr = dash ? ` stroke-dasharray="${dash}"` : '';
        const textColor = resolveCssValue(node.textColor, css, textPrimary);

        // Container Node: Expanded -> Nested standard <svg viewBox>; ALWAYS renders inner text (no LOD drop!)
        if (node.nodeType === 'container') {
            const directKids = getDirectChildren(exportableNodes, node.id);
            const totalDesc = getDescendantIds(exportableNodes, node.id).size;

            if (!node.isCollapsed && depth < MAX_EXPORT_PREVIEW_DEPTH && !visited.has(node.id)) {
                const nextVisited = new Set(visited);
                nextVisited.add(node.id);
                const r = Math.min(node.borderRadius ?? 8, b.w / 2, b.h / 2);
                const hasCustomTitle = !isDefaultContainerPlaceholderTitle(node.title);
                const headerFs = Math.max(10, Math.min(72, Number(node.fontSize) || 14));
                const headerH = hasCustomTitle ? Math.min(b.h * 0.48, Math.max(30, headerFs * 1.38 + 10)) : 6;
                const innerX = b.x + 6;
                const innerY = b.y + headerH + (hasCustomTitle ? 4 : 0);
                const innerW = Math.max(20, b.w - 12);
                const innerH = Math.max(16, b.h - headerH - (hasCustomTitle ? 10 : 12));

                let innerSvgStr = '';
                if (directKids.length > 0) {
                    const childIds = new Set(directKids.map(c => c.id));
                    const childEdges = (d.edges || []).filter(e => childIds.has(e.sourceNodeId) && childIds.has(e.targetNodeId));
                    const rawBbox = computeNodesBoundingBox(directKids, childEdges);
                    // Add generous padding so large titles, check badges, and edge labels never clip at inner viewBox edge
                    const padIn = 14;
                    const bbox = {
                        x: rawBbox.x - padIn,
                        y: rawBbox.y - padIn,
                        w: Math.max(60, rawBbox.w + padIn * 2),
                        h: Math.max(40, rawBbox.h + padIn * 2)
                    };
                    const vbScale = Math.min(innerW / bbox.w, innerH / bbox.h);
                    const nextScale = currentScale * vbScale;
                    const childById = new Map(directKids.map(c => [c.id, c]));
                    const childPar = groupParallelEdges(childEdges);

                    const cEdgesSvg = childEdges.map(ce => {
                        const cs = childById.get(ce.sourceNodeId);
                        const ct = childById.get(ce.targetNodeId);
                        if (!cs || !ct) return '';
                        return renderEdgeSvg(ce, computeEdgeGeometry(ce, cs, ct, childPar.get(ce.id)), nextScale);
                    }).join('');

                    const cNodesSvg = directKids
                        .slice()
                        .sort((a, c) => (a.zIndex || 0) - (c.zIndex || 0))
                        .map(k => renderNodeSvg(k, depth + 1, nextVisited, nextScale))
                        .join('');

                    innerSvgStr = `<svg x="${innerX}" y="${innerY}" width="${innerW}" height="${innerH}" viewBox="${bbox.x} ${bbox.y} ${bbox.w} ${bbox.h}" preserveAspectRatio="xMidYMid meet">${cEdgesSvg}${cNodesSvg}</svg>`;
                }

                let headerSvg = '';
                if (hasCustomTitle) {
                    recordFontSize(headerFs, currentScale);
                    const hdrClipId = nextUid('hdr');
                    defsParts.push(`<clipPath id="${hdrClipId}"><rect x="${b.x + 8}" y="${b.y}" width="${Math.max(20, b.w - 16)}" height="${headerH}" /></clipPath>`);
                    headerSvg =
                        `<line x1="${b.x}" y1="${b.y + headerH}" x2="${b.x + b.w}" y2="${b.y + headerH}" stroke="${xmlEscape(stroke === 'none' ? '#64748b' : stroke)}" stroke-width="1" opacity="0.45" />` +
                        `<text x="${b.x + 12}" y="${b.y + headerH / 2 + headerFs * 0.35}" fill="${xmlEscape(textColor)}" font-size="${headerFs}" font-weight="600" font-family="${xmlEscape(EXPORT_FONT_FAMILY)}" clip-path="url(#${hdrClipId})">${xmlEscape(node.title)}</text>`;
                }

                return `<g>` +
                    `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${r}" ry="${r}" fill="${xmlEscape(fill)}" stroke="${xmlEscape(stroke)}" stroke-width="${sw}"${dashAttr} />` +
                    headerSvg +
                    `<rect x="${innerX}" y="${innerY}" width="${innerW}" height="${innerH}" rx="${Math.max(2, r - 3)}" fill="rgba(15,23,42,0.22)" />` +
                    innerSvgStr +
                    renderCheckBadgeSvg(node, b) +
                    `</g>`;
            }

            let badgeSvg = '';
            if (node.showChildBadge !== false) {
                const badgeText = `▣ ${totalDesc}`;
                const badgeW = Math.max(36, measureTextWidth(badgeText, 10.5) + 12);
                const badgeH = 18;
                const bx = node.isChecked ? Math.max(b.x + 6, b.x + b.w - badgeW - 30) : (b.x + b.w - badgeW - 6);
                const by = b.y + b.h - badgeH - 6;
                badgeSvg =
                    `<rect x="${bx}" y="${by}" width="${badgeW}" height="${badgeH}" rx="9" fill="rgba(56,189,248,0.2)" stroke="rgba(56,189,248,0.55)" stroke-width="1" />` +
                    `<text x="${bx + badgeW / 2}" y="${by + 12.5}" text-anchor="middle" fill="${xmlEscape(textColor)}" font-size="10.5" font-weight="600" font-family="${xmlEscape(EXPORT_FONT_FAMILY)}">${xmlEscape(badgeText)}</text>`;
            }

            return `<g>${renderShapeSvg(node, b, fill, stroke, sw, dashAttr)}${renderTextSvg(node, b, b.y, b.h, textColor, currentScale)}${badgeSvg}${renderCheckBadgeSvg(node, b)}</g>`;
        }

        // Normal & Image nodes
        const parts = [renderShapeSvg(node, b, fill, stroke, sw, dashAttr)];
        const hasTitle = Boolean(node.title && node.title.trim().length > 0);
        let textTop = b.y;
        let textH = b.h;
        const imgHref = imageHrefMap.get(node.id);
        if (imgHref || corsSkippedNodeIds.has(node.id)) {
            const imgPad = Math.max(2, sw);
            const imgH = hasTitle ? Math.max(24, b.h * 0.68 - imgPad) : Math.max(24, b.h - imgPad * 2);
            const imgW = Math.max(24, b.w - imgPad * 2);
            const r = node.shape === 'rect' ? 0 : Math.max(0, (node.borderRadius ?? 8) - 2);
            if (imgHref) {
                const clipId = nextUid('img');
                defsParts.push(`<clipPath id="${clipId}"><rect x="${b.x + imgPad}" y="${b.y + imgPad}" width="${imgW}" height="${imgH}" rx="${r}" ry="${r}" /></clipPath>`);
                const ratio = node.imageFit === 'cover' ? 'xMidYMid slice' : 'xMidYMid meet';
                parts.push(`<image href="${xmlEscape(imgHref)}" x="${b.x + imgPad}" y="${b.y + imgPad}" width="${imgW}" height="${imgH}" preserveAspectRatio="${ratio}" clip-path="url(#${clipId})" />`);
            } else {
                parts.push(`<rect x="${b.x + imgPad}" y="${b.y + imgPad}" width="${imgW}" height="${imgH}" rx="${r}" ry="${r}" fill="rgba(148,163,184,0.12)" stroke="rgba(148,163,184,0.4)" stroke-dasharray="4 3" />`);
                parts.push(`<text x="${b.x + imgPad + imgW / 2}" y="${b.y + imgPad + imgH / 2 + 4}" text-anchor="middle" fill="${xmlEscape(textMuted)}" font-size="11" font-family="${xmlEscape(EXPORT_FONT_FAMILY)}">IMG</text>`);
            }
            textTop = b.y + imgPad + imgH;
            textH = Math.max(20, b.y + b.h - textTop);
        }

        parts.push(renderTextSvg(node, b, textTop, textH, textColor, currentScale));
        parts.push(renderCheckBadgeSvg(node, b));
        return `<g>${parts.join('')}</g>`;
    };

    const edgeSvgs = scopeEdges.map(edge => {
        const src = scopeById.get(edge.sourceNodeId);
        const tgt = scopeById.get(edge.targetNodeId);
        if (!src || !tgt) return '';
        return renderEdgeSvg(edge, computeEdgeGeometry(edge, src, tgt, scopePar.get(edge.id)), 1);
    }).join('\n  ');

    const nodeSvgs = scopeNodes
        .slice()
        .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0))
        .map(n => renderNodeSvg(n, 0, new Set(), 1))
        .join('\n  ');

    const svgSource = `<?xml version="1.0" encoding="UTF-8"?>\n` +
        `<svg xmlns="http://www.w3.org/2000/svg" width="${vbW}" height="${vbH}" viewBox="${vbX} ${vbY} ${vbW} ${vbH}">\n` +
        `  <defs>\n    ${defsParts.join('\n    ')}\n  </defs>\n` +
        `  <rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="${xmlEscape(bgFill)}" />\n` +
        `  ${edgeSvgs}\n` +
        `  ${nodeSvgs}\n` +
        `</svg>`;

    return {
        svgSource,
        vbW,
        vbH,
        bgFill,
        title: d.title,
        corsFallbackCount,
        minEffectiveFontPx: Number.isFinite(minEffectiveFontPx) ? minEffectiveFontPx : null,
        maxRenderedDepth
    };
}

export async function exportDiagramSvg(storeOrDiagram) {
    const isStore = Boolean(storeOrDiagram?.diagram);
    if (isStore && storeOrDiagram.isDirty) {
        showToast(t('export.unsavedNotice'), 'warning');
    }

    const res = await buildStandaloneSvgPayload(storeOrDiagram, { stripUnsafeExternalImages: false });
    if (!res) return;

    const blob = new Blob([res.svgSource], { type: 'image/svg+xml;charset=utf-8' });
    triggerDownload(blob, safeFileName(res.title, 'svg'));

    if (res.corsFallbackCount > 0) {
        showToast(t('export.svgCorsWarn'), 'warning', 5200);
    } else {
        showToast(t('export.svgDone'), 'success');
    }
}

export function computeAdaptivePngScale(vbW, vbH, minEffectiveFontPx, baseScale = 2) {
    let desiredScale = Math.max(2, Number(baseScale) || 2);
    if (Number.isFinite(minEffectiveFontPx) && minEffectiveFontPx > 0) {
        // Aim for at least 11px rendered glyph height for deepest nested labels, up to 4x
        const boost = Math.ceil(11 / minEffectiveFontPx);
        desiredScale = Math.max(desiredScale, Math.min(4, boost));
    }

    let effectiveScale = desiredScale;
    let outW = Math.round(vbW * effectiveScale);
    let outH = Math.round(vbH * effectiveScale);
    let scaledDown = false;

    if (outW > MAX_PNG_DIMENSION || outH > MAX_PNG_DIMENSION) {
        const ratio = Math.min(MAX_PNG_DIMENSION / outW, MAX_PNG_DIMENSION / outH);
        effectiveScale *= ratio;
        outW = Math.max(1, Math.round(vbW * effectiveScale));
        outH = Math.max(1, Math.round(vbH * effectiveScale));
        scaledDown = true;
    }
    if (outW * outH > MAX_PNG_PIXELS) {
        const ratio = Math.sqrt(MAX_PNG_PIXELS / (outW * outH));
        effectiveScale *= ratio;
        outW = Math.max(1, Math.round(vbW * effectiveScale));
        outH = Math.max(1, Math.round(vbH * effectiveScale));
        scaledDown = true;
    }

    const deepestTextStillSmall = Number.isFinite(minEffectiveFontPx) && (minEffectiveFontPx * effectiveScale < 7.5);
    return { effectiveScale, outW, outH, scaledDown, deepestTextStillSmall };
}

export async function exportDiagramToPng(storeOrDiagram, { scale = 2 } = {}) {
    const isStore = Boolean(storeOrDiagram?.diagram);
    if (isStore && storeOrDiagram.isDirty) {
        showToast(t('export.unsavedNotice'), 'warning');
    }

    const res = await buildStandaloneSvgPayload(storeOrDiagram, { stripUnsafeExternalImages: true });
    if (!res) return;

    const { outW, outH, scaledDown, deepestTextStillSmall } = computeAdaptivePngScale(
        res.vbW, res.vbH, res.minEffectiveFontPx, scale
    );

    const svgBlob = new Blob([res.svgSource], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);
    try {
        const img = await new Promise((resolve, reject) => {
            const image = new Image();
            image.decoding = 'async';
            image.onload = () => resolve(image);
            image.onerror = () => reject(new Error('PNG_RENDER_FAILED'));
            image.src = svgUrl;
        });

        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.fillStyle = res.bgFill || '#0b1120';
        ctx.fillRect(0, 0, outW, outH);
        ctx.drawImage(img, 0, 0, outW, outH);

        const pngBlob = await new Promise((resolve, reject) => {
            canvas.toBlob((blob) => {
                if (blob) resolve(blob);
                else reject(new Error('PNG_BLOB_FAILED'));
            }, 'image/png');
        });

        triggerDownload(pngBlob, safeFileName(res.title, 'png'));
        if (res.corsFallbackCount > 0) {
            showToast(t('export.pngCorsWarn'), 'warning', 5200);
        } else if (deepestTextStillSmall) {
            showToast(t('export.pngDeepHint'), 'info', 5600);
        } else if (scaledDown) {
            showToast(t('export.pngScaledWarn'), 'info', 4600);
        } else {
            showToast(t('export.pngDone'), 'success');
        }
    } catch {
        showToast(t('export.pngFailed'), 'error');
    } finally {
        URL.revokeObjectURL(svgUrl);
    }
}
