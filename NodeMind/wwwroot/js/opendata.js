// Structured Data (JSON / XML) Safe Parser, Structure Detector & Auto-Layout Diagram Builder
// Security: Local file or pasted text only (NO remote URL fetching / SSRF),
// XML DTD/ENTITY rejection + DOMParser parsererror check, JSON prototype-pollution stripping,
// silent spatial geometry coordinate summarization, 2 MB size cap, configurable depth 2..8,
// default 150 / hard cap 300 nodes (groups + leaves combined).

import { createUuid } from './state.js';

export const OPENDATA_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
export const OPENDATA_MIN_DEPTH = 2;
export const OPENDATA_MAX_DEPTH = 8;
export const OPENDATA_DEFAULT_MAX_NODES = 150;
export const OPENDATA_HARD_MAX_NODES = 300;
export const OPENDATA_ALLOWED_EXTENSIONS = ['.json', '.xml'];

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const COMMON_ARRAY_KEYS = ['records', 'data', 'items', 'result', 'results', 'rows', 'list', 'entries', 'features', 'values'];
const TITLE_FIELD_HINTS = ['name', 'title', 'label', 'subject', 'station', '名稱', '標題', '站名', '機構名稱', '項目', '縣市', 'id'];
const NOTE_FIELD_HINTS = ['description', 'desc', 'summary', 'content', 'note', 'address', 'detail', '說明', '備註', '地址', '內容'];
const GEOJSON_GEOM_TYPES = new Set(['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon', 'GeometryCollection']);

const PALETTE = [
    { fill: '#1e293b', border: '#38bdf8', text: '#f1f5f9' },
    { fill: '#1e293b', border: '#818cf8', text: '#f1f5f9' },
    { fill: '#1e293b', border: '#10b981', text: '#f1f5f9' },
    { fill: '#1e293b', border: '#f59e0b', text: '#f1f5f9' },
    { fill: '#1e293b', border: '#f472b6', text: '#f1f5f9' },
    { fill: '#1e293b', border: '#2dd4bf', text: '#f1f5f9' }
];

// Subtle depth-graded shades for nested group containers (outer darker -> inner slightly lighter)
const DEPTH_GROUP_STYLES = [
    { fill: '#0f172a', border: '#38bdf8', text: '#f8fafc' },
    { fill: '#142036', border: '#818cf8', text: '#f1f5f9' },
    { fill: '#192942', border: '#10b981', text: '#f1f5f9' },
    { fill: '#1e324f', border: '#f59e0b', text: '#f1f5f9' },
    { fill: '#243a59', border: '#f472b6', text: '#f1f5f9' },
    { fill: '#2a4263', border: '#2dd4bf', text: '#f1f5f9' }
];

export function isAllowedOpenDataFileName(fileName) {
    if (!fileName || typeof fileName !== 'string') return true;
    const lower = fileName.trim().toLowerCase();
    return OPENDATA_ALLOWED_EXTENSIONS.some(ext => lower.endsWith(ext));
}

function isPlainObject(v) {
    return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function isPrimitive(v) {
    return v === null || v === undefined || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
}

function isScalarArray(arr) {
    return Array.isArray(arr) && arr.every(isPrimitive);
}

// Safely summarize GeoJSON geometry coordinates without expanding thousands of coordinate tuples into nodes
export function summarizeGeoGeometry(geom, depth = 0) {
    if (!isPlainObject(geom) || typeof geom.type !== 'string') return null;
    if (depth > 4) return `${geom.type} (...)`;

    if (geom.type === 'GeometryCollection' && Array.isArray(geom.geometries)) {
        const sub = geom.geometries.slice(0, 6).map(g => summarizeGeoGeometry(g, depth + 1)).filter(Boolean);
        const more = geom.geometries.length > 6 ? `, +${geom.geometries.length - 6} more` : '';
        return `GeometryCollection (${geom.geometries.length} geometries: ${sub.join('; ')}${more})`;
    }

    const coords = geom.coordinates;
    if (!Array.isArray(coords)) return geom.type;

    let vertexCount = 0;
    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;

    // Iterative stack traversal prevents stack overflow on deeply nested or huge geometries
    const stack = [coords];
    const MAX_SCAN = 200000;
    let scanned = 0;
    while (stack.length > 0 && scanned < MAX_SCAN) {
        const cur = stack.pop();
        if (!Array.isArray(cur)) continue;
        if (cur.length >= 2 && typeof cur[0] === 'number' && typeof cur[1] === 'number') {
            vertexCount++;
            scanned++;
            const lng = cur[0];
            const lat = cur[1];
            if (Number.isFinite(lng) && Number.isFinite(lat)) {
                if (lng < minLng) minLng = lng;
                if (lng > maxLng) maxLng = lng;
                if (lat < minLat) minLat = lat;
                if (lat > maxLat) maxLat = lat;
            }
        } else {
            for (let i = cur.length - 1; i >= 0; i--) {
                if (Array.isArray(cur[i])) stack.push(cur[i]);
            }
        }
    }

    const fmt = (n) => Number.isFinite(n) ? Number(n.toFixed(5)) : n;
    let detail = '';
    if (geom.type === 'Point' && vertexCount === 1) {
        detail = `[${fmt(minLng)}, ${fmt(minLat)}]`;
    } else {
        const parts = [];
        if (geom.type === 'Polygon') {
            parts.push(`rings: ${coords.length}`);
        } else if (geom.type === 'MultiPolygon') {
            const totalRings = coords.reduce((acc, poly) => acc + (Array.isArray(poly) ? poly.length : 0), 0);
            parts.push(`polygons: ${coords.length}`, `rings: ${totalRings}`);
        } else if (geom.type === 'MultiLineString') {
            parts.push(`lines: ${coords.length}`);
        }
        parts.push(`vertices: ${vertexCount}${scanned >= MAX_SCAN ? '+' : ''}`);
        if (Number.isFinite(minLng) && Number.isFinite(minLat)) {
            parts.push(`bbox: [${fmt(minLng)}, ${fmt(minLat)}, ${fmt(maxLng)}, ${fmt(maxLat)}]`);
        }
        detail = `(${parts.join(', ')})`;
    }
    return `${geom.type} ${detail}`.trim();
}

export function detectGeoJson(val) {
    if (!isPlainObject(val) || typeof val.type !== 'string') return null;
    if (val.type === 'FeatureCollection' && Array.isArray(val.features)) {
        return { kind: 'FeatureCollection', featureCount: val.features.length };
    }
    if (val.type === 'Feature' && (val.geometry !== undefined || val.properties !== undefined)) {
        return { kind: 'Feature', featureCount: 1 };
    }
    if (val.type === 'GeometryCollection' && Array.isArray(val.geometries)) {
        return { kind: 'GeometryCollection', featureCount: val.geometries.length };
    }
    if (GEOJSON_GEOM_TYPES.has(val.type) && Array.isArray(val.coordinates)) {
        return { kind: val.type, featureCount: 1 };
    }
    return null;
}

function sanitizeJsonValue(val, depth = 0, maxDepth = OPENDATA_MAX_DEPTH + 4) {
    if (val === null || val === undefined) return null;
    const tp = typeof val;
    if (tp === 'string' || tp === 'number' || tp === 'boolean') return val;

    // Immediately collapse GeoJSON geometry objects so huge coordinate arrays are never traversed/exploded
    if (isPlainObject(val) && typeof val.type === 'string' && GEOJSON_GEOM_TYPES.has(val.type)) {
        if (val.type === 'GeometryCollection' && Array.isArray(val.geometries)) {
            return {
                type: 'GeometryCollection',
                summary: summarizeGeoGeometry(val),
                geometries: val.geometries.slice(0, OPENDATA_HARD_MAX_NODES).map(g => ({
                    type: g?.type || 'Geometry',
                    summary: summarizeGeoGeometry(g) || ''
                }))
            };
        }
        if (Array.isArray(val.coordinates)) {
            return summarizeGeoGeometry(val);
        }
    }

    if (depth >= maxDepth) {
        try {
            const s = JSON.stringify(val);
            return s.length > 260 ? `${s.slice(0, 260)}…` : s;
        } catch {
            return '[Object]';
        }
    }

    if (Array.isArray(val)) {
        return val.map(item => sanitizeJsonValue(item, depth + 1, maxDepth));
    }

    if (tp === 'object') {
        const clean = {};
        for (const key of Object.keys(val)) {
            if (FORBIDDEN_KEYS.has(key)) continue;
            clean[key] = sanitizeJsonValue(val[key], depth + 1, maxDepth);
        }
        return clean;
    }
    return String(val);
}

function xmlElementToObject(el, depth = 0) {
    if (depth >= OPENDATA_MAX_DEPTH + 2) {
        const txt = (el.textContent || '').trim();
        return txt.length > 240 ? `${txt.slice(0, 240)}…` : txt;
    }

    const childEls = [];
    for (const node of Array.from(el.childNodes || [])) {
        if (node.nodeType === 1) childEls.push(node);
    }

    const attrs = el.attributes ? Array.from(el.attributes) : [];
    if (childEls.length === 0 && attrs.length === 0) {
        return (el.textContent || '').trim();
    }

    const obj = {};
    for (const attr of attrs) {
        const k = `@${attr.name}`;
        if (!FORBIDDEN_KEYS.has(attr.name) && !FORBIDDEN_KEYS.has(k)) {
            obj[k] = attr.value;
        }
    }

    if (childEls.length === 0) {
        const txt = (el.textContent || '').trim();
        if (txt) obj['#text'] = txt;
        return obj;
    }

    for (const child of childEls) {
        const tag = child.tagName || 'item';
        if (FORBIDDEN_KEYS.has(tag)) continue;
        const val = xmlElementToObject(child, depth + 1);
        if (Object.prototype.hasOwnProperty.call(obj, tag)) {
            if (!Array.isArray(obj[tag])) {
                obj[tag] = [obj[tag]];
            }
            obj[tag].push(val);
        } else {
            obj[tag] = val;
        }
    }

    return obj;
}

function xmlElementToTree(el, depth = 0) {
    const tag = el.tagName || 'item';
    const attrs = {};
    if (el.attributes) {
        for (const attr of Array.from(el.attributes)) {
            if (!FORBIDDEN_KEYS.has(attr.name)) {
                attrs[attr.name] = attr.value;
            }
        }
    }

    const childEls = [];
    let directText = '';
    for (const node of Array.from(el.childNodes || [])) {
        if (node.nodeType === 1) {
            if (!FORBIDDEN_KEYS.has(node.tagName || '')) {
                childEls.push(node);
            }
        } else if (node.nodeType === 3 || node.nodeType === 4) {
            const t = (node.nodeValue || '').trim();
            if (t) directText += (directText ? ' ' : '') + t;
        }
    }

    if (depth >= OPENDATA_MAX_DEPTH + 2) {
        const fallbackText = (el.textContent || '').trim();
        return {
            tag,
            attrs,
            text: fallbackText.length > 300 ? `${fallbackText.slice(0, 300)}…` : fallbackText,
            children: []
        };
    }

    return {
        tag,
        attrs,
        text: directText,
        children: childEls.map(c => xmlElementToTree(c, depth + 1))
    };
}

export function parseOpenDataRaw(rawText, fileNameHint = '') {
    if (typeof rawText !== 'string' || !rawText.trim()) {
        return { ok: false, errorCode: 'OPENDATA_EMPTY' };
    }

    if (fileNameHint && !isAllowedOpenDataFileName(fileNameHint)) {
        return { ok: false, errorCode: 'OPENDATA_UNSUPPORTED_FORMAT' };
    }

    const byteSize = new Blob([rawText]).size;
    if (byteSize > OPENDATA_MAX_BYTES) {
        return { ok: false, errorCode: 'OPENDATA_TOO_LARGE' };
    }

    const trimmed = rawText.trim();
    const lowerName = (fileNameHint || '').trim().toLowerCase();
    const looksXml = trimmed.startsWith('<') || lowerName.endsWith('.xml');

    if (looksXml) {
        // Strict XXE / Billion-Laughs defense: reject any DOCTYPE or ENTITY declaration before parsing
        if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(trimmed)) {
            return { ok: false, errorCode: 'OPENDATA_XML_DTD_FORBIDDEN' };
        }
        try {
            const parser = new DOMParser();
            const doc = parser.parseFromString(trimmed, 'application/xml');
            if (doc.getElementsByTagName('parsererror').length > 0 || !doc.documentElement) {
                return { ok: false, errorCode: 'OPENDATA_INVALID_XML' };
            }
            const rootName = doc.documentElement.tagName || 'root';
            const rootObj = xmlElementToObject(doc.documentElement, 0);
            const xmlTree = xmlElementToTree(doc.documentElement, 0);
            const wrapped = { [rootName]: rootObj };
            return { ok: true, format: 'xml', isGeoJson: false, geoJsonInfo: null, rootLabel: rootName, data: wrapped, xmlTree };
        } catch {
            return { ok: false, errorCode: 'OPENDATA_INVALID_XML' };
        }
    }

    try {
        const parsed = JSON.parse(trimmed);
        const geoJsonInfo = detectGeoJson(parsed);
        const isGeoJson = Boolean(geoJsonInfo);
        const clean = sanitizeJsonValue(parsed, 0);
        const strippedName = fileNameHint ? fileNameHint.replace(/\.(json|xml)$/i, '') : '';
        const geoName = (isPlainObject(clean) && typeof clean.name === 'string' && clean.name.trim()) ? clean.name.trim() : '';
        const rootLabel = geoName || strippedName || 'Imported Data';
        return {
            ok: true,
            format: 'json',
            isGeoJson,
            geoJsonInfo,
            rootLabel,
            data: clean,
            xmlTree: null
        };
    } catch {
        return { ok: false, errorCode: 'OPENDATA_INVALID_JSON' };
    }
}

export function isNativeNodeMindJson(parsed) {
    if (!isPlainObject(parsed)) return false;
    if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) return false;
    if (parsed.nodes.length === 0) {
        return Boolean(parsed.schemaVersion || typeof parsed.gridSize === 'number' || typeof parsed.title === 'string');
    }
    // Check that nodes follow NodeMind diagram schema (have id + geometry/type properties)
    const sample = parsed.nodes.slice(0, 8);
    return sample.every(n =>
        isPlainObject(n) &&
        typeof n.id === 'string' &&
        n.id.trim().length > 0 &&
        (typeof n.posX === 'number' || typeof n.posY === 'number' || typeof n.nodeType === 'string' || typeof n.shape === 'string')
    );
}

function findRecordArray(data, depth = 0, path = '') {
    if (depth > 4 || data === null || data === undefined) return null;

    if (Array.isArray(data)) {
        const objItems = data.filter(isPlainObject);
        if (objItems.length > 0 && objItems.length >= Math.ceil(data.length * 0.5)) {
            return { records: objItems, path: path || 'root' };
        }
        return null;
    }

    if (isPlainObject(data)) {
        const keys = Object.keys(data);
        for (const preferred of COMMON_ARRAY_KEYS) {
            const foundKey = keys.find(k => k.toLowerCase() === preferred);
            if (foundKey) {
                const sub = findRecordArray(data[foundKey], depth + 1, path ? `${path}.${foundKey}` : foundKey);
                if (sub) return sub;
            }
        }
        for (const k of keys) {
            if (Array.isArray(data[k])) {
                const sub = findRecordArray(data[k], depth + 1, path ? `${path}.${k}` : k);
                if (sub) return sub;
            }
        }
        if (keys.length <= 3) {
            for (const k of keys) {
                if (isPlainObject(data[k])) {
                    const sub = findRecordArray(data[k], depth + 1, path ? `${path}.${k}` : k);
                    if (sub) return sub;
                }
            }
        }
    }

    return null;
}

function flattenRecordFields(rec) {
    const flat = {};
    for (const [k, v] of Object.entries(rec || {})) {
        if (FORBIDDEN_KEYS.has(k)) continue;
        if (v === null || v === undefined) {
            flat[k] = '';
        } else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
            flat[k] = String(v);
        } else if (isPlainObject(v) && typeof v['#text'] === 'string') {
            flat[k] = v['#text'];
        } else {
            try {
                const s = JSON.stringify(v);
                flat[k] = s.length > 180 ? `${s.slice(0, 180)}…` : s;
            } catch {
                flat[k] = '';
            }
        }
    }
    return flat;
}

function flattenGeoFeature(feat) {
    const flat = {};
    if (feat && feat.id !== undefined && feat.id !== null) {
        flat.id = String(feat.id);
    }
    if (isPlainObject(feat?.properties)) {
        Object.assign(flat, flattenRecordFields(feat.properties));
    }
    if (feat?.geometry) {
        flat.geometry = typeof feat.geometry === 'string'
            ? feat.geometry
            : (feat.geometry.summary || summarizeGeoGeometry(feat.geometry) || String(feat.geometry.type || 'Geometry'));
    }
    return flat;
}

function pickRecommendedField(fields, hints, fallbackFirst = true) {
    for (const hint of hints) {
        const exact = fields.find(f => f.toLowerCase() === hint.toLowerCase());
        if (exact) return exact;
    }
    for (const hint of hints) {
        const partial = fields.find(f => f.toLowerCase().includes(hint.toLowerCase()));
        if (partial) return partial;
    }
    return fallbackFirst ? (fields[0] || '') : '';
}

export function analyzeOpenData(rawText, fileNameHint = '') {
    const parsed = parseOpenDataRaw(rawText, fileNameHint);
    if (!parsed.ok) return parsed;

    let records = [];
    let fields = [];
    let recordPath = '';

    if (parsed.geoJsonInfo?.kind === 'FeatureCollection' && Array.isArray(parsed.data?.features)) {
        recordPath = 'features';
        records = parsed.data.features.filter(isPlainObject).map(flattenGeoFeature);
    } else if (parsed.geoJsonInfo?.kind === 'Feature') {
        recordPath = 'feature';
        records = [flattenGeoFeature(parsed.data)];
    } else {
        const found = findRecordArray(parsed.data);
        if (found && found.records.length > 0) {
            recordPath = found.path;
            records = found.records.map(flattenRecordFields);
        }
    }

    if (records.length > 0) {
        const fieldSet = new Set();
        const sampleLimit = Math.min(records.length, 40);
        for (let i = 0; i < sampleLimit; i++) {
            for (const k of Object.keys(records[i])) {
                fieldSet.add(k);
            }
        }
        fields = Array.from(fieldSet);
    }

    // Default to Nested Groups Mode so multi-layer JSON / GeoJSON / XML map naturally to nested containers
    const suggestedMode = 'nestedGroups';
    const suggestedTitleField = pickRecommendedField(fields, TITLE_FIELD_HINTS, true);
    const suggestedNoteField = pickRecommendedField(fields, NOTE_FIELD_HINTS, false);

    return {
        ok: true,
        format: parsed.format,
        isGeoJson: parsed.isGeoJson,
        geoJsonInfo: parsed.geoJsonInfo,
        rootLabel: parsed.rootLabel,
        data: parsed.data,
        xmlTree: parsed.xmlTree,
        suggestedMode,
        recordPath,
        records,
        fields,
        suggestedTitleField,
        suggestedNoteField
    };
}

function makeStandardNode(overrides) {
    return {
        id: createUuid(),
        parentNodeId: null,
        nodeType: 'node',
        shape: 'rounded',
        title: '',
        content: '',
        imageSourceType: 'none',
        imageFileName: null,
        imageExternalUrl: null,
        imageFit: 'contain',
        posX: 0,
        posY: 0,
        width: 200,
        height: 82,
        zIndex: 1,
        fillColor: '#1e293b',
        textColor: '#f1f5f9',
        borderColor: '#38bdf8',
        borderWidth: 2,
        borderStyle: 'solid',
        borderRadius: 10,
        fontSize: 14,
        isCollapsed: false,
        collapsedWidth: null,
        collapsedHeight: null,
        innerViewX: 0,
        innerViewY: 0,
        innerViewZoom: 1.0,
        showChildBadge: true,
        isChecked: false,
        ...overrides
    };
}

function makeStandardEdge(sourceNodeId, targetNodeId, color = '#94a3b8') {
    return {
        id: createUuid(),
        sourceNodeId,
        targetNodeId,
        sourceAnchorMode: 'auto',
        sourceAnchorX: null,
        sourceAnchorY: null,
        targetAnchorMode: 'auto',
        targetAnchorX: null,
        targetAnchorY: null,
        arrowType: 'forward',
        curveType: 'bezier',
        lineStyle: 'solid',
        color,
        strokeWidth: 2,
        label: '',
        waypointsJson: null,
        labelPositionT: 0.5
    };
}

function clampCap(maxNodes) {
    return Math.max(1, Math.min(OPENDATA_HARD_MAX_NODES, Number(maxNodes) || OPENDATA_DEFAULT_MAX_NODES));
}

function clampMaxDepth(maxDepth) {
    return Math.max(OPENDATA_MIN_DEPTH, Math.min(OPENDATA_MAX_DEPTH, Number(maxDepth) || OPENDATA_MAX_DEPTH));
}

function safeSummaryText(val, maxLen = 900) {
    try {
        const s = typeof val === 'string' ? val : JSON.stringify(val, null, 2);
        return s.length > maxLen ? `${s.slice(0, maxLen)}…` : s;
    } catch {
        return '[Data]';
    }
}

function formatScalarArrayValue(arr) {
    const cleaned = arr.map(v => (v === null || v === undefined) ? '' : String(v)).filter(Boolean);
    const joined = cleaned.join(', ');
    if (joined.length <= 160) return `[${joined}]`;
    return `${cleaned.slice(0, 10).map(v => `- ${v}`).join('\n')}${cleaned.length > 10 ? `\n… (+${cleaned.length - 10})` : ''}`;
}

function pickObjectTitle(obj, preferredField, fallbackLabel) {
    if (!isPlainObject(obj)) return fallbackLabel;
    if (preferredField && isPrimitive(obj[preferredField]) && obj[preferredField] !== null && obj[preferredField] !== undefined) {
        const s = String(obj[preferredField]).trim();
        if (s) return s.slice(0, 110);
    }
    const keys = Object.keys(obj);
    const hintKey = pickRecommendedField(keys, TITLE_FIELD_HINTS, false);
    if (hintKey && isPrimitive(obj[hintKey]) && obj[hintKey] !== null && obj[hintKey] !== undefined) {
        const s = String(obj[hintKey]).trim();
        if (s) return s.slice(0, 110);
    }
    return fallbackLabel;
}

function appendContentNote(nodeItem, line) {
    if (!line) return;
    nodeItem.content = nodeItem.content
        ? `${nodeItem.content}\n${line}`.slice(0, 4000)
        : String(line).slice(0, 4000);
}

// ============================================================================
// Mode 1 (Default): Recursive Multi-Level Nested Groups + Bottom-Up Auto-Layout
// ============================================================================
function buildNestedGroupsGraph(analysis, { titleField, groupField, maxNodes, maxDepth, expandLeafNodes = false }) {
    const cap = clampCap(maxNodes);
    const depthCap = clampMaxDepth(maxDepth);

    const budget = {
        remaining: cap,
        totalVisited: 0,
        truncated: false,
        depthTruncated: false,
        budgetTruncated: false,
        maxDepthReached: 0
    };

    function createTreeItem({ title, depth, contentLines = [], isContainer = false }) {
        budget.totalVisited++;
        if (budget.remaining <= 0) {
            budget.truncated = true;
            budget.budgetTruncated = true;
            return null;
        }
        budget.remaining--;
        if (depth > budget.maxDepthReached) budget.maxDepthReached = depth;
        return {
            id: createUuid(),
            title: String(title || 'Item').trim().slice(0, 110) || 'Item',
            content: contentLines.filter(Boolean).join('\n').slice(0, 4000),
            depth,
            isContainer,
            children: [],
            posX: 0,
            posY: 0,
            width: 200,
            height: 84
        };
    }

    function buildFromJsonValue(label, val, depth, parentItem) {
        if (val === null || val === undefined || isPrimitive(val)) {
            const strVal = val === null || val === undefined ? '' : String(val);
            const item = createTreeItem({
                title: label,
                depth,
                contentLines: strVal ? [`${label}: ${strVal}`] : [],
                isContainer: false
            });
            if (item && parentItem) parentItem.children.push(item);
            return item;
        }

        // Special handling for GeoJSON Feature
        if (isPlainObject(val) && val.type === 'Feature' && (val.properties !== undefined || val.geometry !== undefined)) {
            const props = isPlainObject(val.properties) ? val.properties : {};
            const featTitle = pickObjectTitle(props, titleField, val.id !== undefined ? `Feature ${val.id}` : label);
            const merged = {};
            if (val.id !== undefined && val.id !== null) merged.id = val.id;
            if (val.geometry) {
                merged.geometry = typeof val.geometry === 'string'
                    ? val.geometry
                    : (val.geometry.summary || summarizeGeoGeometry(val.geometry) || 'Geometry');
            }
            if (Array.isArray(val.bbox)) {
                merged.bbox = `[${val.bbox.join(', ')}]`;
            }
            for (const [pk, pv] of Object.entries(props)) {
                if (!FORBIDDEN_KEYS.has(pk)) merged[pk] = pv;
            }
            return buildFromJsonValue(featTitle, merged, depth, parentItem);
        }

        // Special handling for GeoJSON FeatureCollection (with optional Group By -> nested groups!)
        if (isPlainObject(val) && val.type === 'FeatureCollection' && Array.isArray(val.features)) {
            const metaLines = [`type: FeatureCollection`, `features: ${val.features.length}`];
            for (const [k, v] of Object.entries(val)) {
                if (FORBIDDEN_KEYS.has(k) || k === 'type' || k === 'features') continue;
                if (isPrimitive(v) && v !== null && v !== undefined && String(v).trim() !== '') {
                    metaLines.push(`${k}: ${v}`);
                } else if (isScalarArray(v)) {
                    metaLines.push(`${k}: ${formatScalarArrayValue(v)}`);
                }
            }
            const rootItem = createTreeItem({
                title: (typeof val.name === 'string' && val.name.trim()) ? val.name.trim() : label,
                depth,
                contentLines: metaLines,
                isContainer: val.features.length > 0 && depth < depthCap
            });
            if (!rootItem) return null;
            if (parentItem) parentItem.children.push(rootItem);

            if (depth >= depthCap) {
                budget.truncated = true;
                budget.depthTruncated = true;
                appendContentNote(rootItem, `[深度達上限 ${depthCap}，共 ${val.features.length} 筆 Feature 已收合摘要]`);
                return rootItem;
            }

            const feats = val.features.filter(isPlainObject);
            if (groupField) {
                const grouped = new Map();
                for (const f of feats) {
                    const flat = flattenGeoFeature(f);
                    const gKey = (flat[groupField] || '').trim() || '(未分類)';
                    if (!grouped.has(gKey)) grouped.set(gKey, []);
                    grouped.get(gKey).push(f);
                }
                for (const [gName, gFeats] of grouped.entries()) {
                    if (budget.remaining <= 0) {
                        budget.truncated = true;
                        budget.budgetTruncated = true;
                        appendContentNote(rootItem, `[節點數達上限 ${cap}，剩餘分組已截斷]`);
                        break;
                    }
                    const grp = createTreeItem({
                        title: gName,
                        depth: depth + 1,
                        contentLines: [`${groupField}: ${gName}`, `count: ${gFeats.length}`],
                        isContainer: gFeats.length > 0 && (depth + 1) < depthCap
                    });
                    if (!grp) break;
                    rootItem.children.push(grp);
                    if (depth + 1 >= depthCap) {
                        budget.truncated = true;
                        budget.depthTruncated = true;
                        appendContentNote(grp, `[深度達上限 ${depthCap}，含 ${gFeats.length} 筆 Feature]`);
                        continue;
                    }
                    gFeats.forEach((f, idx) => {
                        if (budget.remaining <= 0) {
                            budget.truncated = true;
                            budget.budgetTruncated = true;
                            return;
                        }
                        buildFromJsonValue(`Feature #${idx + 1}`, f, depth + 2, grp);
                    });
                    if (grp.children.length < gFeats.length) {
                        appendContentNote(grp, `[已顯示 ${grp.children.length}/${gFeats.length} 筆，其餘達節點上限截斷]`);
                    }
                }
            } else {
                for (let i = 0; i < feats.length; i++) {
                    if (budget.remaining <= 0) {
                        budget.truncated = true;
                        budget.budgetTruncated = true;
                        appendContentNote(rootItem, `[已顯示 ${i}/${feats.length} 筆 Feature，其餘達節點上限 ${cap} 截斷]`);
                        break;
                    }
                    buildFromJsonValue(`Feature #${i + 1}`, feats[i], depth + 1, rootItem);
                }
            }
            if (rootItem.children.length === 0) rootItem.isContainer = false;
            return rootItem;
        }

        // Array handling
        if (Array.isArray(val)) {
            if (isScalarArray(val)) {
                if (!expandLeafNodes || val.length === 0 || depth >= depthCap) {
                    const item = createTreeItem({
                        title: `${label} [${val.length}]`,
                        depth,
                        contentLines: [formatScalarArrayValue(val)],
                        isContainer: false
                    });
                    if (item && parentItem) parentItem.children.push(item);
                    return item;
                }
                const arrGroup = createTreeItem({
                    title: `${label} [${val.length}]`,
                    depth,
                    contentLines: [`items: ${val.length}`],
                    isContainer: true
                });
                if (!arrGroup) return null;
                if (parentItem) parentItem.children.push(arrGroup);
                for (let i = 0; i < val.length; i++) {
                    if (budget.remaining <= 0) {
                        budget.truncated = true;
                        budget.budgetTruncated = true;
                        appendContentNote(arrGroup, `[已截斷，共 ${val.length} 項]`);
                        break;
                    }
                    buildFromJsonValue(String(val[i] ?? `#${i + 1}`), val[i], depth + 1, arrGroup);
                }
                if (arrGroup.children.length === 0) arrGroup.isContainer = false;
                return arrGroup;
            }

            // Array of objects / complex elements -> Group Container!
            const arrGroup = createTreeItem({
                title: label,
                depth,
                contentLines: [`count: ${val.length}`],
                isContainer: val.length > 0 && depth < depthCap
            });
            if (!arrGroup) return null;
            if (parentItem) parentItem.children.push(arrGroup);

            if (depth >= depthCap) {
                budget.truncated = true;
                budget.depthTruncated = true;
                appendContentNote(arrGroup, `[深度達上限 ${depthCap}，共 ${val.length} 筆項目]\n${safeSummaryText(val.slice(0, 3), 700)}`);
                return arrGroup;
            }

            // Optional Group By on top-level or direct wrapper record arrays (depth <= 2)
            if (depth <= 2 && groupField && val.length > 0 && val.every(isPlainObject) &&
                val.some(o => Object.prototype.hasOwnProperty.call(o, groupField))) {
                const grouped = new Map();
                for (const obj of val) {
                    const flat = flattenRecordFields(obj);
                    const gKey = (flat[groupField] || '').trim() || '(未分類)';
                    if (!grouped.has(gKey)) grouped.set(gKey, []);
                    grouped.get(gKey).push(obj);
                }
                for (const [gName, items] of grouped.entries()) {
                    if (budget.remaining <= 0) {
                        budget.truncated = true;
                        budget.budgetTruncated = true;
                        appendContentNote(arrGroup, `[節點數達上限 ${cap}，剩餘分組已截斷]`);
                        break;
                    }
                    const subGrp = createTreeItem({
                        title: gName,
                        depth: depth + 1,
                        contentLines: [`${groupField}: ${gName}`, `count: ${items.length}`],
                        isContainer: items.length > 0 && (depth + 1) < depthCap
                    });
                    if (!subGrp) break;
                    arrGroup.children.push(subGrp);
                    if (depth + 1 >= depthCap) {
                        budget.truncated = true;
                        budget.depthTruncated = true;
                        appendContentNote(subGrp, `[深度達上限 ${depthCap}，共 ${items.length} 筆]`);
                        continue;
                    }
                    items.forEach((el, idx) => {
                        if (budget.remaining <= 0) {
                            budget.truncated = true;
                            budget.budgetTruncated = true;
                            return;
                        }
                        const elTitle = pickObjectTitle(el, titleField, `項目 #${idx + 1}`);
                        buildFromJsonValue(elTitle, el, depth + 2, subGrp);
                    });
                    if (subGrp.children.length < items.length) {
                        appendContentNote(subGrp, `[已顯示 ${subGrp.children.length}/${items.length} 筆，其餘截斷]`);
                    }
                }
            } else {
                for (let i = 0; i < val.length; i++) {
                    if (budget.remaining <= 0) {
                        budget.truncated = true;
                        budget.budgetTruncated = true;
                        appendContentNote(arrGroup, `[已顯示 ${i}/${val.length} 筆，其餘達節點上限 ${cap} 截斷]`);
                        break;
                    }
                    const elem = val[i];
                    const elemTitle = isPlainObject(elem)
                        ? pickObjectTitle(elem, titleField, `項目 #${i + 1}`)
                        : `項目 #${i + 1}`;
                    buildFromJsonValue(elemTitle, elem, depth + 1, arrGroup);
                }
            }
            if (arrGroup.children.length === 0) arrGroup.isContainer = false;
            return arrGroup;
        }

        // Plain object: aggregate scalar properties into content; turn nested objects/arrays into child groups/nodes
        const scalarLines = [];
        const complexEntries = [];
        for (const [k, v] of Object.entries(val)) {
            if (FORBIDDEN_KEYS.has(k)) continue;
            if (isPrimitive(v)) {
                if (v !== null && v !== undefined && String(v).trim() !== '') {
                    scalarLines.push(`${k}: ${v}`);
                }
            } else if (isScalarArray(v)) {
                if (expandLeafNodes && v.length > 0 && v.length <= 12 && depth < depthCap) {
                    complexEntries.push([k, v]);
                } else {
                    scalarLines.push(`${k}: ${formatScalarArrayValue(v)}`);
                }
            } else {
                complexEntries.push([k, v]);
            }
        }

        const hasComplex = complexEntries.length > 0;
        const canExpandChildren = hasComplex && depth < depthCap;

        const nodeItem = createTreeItem({
            title: label,
            depth,
            contentLines: scalarLines,
            isContainer: canExpandChildren
        });
        if (!nodeItem) return null;
        if (parentItem) parentItem.children.push(nodeItem);

        if (hasComplex && depth >= depthCap) {
            budget.truncated = true;
            budget.depthTruncated = true;
            const summaryObj = {};
            for (const [ck, cv] of complexEntries.slice(0, 6)) {
                summaryObj[ck] = Array.isArray(cv) ? `[Array(${cv.length})]` : cv;
            }
            appendContentNote(nodeItem, `[深度達上限 ${depthCap}，以下子結構以摘要保留]\n${safeSummaryText(summaryObj, 800)}`);
            return nodeItem;
        }

        if (canExpandChildren) {
            for (let i = 0; i < complexEntries.length; i++) {
                const [ck, cv] = complexEntries[i];
                if (budget.remaining <= 0) {
                    budget.truncated = true;
                    budget.budgetTruncated = true;
                    const skippedKeys = complexEntries.slice(i).map(([k]) => k).join(', ');
                    appendContentNote(nodeItem, `[達節點上限 ${cap}，略過子欄位：${skippedKeys}]`);
                    break;
                }
                const childTitle = isPlainObject(cv) ? ck : ck;
                buildFromJsonValue(childTitle, cv, depth + 1, nodeItem);
            }
            if (nodeItem.children.length === 0) nodeItem.isContainer = false;
        }

        return nodeItem;
    }

    // XML recursive builder: elements with child elements become containers; text-only leaf tags fold into parent content
    function buildFromXmlNode(xNode, depth, parentItem) {
        const attrLines = Object.entries(xNode.attrs || {}).map(([k, v]) => `@${k}: ${v}`);
        const leafTextTags = [];
        const complexChildEls = [];

        for (const ch of (xNode.children || [])) {
            const isSimpleLeafTag = ch.children.length === 0 && Object.keys(ch.attrs || {}).length === 0;
            if (isSimpleLeafTag && !expandLeafNodes) {
                leafTextTags.push(ch);
            } else {
                complexChildEls.push(ch);
            }
        }

        // Determine descriptive title: prefer identifying attr or direct name/title leaf child
        let title = xNode.tag;
        const attrKeys = Object.keys(xNode.attrs || {});
        const attrHint = pickRecommendedField(attrKeys, TITLE_FIELD_HINTS, false);
        if (attrHint && xNode.attrs[attrHint]) {
            title = `${xNode.tag}: ${xNode.attrs[attrHint]}`;
        } else {
            const titleLeaf = leafTextTags.find(lt =>
                TITLE_FIELD_HINTS.some(h => lt.tag.toLowerCase() === h.toLowerCase()) && lt.text
            );
            if (titleLeaf) {
                title = titleLeaf.text;
            }
        }

        const contentLines = [...attrLines];
        if (xNode.text) contentLines.push(xNode.text);
        for (const lt of leafTextTags) {
            if (lt.text) contentLines.push(`${lt.tag}: ${lt.text}`);
        }

        const hasComplex = complexChildEls.length > 0;
        const canExpand = hasComplex && depth < depthCap;

        const item = createTreeItem({
            title,
            depth,
            contentLines,
            isContainer: canExpand
        });
        if (!item) return null;
        if (parentItem) parentItem.children.push(item);

        if (hasComplex && depth >= depthCap) {
            budget.truncated = true;
            budget.depthTruncated = true;
            appendContentNote(item, `[深度達上限 ${depthCap}，含 ${complexChildEls.length} 個子元素已收合摘要]`);
            return item;
        }

        if (canExpand) {
            for (let i = 0; i < complexChildEls.length; i++) {
                if (budget.remaining <= 0) {
                    budget.truncated = true;
                    budget.budgetTruncated = true;
                    appendContentNote(item, `[已顯示 ${i}/${complexChildEls.length} 個子元素，其餘達節點上限 ${cap} 截斷]`);
                    break;
                }
                buildFromXmlNode(complexChildEls[i], depth + 1, item);
            }
            if (item.children.length === 0) item.isContainer = false;
        }

        return item;
    }

    let rootItem = null;
    if (analysis.format === 'xml' && analysis.xmlTree) {
        rootItem = buildFromXmlNode(analysis.xmlTree, 1, null);
    } else {
        rootItem = buildFromJsonValue(analysis.rootLabel || 'Imported Data', analysis.data, 1, null);
    }

    if (!rootItem) {
        return {
            nodes: [],
            edges: [],
            groupCount: 0,
            leafCount: 0,
            maxDepthReached: 0,
            truncated: budget.truncated,
            depthTruncated: budget.depthTruncated,
            budgetTruncated: budget.budgetTruncated,
            totalSourceCount: budget.totalVisited,
            generatedNodeCount: 0
        };
    }

    // Bottom-Up (Post-Order) Non-Overlapping Grid Auto-Layout
    // Every container arranges its direct children in its own local coordinate space with zero overlap,
    // then sizes itself proportionally to its children's bounding box for crisp nested visual hierarchy.
    function layoutSubtree(item) {
        if (!item.isContainer || item.children.length === 0) {
            item.isContainer = false;
            const titleLen = (item.title || '').length;
            item.width = titleLen > 24 ? 228 : 200;
            item.height = 84;
            return { w: item.width, h: item.height };
        }

        for (const ch of item.children) {
            layoutSubtree(ch);
        }

        const count = item.children.length;
        const cols = Math.max(1, Math.min(5, Math.ceil(Math.sqrt(count))));
        const rows = Math.ceil(count / cols);
        const colWidths = new Array(cols).fill(0);
        const rowHeights = new Array(rows).fill(0);

        item.children.forEach((ch, idx) => {
            const c = idx % cols;
            const r = Math.floor(idx / cols);
            if (ch.width > colWidths[c]) colWidths[c] = ch.width;
            if (ch.height > rowHeights[r]) rowHeights[r] = ch.height;
        });

        const padX = 32;
        const padY = 32;
        const gapX = 34;
        const gapY = 32;

        const colOffsets = new Array(cols).fill(0);
        let cx = padX;
        for (let c = 0; c < cols; c++) {
            colOffsets[c] = cx;
            cx += colWidths[c] + gapX;
        }
        const totalGridW = cx - gapX + padX;

        const rowOffsets = new Array(rows).fill(0);
        let ry = padY;
        for (let r = 0; r < rows; r++) {
            rowOffsets[r] = ry;
            ry += rowHeights[r] + gapY;
        }
        const totalGridH = ry - gapY + padY;

        item.children.forEach((ch, idx) => {
            const c = idx % cols;
            const r = Math.floor(idx / cols);
            ch.posX = Math.round(colOffsets[c] + (colWidths[c] - ch.width) / 2);
            ch.posY = Math.round(rowOffsets[r]);
        });

        // Proportionally size container while clamping to a clean visual range so outer levels stay readable
        const headerH = 38;
        const framePad = 24;
        const maxInnerW = item.depth === 1 ? 680 : (item.depth === 2 ? 520 : 400);
        const maxInnerH = item.depth === 1 ? 520 : (item.depth === 2 ? 400 : 310);
        const minInnerW = 240;
        const minInnerH = 150;

        const scale = Math.min(1, maxInnerW / totalGridW, maxInnerH / totalGridH);
        const innerW = Math.max(minInnerW, Math.round(totalGridW * scale));
        const innerH = Math.max(minInnerH, Math.round(totalGridH * scale));

        item.width = innerW + framePad;
        item.height = innerH + headerH + framePad;
        return { w: item.width, h: item.height };
    }

    layoutSubtree(rootItem);
    rootItem.posX = 60;
    rootItem.posY = 60;

    // Emit NodeMind standard nodes in top-down order (parents before children)
    const nodes = [];
    let groupCount = 0;
    let leafCount = 0;
    let z = 1;

    function emit(item, parentNodeId) {
        const style = DEPTH_GROUP_STYLES[(Math.max(1, item.depth) - 1) % DEPTH_GROUP_STYLES.length];
        if (item.isContainer) {
            groupCount++;
            nodes.push(makeStandardNode({
                id: item.id,
                parentNodeId,
                nodeType: 'container',
                shape: 'rounded',
                title: item.title,
                content: item.content,
                posX: item.posX,
                posY: item.posY,
                width: item.width,
                height: item.height,
                zIndex: z++,
                fillColor: style.fill,
                borderColor: style.border,
                textColor: style.text,
                borderWidth: item.depth === 1 ? 2.5 : 2,
                borderRadius: 12,
                isCollapsed: false
            }));
            for (const ch of item.children) {
                emit(ch, item.id);
            }
        } else {
            leafCount++;
            nodes.push(makeStandardNode({
                id: item.id,
                parentNodeId,
                nodeType: 'node',
                shape: 'rounded',
                title: item.title,
                content: item.content,
                posX: item.posX,
                posY: item.posY,
                width: item.width,
                height: item.height,
                zIndex: z++,
                fillColor: '#1e293b',
                borderColor: style.border,
                textColor: '#f1f5f9',
                borderRadius: 10
            }));
        }
    }

    emit(rootItem, null);

    return {
        nodes,
        edges: [],
        groupCount,
        leafCount,
        maxDepthReached: budget.maxDepthReached,
        truncated: budget.truncated,
        depthTruncated: budget.depthTruncated,
        budgetTruncated: budget.budgetTruncated,
        totalSourceCount: budget.totalVisited,
        generatedNodeCount: nodes.length
    };
}

// ============================================================================
// Mode 2: Records List Mode (Flat Grid or 1-Level Group By)
// ============================================================================
function formatRecordContent(rec, noteField) {
    if (noteField && noteField !== '__all__' && rec[noteField]) {
        return String(rec[noteField]).slice(0, 4000);
    }
    const lines = [];
    for (const [k, v] of Object.entries(rec)) {
        if (v !== undefined && v !== null && String(v).trim() !== '') {
            lines.push(`${k}: ${v}`);
        }
    }
    return lines.join('\n').slice(0, 4000);
}

function buildRecordsGraph(analysis, { titleField, groupField, noteField, maxNodes }) {
    const cap = clampCap(maxNodes);
    const totalSourceCount = analysis.records.length;
    const nodes = [];
    const edges = [];

    if (!groupField) {
        const sliced = analysis.records.slice(0, cap);
        const cols = Math.max(1, Math.min(5, Math.ceil(Math.sqrt(sliced.length))));
        const nodeW = 200;
        const nodeH = 82;
        const gapX = 40;
        const gapY = 34;

        sliced.forEach((rec, idx) => {
            const col = idx % cols;
            const row = Math.floor(idx / cols);
            const pal = PALETTE[col % PALETTE.length];
            const rawTitle = (titleField && rec[titleField]) ? String(rec[titleField]).trim() : `#${idx + 1}`;
            nodes.push(makeStandardNode({
                title: rawTitle.slice(0, 120) || `#${idx + 1}`,
                content: formatRecordContent(rec, noteField),
                posX: 60 + col * (nodeW + gapX),
                posY: 60 + row * (nodeH + gapY),
                width: nodeW,
                height: nodeH,
                zIndex: idx + 1,
                fillColor: pal.fill,
                borderColor: pal.border,
                textColor: pal.text
            }));
        });

        return {
            nodes,
            edges,
            groupCount: 0,
            leafCount: nodes.length,
            maxDepthReached: nodes.length > 0 ? 1 : 0,
            truncated: totalSourceCount > sliced.length,
            depthTruncated: false,
            budgetTruncated: totalSourceCount > sliced.length,
            totalSourceCount,
            generatedNodeCount: nodes.length
        };
    }

    const groupsMap = new Map();
    for (const rec of analysis.records) {
        const rawKey = (rec[groupField] || '').trim() || '(未分類)';
        if (!groupsMap.has(rawKey)) groupsMap.set(rawKey, []);
        groupsMap.get(rawKey).push(rec);
    }

    const groupEntries = Array.from(groupsMap.entries());
    const outerCols = Math.max(1, Math.min(4, Math.ceil(Math.sqrt(groupEntries.length))));
    const containerW = 300;
    const containerH = 210;
    const outerGapX = 48;
    const outerGapY = 44;

    let remainingBudget = cap;
    let truncated = false;
    let z = 1;
    let groupCount = 0;
    let leafCount = 0;

    groupEntries.forEach(([groupName, groupRecs], gIdx) => {
        if (remainingBudget <= 1) {
            truncated = true;
            return;
        }
        remainingBudget--;
        groupCount++;
        const pal = PALETTE[gIdx % PALETTE.length];
        const col = gIdx % outerCols;
        const row = Math.floor(gIdx / outerCols);

        const container = makeStandardNode({
            nodeType: 'container',
            shape: 'rounded',
            title: groupName.slice(0, 120),
            content: `${groupField}: ${groupName} (${groupRecs.length})`,
            posX: 60 + col * (containerW + outerGapX),
            posY: 60 + row * (containerH + outerGapY),
            width: containerW,
            height: containerH,
            zIndex: z++,
            fillColor: pal.fill,
            borderColor: pal.border,
            textColor: pal.text,
            isCollapsed: false
        });
        nodes.push(container);

        const takeCount = Math.min(groupRecs.length, remainingBudget);
        if (takeCount < groupRecs.length) truncated = true;
        remainingBudget -= takeCount;

        const innerCols = Math.max(1, Math.min(3, Math.ceil(Math.sqrt(takeCount))));
        for (let i = 0; i < takeCount; i++) {
            const rec = groupRecs[i];
            const ic = i % innerCols;
            const ir = Math.floor(i / innerCols);
            const rawTitle = (titleField && rec[titleField]) ? String(rec[titleField]).trim() : `#${i + 1}`;
            leafCount++;
            nodes.push(makeStandardNode({
                parentNodeId: container.id,
                title: rawTitle.slice(0, 120) || `#${i + 1}`,
                content: formatRecordContent(rec, noteField),
                posX: 40 + ic * 224,
                posY: 40 + ir * 112,
                width: 192,
                height: 78,
                zIndex: i + 1,
                fillColor: pal.fill,
                borderColor: pal.border,
                textColor: pal.text
            }));
        }
    });

    return {
        nodes,
        edges,
        groupCount,
        leafCount,
        maxDepthReached: leafCount > 0 ? 2 : (groupCount > 0 ? 1 : 0),
        truncated,
        depthTruncated: false,
        budgetTruncated: truncated,
        totalSourceCount,
        generatedNodeCount: nodes.length
    };
}

// ============================================================================
// Mode 3: Tree Edges Mode (Node + Parent-Child Arrow Connections)
// ============================================================================
function buildTreeGraph(analysis, { maxNodes, maxDepth }) {
    const cap = clampCap(maxNodes);
    const depthCap = clampMaxDepth(maxDepth);
    const treeNodes = [];
    let truncated = false;
    let depthTruncated = false;
    let budgetTruncated = false;
    let totalVisited = 0;
    let maxDepthReached = 0;

    function visit(label, val, depth, parentTreeNode) {
        totalVisited++;
        if (treeNodes.length >= cap) {
            truncated = true;
            budgetTruncated = true;
            return null;
        }

        if (depth > maxDepthReached) maxDepthReached = depth;
        const item = {
            id: createUuid(),
            label: String(label || 'Item').slice(0, 100),
            content: '',
            depth,
            children: [],
            subtreeWidth: 1
        };
        treeNodes.push(item);
        if (parentTreeNode) parentTreeNode.children.push(item);

        if (val === null || val === undefined) {
            item.content = '';
            return item;
        }
        if (typeof val !== 'object') {
            const strVal = String(val);
            item.content = strVal;
            if (strVal.length <= 28) {
                item.label = `${item.label}: ${strVal}`.slice(0, 100);
            }
            return item;
        }

        if (depth >= depthCap) {
            truncated = true;
            depthTruncated = true;
            item.content = safeSummaryText(val, 1500);
            return item;
        }

        if (Array.isArray(val)) {
            if (isScalarArray(val)) {
                item.content = formatScalarArrayValue(val);
                item.label = `${item.label} [${val.length}]`.slice(0, 100);
                return item;
            }
            val.forEach((childVal, idx) => {
                const childLabel = isPlainObject(childVal)
                    ? pickObjectTitle(childVal, '', `#${idx + 1}`)
                    : `#${idx + 1}`;
                visit(childLabel, childVal, depth + 1, item);
            });
            return item;
        }

        const propLines = [];
        const complexEntries = [];
        for (const [k, v] of Object.entries(val)) {
            if (FORBIDDEN_KEYS.has(k)) continue;
            if (v !== null && typeof v === 'object') {
                complexEntries.push([k, v]);
            } else if (v !== null && v !== undefined && String(v).trim() !== '') {
                propLines.push(`${k}: ${v}`);
            }
        }
        item.content = propLines.join('\n').slice(0, 4000);
        for (const [ck, cv] of complexEntries) {
            visit(ck, cv, depth + 1, item);
        }
        return item;
    }

    const rootItem = visit(analysis.rootLabel || 'Imported Data', analysis.data, 1, null);
    if (!rootItem) {
        return {
            nodes: [],
            edges: [],
            groupCount: 0,
            leafCount: 0,
            maxDepthReached: 0,
            truncated: false,
            depthTruncated: false,
            budgetTruncated: false,
            totalSourceCount: 0,
            generatedNodeCount: 0
        };
    }

    const nodeW = 190;
    const nodeH = 74;
    const gapX = 36;
    const gapY = 72;

    function measure(node) {
        if (node.children.length === 0) {
            node.subtreeWidth = nodeW;
            return nodeW;
        }
        let sum = 0;
        node.children.forEach((ch, idx) => {
            sum += measure(ch);
            if (idx > 0) sum += gapX;
        });
        node.subtreeWidth = Math.max(nodeW, sum);
        return node.subtreeWidth;
    }
    measure(rootItem);

    const nodes = [];
    const edges = [];
    let z = 1;

    function place(node, leftX, topY) {
        const pal = PALETTE[(Math.max(1, node.depth) - 1) % PALETTE.length];
        const x = Math.round(leftX + (node.subtreeWidth - nodeW) / 2);
        const y = Math.round(topY);

        nodes.push(makeStandardNode({
            id: node.id,
            title: node.label,
            content: node.content,
            posX: x,
            posY: y,
            width: nodeW,
            height: nodeH,
            zIndex: z++,
            fillColor: pal.fill,
            borderColor: pal.border,
            textColor: pal.text
        }));

        let cursorX = leftX;
        for (const ch of node.children) {
            edges.push(makeStandardEdge(node.id, ch.id, pal.border));
            place(ch, cursorX, topY + nodeH + gapY);
            cursorX += ch.subtreeWidth + gapX;
        }
    }

    place(rootItem, 60, 60);

    return {
        nodes,
        edges,
        groupCount: 0,
        leafCount: nodes.length,
        maxDepthReached,
        truncated,
        depthTruncated,
        budgetTruncated,
        totalSourceCount: totalVisited,
        generatedNodeCount: nodes.length
    };
}

function wrapNodesInSingleGroupContainer(built, title) {
    const nodes = built.nodes || [];
    const edges = built.edges || [];
    if (nodes.length === 0) {
        return { ...built, rootContainerId: null };
    }

    const topNodes = nodes.filter(n => !n.parentNodeId);

    // If nestedGroups already produced a single top-level container, reuse it (no redundant double-wrapping)
    if (topNodes.length === 1 && topNodes[0].nodeType === 'container') {
        const root = topNodes[0];
        if (title && title.trim()) {
            root.title = title.trim().slice(0, 120);
        }
        return {
            ...built,
            rootContainerId: root.id
        };
    }

    // Compute bounding box of all top-level nodes
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const topIds = new Set();
    for (const n of topNodes) {
        topIds.add(n.id);
        const w = Number(n.width) || 180;
        const h = Number(n.height) || 80;
        if (n.posX < minX) minX = n.posX;
        if (n.posY < minY) minY = n.posY;
        if (n.posX + w > maxX) maxX = n.posX + w;
        if (n.posY + h > maxY) maxY = n.posY + h;
    }
    if (!Number.isFinite(minX)) {
        minX = 0; minY = 0; maxX = 240; maxY = 120;
    }

    const pad = 36;
    const shiftX = pad - minX;
    const shiftY = pad - minY;
    const contentW = Math.max(180, (maxX - minX) + pad * 2);
    const contentH = Math.max(120, (maxY - minY) + pad * 2);

    const headerH = 38;
    const framePad = 24;
    const scale = Math.min(1, 660 / contentW, 480 / contentH);
    const wrapperW = Math.max(280, Math.round(contentW * scale) + framePad);
    const wrapperH = Math.max(200, Math.round(contentH * scale) + headerH + framePad);

    const wrapper = makeStandardNode({
        nodeType: 'container',
        shape: 'rounded',
        title: (title || 'Imported Data').trim().slice(0, 120) || 'Imported Data',
        content: `${nodes.length} items${edges.length > 0 ? `, ${edges.length} edges` : ''}`,
        posX: 60,
        posY: 60,
        width: wrapperW,
        height: wrapperH,
        zIndex: 1,
        fillColor: DEPTH_GROUP_STYLES[0].fill,
        borderColor: DEPTH_GROUP_STYLES[0].border,
        textColor: DEPTH_GROUP_STYLES[0].text,
        borderWidth: 2.5,
        borderRadius: 12,
        isCollapsed: false
    });

    for (const n of topNodes) {
        n.parentNodeId = wrapper.id;
        n.posX = Math.round(n.posX + shiftX);
        n.posY = Math.round(n.posY + shiftY);
    }

    // Shift any custom waypoints on edges directly connecting top-level nodes (preserves tree edges cleanly)
    for (const e of edges) {
        if (topIds.has(e.sourceNodeId) && topIds.has(e.targetNodeId) && e.waypointsJson) {
            try {
                const pts = JSON.parse(e.waypointsJson);
                if (Array.isArray(pts) && pts.length > 0) {
                    e.waypointsJson = JSON.stringify(pts.map(p => ({
                        x: Math.round((Number(p.x) || 0) + shiftX),
                        y: Math.round((Number(p.y) || 0) + shiftY)
                    })));
                }
            } catch {}
        }
    }

    const wrappedNodes = [wrapper, ...nodes];
    return {
        ...built,
        nodes: wrappedNodes,
        edges,
        groupCount: (built.groupCount || 0) + 1,
        maxDepthReached: Math.max(2, (built.maxDepthReached || 1) + 1),
        generatedNodeCount: wrappedNodes.length,
        rootContainerId: wrapper.id
    };
}

export function buildDiagramFromOpenData(analysis, options = {}) {
    const requestedMode = options.mode || analysis.suggestedMode || 'nestedGroups';
    const mode = requestedMode === 'records' && analysis.records.length > 0
        ? 'records'
        : (requestedMode === 'tree' ? 'tree' : 'nestedGroups');

    const title = (options.diagramTitle || analysis.rootLabel || 'Imported Data').trim().slice(0, 120) || 'Imported Data';
    const wrapInSingleContainer = Boolean(options.wrapInSingleContainer);
    const effectiveCap = clampCap(options.maxNodes || OPENDATA_DEFAULT_MAX_NODES);

    // Reserve 1 slot for the outer wrapper container in records/tree modes so total never exceeds OPENDATA_HARD_MAX_NODES (300)
    const innerCap = (wrapInSingleContainer && mode !== 'nestedGroups')
        ? Math.max(1, effectiveCap - 1)
        : effectiveCap;

    let built;
    if (mode === 'records') {
        built = buildRecordsGraph(analysis, {
            titleField: options.titleField || analysis.suggestedTitleField,
            groupField: options.groupField || '',
            noteField: options.noteField || '__all__',
            maxNodes: innerCap
        });
    } else if (mode === 'tree') {
        built = buildTreeGraph(analysis, {
            maxNodes: innerCap,
            maxDepth: options.maxDepth || OPENDATA_MAX_DEPTH
        });
    } else {
        built = buildNestedGroupsGraph(analysis, {
            titleField: options.titleField || analysis.suggestedTitleField,
            groupField: options.groupField || '',
            maxNodes: effectiveCap,
            maxDepth: options.maxDepth || OPENDATA_MAX_DEPTH,
            expandLeafNodes: Boolean(options.expandLeafNodes)
        });
        // If nestedGroups produced a single leaf (or multiple top-level items) at capacity, rebuild with 1 reserved slot before wrapping
        if (wrapInSingleContainer && built.nodes.length >= effectiveCap) {
            const topNodes = built.nodes.filter(n => !n.parentNodeId);
            const alreadySingleContainer = topNodes.length === 1 && topNodes[0].nodeType === 'container';
            if (!alreadySingleContainer) {
                built = buildNestedGroupsGraph(analysis, {
                    titleField: options.titleField || analysis.suggestedTitleField,
                    groupField: options.groupField || '',
                    maxNodes: Math.max(1, effectiveCap - 1),
                    maxDepth: options.maxDepth || OPENDATA_MAX_DEPTH,
                    expandLeafNodes: Boolean(options.expandLeafNodes)
                });
            }
        }
    }

    if (wrapInSingleContainer) {
        built = wrapNodesInSingleGroupContainer(built, title);
    }

    return {
        title,
        mode,
        isGeoJson: Boolean(analysis.isGeoJson),
        ...built
    };
}
