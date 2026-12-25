// Diagram State Store + Multi-Level Scope + Clipboard + Undo/Redo History Stack (No Auto-Save)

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
        this.clipboard = null; // { mode: 'copy' | 'cut', nodes: [...], edges: [...] }

        this.mode = 'edit'; // 'edit' | 'view'
        this.tool = 'select'; // 'select' | 'node' | 'container' | 'image' | 'sticky' | 'edge' | 'pan'
        this.showStickyNotes = true;
        this.selectedNodeId = null;
        this.selectedEdgeId = null;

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
        this.selectedEdgeId = null;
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
        this.selectedEdgeId = null;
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
            this.selectedEdgeId = null;
        }
        this.emit('modeChanged');
    }

    setTool(tool) {
        if (!this.isEditMode() && tool !== 'pan' && tool !== 'select') return;
        this.tool = tool;
        this.emit('toolChanged');
    }

    selectNode(nodeId) {
        this.selectedNodeId = nodeId || null;
        this.selectedEdgeId = null;
        this.emit('selectionChanged');
    }

    selectEdge(edgeId) {
        this.selectedEdgeId = edgeId || null;
        this.selectedNodeId = null;
        this.emit('selectionChanged');
    }

    clearSelection() {
        if (this.selectedNodeId || this.selectedEdgeId) {
            this.selectedNodeId = null;
            this.selectedEdgeId = null;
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
        if (this.selectedNodeId) {
            const sel = this.diagram.nodes.find(n => n.id === this.selectedNodeId);
            if (!sel || (sel.parentNodeId || null) !== (this.currentScopeParentId || null)) {
                this.selectedNodeId = null;
            }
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
