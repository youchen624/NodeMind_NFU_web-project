// Diagram State Store + Multi-Level Scope + Multi-Selection + Clipboard + Undo/Redo History Stack (No Auto-Save)

const MAX_HISTORY = 80;

function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
}

export function createUuid() {
    if (crypto?.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
        const r = Math.random() * 16 | 0;
        return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
}

export class DiagramStore {
    constructor() {
        this.user = null;
        this.isPublicShare = false;
        this.shareToken = null;
        this.diagramList = [];
        this.diagram = null;

        this.currentScopeParentId = null; // null = root canvas, Guid = drilled-in container
        this.clipboard = null; // { mode: 'copy' | 'cut', rootIds: [...], nodes: [...], edges: [...] }

        this.mode = 'edit'; // 'edit' | 'view'
        this.tool = 'select'; // 'select' | 'node' | 'container' | 'image' | 'sticky' | 'edge' | 'pan'
        this.showStickyNotes = true;
        this.selectedNodeId = null;
        this.selectedNodeIds = new Set();
        this.selectedEdgeId = null;
        this.mobileMultiSelectMode = false;

        this.isDirty = false;
        this.undoStack = [];
        this.redoStack = [];
        this.listeners = new Set();
    }

    subscribe(fn) {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    }

    emit(reason = 'change') {
        for (const fn of this.listeners) {
            fn(reason, this);
        }
    }

    canEditDiagram() {
        if (this.isPublicShare || !this.diagram) return false;
        return this.diagram.role === 'owner' || this.diagram.role === 'editor';
    }

    isEditMode() {
        return this.canEditDiagram() && this.mode === 'edit';
    }

    loadDiagram(detailDto) {
        this.diagram = deepClone(detailDto);
        this.currentScopeParentId = null;
        this.selectedNodeId = null;
        this.selectedNodeIds = new Set();
        this.selectedEdgeId = null;
        this.mobileMultiSelectMode = false;
        this.isDirty = false;
        this.undoStack = [];
        this.redoStack = [];
        this.tool = 'select';

        if (!this.canEditDiagram()) {
            this.mode = 'view';
        }
        this.emit('diagramLoaded');
    }

    // Scope & Per-Scope Viewport Management
    getScopeContainer() {
        if (!this.diagram || !this.currentScopeParentId) return null;
        return this.diagram.nodes.find(n => n.id === this.currentScopeParentId) || null;
    }

    getCurrentViewport() {
        if (!this.diagram) return { x: 0, y: 0, zoom: 1 };
        const sc = this.getScopeContainer();
        if (sc) {
            return {
                x: sc.innerViewX || 0,
                y: sc.innerViewY || 0,
                zoom: sc.innerViewZoom || 1
            };
        }
        return {
            x: this.diagram.viewportX || 0,
            y: this.diagram.viewportY || 0,
            zoom: this.diagram.viewportZoom || 1
        };
    }

    setCurrentViewport(x, y, zoom) {
        if (!this.diagram) return;
        const sc = this.getScopeContainer();
        if (sc) {
            sc.innerViewX = x;
            sc.innerViewY = y;
            sc.innerViewZoom = zoom;
        } else {
            this.diagram.viewportX = x;
            this.diagram.viewportY = y;
            this.diagram.viewportZoom = zoom;
        }
    }

    setScope(parentId) {
        if (!this.diagram) return;
        const target = parentId ? this.diagram.nodes.find(n => n.id === parentId && n.nodeType === 'container') : null;
        this.currentScopeParentId = target ? target.id : null;
        this.selectedNodeId = null;
        this.selectedNodeIds = new Set();
        this.selectedEdgeId = null;
        this.mobileMultiSelectMode = false;
        this.emit('scopeChanged');
    }

    enterContainerScope(containerId) {
        this.setScope(containerId);
    }

    exitToParentScope() {
        const sc = this.getScopeContainer();
        if (!sc) return false;
        this.setScope(sc.parentNodeId || null);
        return true;
    }

    getScopeBreadcrumb() {
        const crumbs = [{ id: null, title: null }];
        if (!this.diagram || !this.currentScopeParentId) return crumbs;
        const chain = [];
        const visited = new Set();
        let curr = this.diagram.nodes.find(n => n.id === this.currentScopeParentId);
        while (curr && !visited.has(curr.id)) {
            visited.add(curr.id);
            chain.unshift({ id: curr.id, title: curr.title || '' });
            curr = curr.parentNodeId ? this.diagram.nodes.find(n => n.id === curr.parentNodeId) : null;
        }
        return crumbs.concat(chain);
    }

    getScopeNodes(scopeParentId = this.currentScopeParentId) {
        if (!this.diagram) return [];
        const pid = scopeParentId || null;
        return this.diagram.nodes.filter(n => (n.parentNodeId || null) === pid);
    }

    getScopeEdges(scopeParentId = this.currentScopeParentId) {
        if (!this.diagram) return [];
        const scopeIds = new Set(this.getScopeNodes(scopeParentId).map(n => n.id));
        return this.diagram.edges.filter(e => scopeIds.has(e.sourceNodeId) && scopeIds.has(e.targetNodeId));
    }

    setMode(mode) {
        if (mode === 'edit' && !this.canEditDiagram()) {
            this.mode = 'view';
        } else {
            this.mode = mode === 'view' ? 'view' : 'edit';
        }
        if (this.mode === 'view') {
            this.tool = 'select';
            this.selectedNodeId = null;
            this.selectedNodeIds = new Set();
            this.selectedEdgeId = null;
            this.mobileMultiSelectMode = false;
        }
        this.emit('modeChanged');
    }

    setTool(tool) {
        if (!this.isEditMode() && tool !== 'pan' && tool !== 'select') return;
        this.tool = tool;
        this.emit('toolChanged');
    }

    isNodeSelected(nodeId) {
        return Boolean(nodeId && this.selectedNodeIds.has(nodeId));
    }

    getSelectedNodeIds() {
        return Array.from(this.selectedNodeIds);
    }

    hasMultiSelection() {
        return this.selectedNodeIds.size > 1 || (this.mobileMultiSelectMode && this.selectedNodeIds.size > 0);
    }

    selectNode(nodeId) {
        this.selectedNodeIds = new Set();
        if (nodeId) {
            this.selectedNodeIds.add(nodeId);
        }
        this.selectedNodeId = nodeId || null;
        this.selectedEdgeId = null;
        this.mobileMultiSelectMode = false;
        this.emit('selectionChanged');
    }

    selectNodes(nodeIds, { primaryId = null, keepMultiMode = false } = {}) {
        const scopeIds = new Set(this.getScopeNodes().map(n => n.id));
        const nextSet = new Set();
        for (const id of (nodeIds || [])) {
            if (id && scopeIds.has(id)) {
                nextSet.add(id);
            }
        }
        this.selectedNodeIds = nextSet;
        if (primaryId && nextSet.has(primaryId)) {
            this.selectedNodeId = primaryId;
        } else {
            this.selectedNodeId = nextSet.size === 1 ? Array.from(nextSet)[0] : (nextSet.size > 1 ? Array.from(nextSet)[nextSet.size - 1] : null);
        }
        this.selectedEdgeId = null;
        if (!keepMultiMode) {
            this.mobileMultiSelectMode = false;
        } else if (nextSet.size === 0) {
            this.mobileMultiSelectMode = false;
        }
        this.emit('selectionChanged');
    }

    toggleNodeSelection(nodeId, { enableMobileMultiMode = false } = {}) {
        if (!nodeId) return;
        const scopeIds = new Set(this.getScopeNodes().map(n => n.id));
        if (!scopeIds.has(nodeId)) return;

        if (this.selectedNodeIds.has(nodeId)) {
            this.selectedNodeIds.delete(nodeId);
        } else {
            this.selectedNodeIds.add(nodeId);
        }

        const arr = Array.from(this.selectedNodeIds);
        this.selectedNodeId = arr.length > 0 ? arr[arr.length - 1] : null;
        this.selectedEdgeId = null;
        if (enableMobileMultiMode) {
            this.mobileMultiSelectMode = arr.length > 0;
        } else if (arr.length === 0) {
            this.mobileMultiSelectMode = false;
        }
        this.emit('selectionChanged');
    }

    selectEdge(edgeId) {
        this.selectedEdgeId = edgeId || null;
        this.selectedNodeId = null;
        this.selectedNodeIds = new Set();
        this.mobileMultiSelectMode = false;
        this.emit('selectionChanged');
    }

    clearSelection() {
        if (this.selectedNodeId || this.selectedNodeIds.size > 0 || this.selectedEdgeId || this.mobileMultiSelectMode) {
            this.selectedNodeId = null;
            this.selectedNodeIds = new Set();
            this.selectedEdgeId = null;
            this.mobileMultiSelectMode = false;
            this.emit('selectionChanged');
        }
    }

    captureSnapshotForUndo() {
        if (!this.diagram) return null;
        return deepClone({
            title: this.diagram.title,
            description: this.diagram.description,
            backgroundColor: this.diagram.backgroundColor,
            gridEnabled: this.diagram.gridEnabled,
            gridSnapEnabled: this.diagram.gridSnapEnabled,
            gridSize: this.diagram.gridSize,
            gridStyle: this.diagram.gridStyle,
            defaultEdgeCurve: this.diagram.defaultEdgeCurve,
            defaultEdgeLineStyle: this.diagram.defaultEdgeLineStyle,
            defaultEdgeArrowType: this.diagram.defaultEdgeArrowType,
            nodes: this.diagram.nodes,
            edges: this.diagram.edges
        });
    }

    pushUndoSnapshot(snapshot = null) {
        if (!this.diagram) return;
        const snap = snapshot || this.captureSnapshotForUndo();
        this.undoStack.push(snap);
        if (this.undoStack.length > MAX_HISTORY) {
            this.undoStack.shift();
        }
        this.redoStack = [];
    }

    mutate(mutatorFn, { recordUndo = true, markDirty = true } = {}) {
        if (!this.diagram) return;
        if (recordUndo) {
            this.pushUndoSnapshot();
        }
        mutatorFn(this.diagram);
        if (markDirty) {
            this.isDirty = true;
        }
        this.ensureValidScopeAndSelection();
        this.emit('diagramMutated');
    }

    commitDeferredUndo(beforeSnapshot) {
        if (!beforeSnapshot) return;
        this.pushUndoSnapshot(beforeSnapshot);
        this.isDirty = true;
        this.ensureValidScopeAndSelection();
        this.emit('diagramMutated');
    }

    undo() {
        if (!this.isEditMode() || this.undoStack.length === 0) return false;
        const current = this.captureSnapshotForUndo();
        this.redoStack.push(current);
        const prev = this.undoStack.pop();
        Object.assign(this.diagram, deepClone(prev));
        this.isDirty = true;
        this.ensureValidScopeAndSelection();
        this.emit('diagramMutated');
        return true;
    }

    redo() {
        if (!this.isEditMode() || this.redoStack.length === 0) return false;
        const current = this.captureSnapshotForUndo();
        this.undoStack.push(current);
        const next = this.redoStack.pop();
        Object.assign(this.diagram, deepClone(next));
        this.isDirty = true;
        this.ensureValidScopeAndSelection();
        this.emit('diagramMutated');
        return true;
    }

    markSaved(updatedDetail) {
        if (!this.diagram) return;
        this.diagram.revision = updatedDetail.revision;
        this.diagram.updatedAt = updatedDetail.updatedAt;
        this.isDirty = false;
        this.emit('saved');
    }

    ensureValidScopeAndSelection() {
        if (!this.diagram) return;
        if (this.currentScopeParentId && !this.diagram.nodes.some(n => n.id === this.currentScopeParentId && n.nodeType === 'container')) {
            this.currentScopeParentId = null;
        }
        const scopeIds = new Set(this.getScopeNodes().map(n => n.id));
        if (this.selectedNodeIds.size > 0) {
            for (const id of Array.from(this.selectedNodeIds)) {
                if (!scopeIds.has(id)) {
                    this.selectedNodeIds.delete(id);
                }
            }
        }
        if (this.selectedNodeId && !scopeIds.has(this.selectedNodeId)) {
            this.selectedNodeId = this.selectedNodeIds.size > 0 ? Array.from(this.selectedNodeIds)[this.selectedNodeIds.size - 1] : null;
        }
        if (this.selectedNodeId && !this.selectedNodeIds.has(this.selectedNodeId)) {
            this.selectedNodeIds.add(this.selectedNodeId);
        }
        if (this.selectedNodeIds.size === 0) {
            this.mobileMultiSelectMode = false;
        }
        if (this.selectedEdgeId && !this.diagram.edges.some(e => e.id === this.selectedEdgeId)) {
            this.selectedEdgeId = null;
        }
    }

    getNextZIndex(scopeParentId = this.currentScopeParentId) {
        const list = this.getScopeNodes(scopeParentId);
        if (list.length === 0) return 1;
        return Math.max(...list.map(n => n.zIndex || 0)) + 1;
    }

    getMinZIndex(scopeParentId = this.currentScopeParentId) {
        const list = this.getScopeNodes(scopeParentId);
        if (list.length === 0) return 0;
        return Math.min(...list.map(n => n.zIndex || 0)) - 1;
    }

    buildSavePayload() {
        const d = this.diagram;
        return {
            expectedRevision: d.revision,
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
    }
}
