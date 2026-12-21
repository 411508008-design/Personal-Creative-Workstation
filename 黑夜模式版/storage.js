(function (global) {
  'use strict';

  const GUEST_KEY = 'pcw_v4_guest';
  const LEGACY_V4_KEY = 'pcw_v4';
  const LEGACY_V3_KEY = 'pcw3';
  const MIGRATED_FLAG_KEY = 'pcw_v4_guest_migrated_for';
  const GRAPH_VIEW_KEY = 'pcw_v4_graph_views';
  const MAX_DOC_CONTENT_BYTES = 800000;

  const PCW = (global.PCW = global.PCW || {});

  let currentUid = null;

  function loadLocalGraphViews() {
    try {
      const raw = global.localStorage.getItem(GRAPH_VIEW_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }

  function saveLocalGraphView(graphId, panX, panY, zoom) {
    if (!graphId) return;
    try {
      const views = loadLocalGraphViews();
      views[graphId] = {
        panX: Number.isFinite(Number(panX)) ? Number(panX) : 0,
        panY: Number.isFinite(Number(panY)) ? Number(panY) : 0,
        zoom: Number.isFinite(Number(zoom)) ? Math.min(2.5, Math.max(0.25, Number(zoom))) : 1,
      };
      global.localStorage.setItem(GRAPH_VIEW_KEY, JSON.stringify(views));
    } catch (_) {}
  }

  function htmlToMarkdown(html) {
    if (!html) return '';
    const temp = document.createElement('div');
    temp.innerHTML = String(html);

    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        return node.nodeValue.replace(/\u00a0/g, ' ');
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const tag = node.tagName.toUpperCase();
      const inner = Array.from(node.childNodes).map(walk).join('');
      switch (tag) {
        case 'BR':
          return '\n';
        case 'STRONG':
        case 'B':
          return inner.trim() ? `**${inner}**` : inner;
        case 'EM':
        case 'I':
          return inner.trim() ? `*${inner}*` : inner;
        case 'H1':
          return `# ${inner.trim()}\n\n`;
        case 'H2':
        case 'H3':
          return `## ${inner.trim()}\n\n`;
        case 'BLOCKQUOTE':
          return (
            inner
              .trim()
              .split('\n')
              .map((line) => `> ${line}`)
              .join('\n') + '\n\n'
          );
        case 'LI':
          return `- ${inner.trim()}\n`;
        case 'UL':
        case 'OL':
          return `${inner}\n`;
        case 'P':
        case 'DIV':
          return `${inner.trimEnd()}\n\n`;
        default:
          return inner;
      }
    }

    return Array.from(temp.childNodes)
      .map(walk)
      .join('')
      .replace(/\n{3,}/g, '\n\n')
      .trimEnd();
  }

  function uid(prefix) {
    const rand = Math.random().toString(36).slice(2, 7);
    return `${prefix}-${Date.now().toString(36)}-${rand}`;
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function stripHtml(html) {
    if (!html) return '';
    const temp = document.createElement('div');
    temp.innerHTML = html;
    return (temp.textContent || temp.innerText || '').replace(/\u00a0/g, ' ');
  }

  function getUtf8ByteLength(str) {
    if (!str) return 0;
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(String(str)).length;
    }
    return unescape(encodeURIComponent(String(str))).length;
  }

  function formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function getStorageKeyForUid(userId) {
    return userId ? `pcw_v4_user_${userId}` : GUEST_KEY;
  }

  function createEmptyState() {
    return {
      documents: [],
      folders: [],
      graphs: [],
      nodes: [],
      graphNodes: [],
      edges: [],
      ui: {
        activeView: 'write',
        activeDocId: null,
        activeGraphId: null,
        collapsedFolderIds: [],
        updatedAt: 0,
      },
    };
  }

  function migrateLegacyPcw3(raw) {
    const state = createEmptyState();
    const docIdMap = new Map();
    const now = Date.now();

    if (Array.isArray(raw.docs)) {
      raw.docs.forEach((d) => {
        const newId = uid('doc');
        docIdMap.set(String(d.id), newId);
        state.documents.push({
          id: newId,
          title: typeof d.title === 'string' && d.title ? d.title : '未命名文件',
          folderId: null,
          contentMarkdown: typeof d.contentMarkdown === 'string' ? d.contentMarkdown : htmlToMarkdown(d.html || ''),
          updatedAt: now,
        });
      });
    }

    if (Array.isArray(raw.graphs)) {
      raw.graphs.forEach((g) => {
        const newGraphId = uid('graph');
        state.graphs.push({
          id: newGraphId,
          title: typeof g.title === 'string' && g.title ? g.title : '未命名關聯圖',
          panX: 0,
          panY: 0,
          zoom: 1,
          updatedAt: now,
        });

        const nodeIdMap = new Map();
        if (Array.isArray(g.nodes)) {
          g.nodes.forEach((n) => {
            const newNodeId = uid('node');
            nodeIdMap.set(String(n.id), newNodeId);
            const mappedDocId = n.doc != null ? docIdMap.get(String(n.doc)) || null : null;
            state.nodes.push({
              id: newNodeId,
              type: mappedDocId ? 'document' : 'independent',
              documentId: mappedDocId,
              name: typeof n.name === 'string' && n.name ? n.name : '節點',
              note: typeof n.note === 'string' ? n.note : '',
              color: typeof n.c === 'string' && n.c ? n.c : (mappedDocId ? '#7c5cbf' : '#3867d6'),
              updatedAt: now,
            });
            state.graphNodes.push({
              id: `${newGraphId}__${newNodeId}`,
              graphId: newGraphId,
              nodeId: newNodeId,
              x: Number.isFinite(Number(n.x)) ? Number(n.x) : 160,
              y: Number.isFinite(Number(n.y)) ? Number(n.y) : 160,
              updatedAt: now,
            });
          });
        }

        if (Array.isArray(g.edges)) {
          g.edges.forEach((e) => {
            const fromId = nodeIdMap.get(String(e.a));
            const toId = nodeIdMap.get(String(e.b));
            if (fromId && toId) {
              state.edges.push({
                id: uid('edge'),
                graphId: newGraphId,
                fromNodeId: fromId,
                toNodeId: toId,
                label: typeof e.t === 'string' ? e.t : '',
                direction: 'none',
                color: '#667085',
                style: 'solid',
                updatedAt: now,
              });
            }
          });
        }
      });
    }

    if (state.documents.length > 0) state.ui.activeDocId = state.documents[0].id;
    if (state.graphs.length > 0) state.ui.activeGraphId = state.graphs[0].id;
    state.ui.updatedAt = now;
    return state;
  }

  function normalizeState(raw) {
    const base = createEmptyState();
    if (!raw || typeof raw !== 'object') return base;
    const now = Date.now();

    base.folders = Array.isArray(raw.folders)
      ? raw.folders
          .filter((f) => f && f.id)
          .map((f) => ({
            id: String(f.id),
            name: typeof f.name === 'string' && f.name.trim() ? f.name : '未命名資料夾',
            parentId: f.parentId ? String(f.parentId) : null,
            updatedAt: Number.isFinite(Number(f.updatedAt)) ? Number(f.updatedAt) : now,
          }))
      : [];

    const folderIds = new Set(base.folders.map((f) => f.id));
    base.folders.forEach((f) => {
      if (f.parentId && (!folderIds.has(f.parentId) || f.parentId === f.id)) {
        f.parentId = null;
      }
    });

    base.documents = Array.isArray(raw.documents)
      ? raw.documents
          .filter((d) => d && d.id)
          .map((d) => ({
            id: String(d.id),
            title: typeof d.title === 'string' ? d.title : '未命名文件',
            folderId: d.folderId && folderIds.has(String(d.folderId)) ? String(d.folderId) : null,
            contentMarkdown:
              typeof d.contentMarkdown === 'string'
                ? d.contentMarkdown
                : htmlToMarkdown(d.contentHtml || ''),
            updatedAt: Number.isFinite(Number(d.updatedAt)) ? Number(d.updatedAt) : now,
          }))
      : [];

    const localViews = loadLocalGraphViews();
    base.graphs = Array.isArray(raw.graphs)
      ? raw.graphs
          .filter((g) => g && g.id)
          .map((g) => {
            const gId = String(g.id);
            const v = localViews[gId];
            return {
              id: gId,
              title: typeof g.title === 'string' ? g.title : '未命名關聯圖',
              panX: v && Number.isFinite(Number(v.panX))
                ? Number(v.panX)
                : Number.isFinite(Number(g.panX)) ? Number(g.panX) : 0,
              panY: v && Number.isFinite(Number(v.panY))
                ? Number(v.panY)
                : Number.isFinite(Number(g.panY)) ? Number(g.panY) : 0,
              zoom: v && Number.isFinite(Number(v.zoom))
                ? Math.min(2.5, Math.max(0.25, Number(v.zoom)))
                : Number.isFinite(Number(g.zoom)) ? Math.min(2.5, Math.max(0.25, Number(g.zoom))) : 1,
              updatedAt: Number.isFinite(Number(g.updatedAt)) ? Number(g.updatedAt) : now,
            };
          })
      : [];

    const graphIds = new Set(base.graphs.map((g) => g.id));

    // 支援新格式 (nodes + graphNodes) 以及自動升級舊格式 (node 內含 graphId, x, y)
    const nodeSeen = new Set();
    const migratedGraphNodes = [];

    if (Array.isArray(raw.nodes)) {
      raw.nodes.forEach((n) => {
        if (!n || !n.id) return;
        const nodeId = String(n.id);
        const nodeUpdatedAt = Number.isFinite(Number(n.updatedAt)) ? Number(n.updatedAt) : now;
        if (!nodeSeen.has(nodeId)) {
          nodeSeen.add(nodeId);
          base.nodes.push({
            id: nodeId,
            type: n.type === 'document' ? 'document' : 'independent',
            documentId: n.type === 'document' && n.documentId ? String(n.documentId) : null,
            name: typeof n.name === 'string' ? n.name : '新節點',
            note: typeof n.note === 'string' ? n.note : '',
            color: typeof n.color === 'string' && n.color ? n.color : '#3867d6',
            updatedAt: nodeUpdatedAt,
          });
        }
        // 若是舊版資料（node 自帶 graphId），轉成 graphNodes 紀錄
        if (n.graphId && graphIds.has(String(n.graphId)) && !Array.isArray(raw.graphNodes)) {
          const gId = String(n.graphId);
          migratedGraphNodes.push({
            id: `${gId}__${nodeId}`,
            graphId: gId,
            nodeId,
            x: Number.isFinite(Number(n.x)) ? Number(n.x) : 120,
            y: Number.isFinite(Number(n.y)) ? Number(n.y) : 120,
            updatedAt: nodeUpdatedAt,
          });
        }
      });
    }

    const nodeIds = new Set(base.nodes.map((n) => n.id));
    const rawGraphNodes = Array.isArray(raw.graphNodes) ? raw.graphNodes : migratedGraphNodes;
    const gnSeen = new Set();

    rawGraphNodes.forEach((gn) => {
      if (!gn || !gn.graphId || !gn.nodeId) return;
      const gId = String(gn.graphId);
      const nId = String(gn.nodeId);
      if (!graphIds.has(gId) || !nodeIds.has(nId)) return;
      const gnId = `${gId}__${nId}`;
      if (gnSeen.has(gnId)) return;
      gnSeen.add(gnId);
      base.graphNodes.push({
        id: gnId,
        graphId: gId,
        nodeId: nId,
        x: Number.isFinite(Number(gn.x)) ? Number(gn.x) : 120,
        y: Number.isFinite(Number(gn.y)) ? Number(gn.y) : 120,
        updatedAt: Number.isFinite(Number(gn.updatedAt)) ? Number(gn.updatedAt) : now,
      });
    });

    const placedPairs = new Set(base.graphNodes.map((gn) => `${gn.graphId}::${gn.nodeId}`));
    base.edges = Array.isArray(raw.edges)
      ? raw.edges
          .filter(
            (e) =>
              e &&
              e.id &&
              graphIds.has(String(e.graphId)) &&
              placedPairs.has(`${String(e.graphId)}::${String(e.fromNodeId)}`) &&
              placedPairs.has(`${String(e.graphId)}::${String(e.toNodeId)}`)
          )
          .map((e) => ({
            id: String(e.id),
            graphId: String(e.graphId),
            fromNodeId: String(e.fromNodeId),
            toNodeId: String(e.toNodeId),
            label: typeof e.label === 'string' ? e.label : '',
            direction: ['none', 'forward', 'both'].includes(e.direction) ? e.direction : 'none',
            color: typeof e.color === 'string' && e.color ? e.color : '#667085',
            style: ['solid', 'dashed', 'dotted'].includes(e.style) ? e.style : 'solid',
            updatedAt: Number.isFinite(Number(e.updatedAt)) ? Number(e.updatedAt) : now,
          }))
      : [];

    const docIds = new Set(base.documents.map((d) => d.id));
    const rawUi = raw.ui && typeof raw.ui === 'object' ? raw.ui : {};
    base.ui.activeView = rawUi.activeView === 'graph' ? 'graph' : 'write';
    base.ui.activeDocId =
      rawUi.activeDocId && docIds.has(String(rawUi.activeDocId))
        ? String(rawUi.activeDocId)
        : base.documents[0]?.id || null;
    base.ui.activeGraphId =
      rawUi.activeGraphId && graphIds.has(String(rawUi.activeGraphId))
        ? String(rawUi.activeGraphId)
        : base.graphs[0]?.id || null;
    base.ui.collapsedFolderIds = Array.isArray(rawUi.collapsedFolderIds)
      ? rawUi.collapsedFolderIds.map(String).filter((id) => folderIds.has(id))
      : [];
    base.ui.updatedAt = Number.isFinite(Number(rawUi.updatedAt)) ? Number(rawUi.updatedAt) : 0;

    return base;
  }

  function hasAnyUserContent(state) {
    if (!state) return false;
    return (
      state.documents.length > 0 ||
      state.folders.length > 0 ||
      state.graphs.length > 0 ||
      state.nodes.length > 0 ||
      state.graphNodes.length > 0 ||
      state.edges.length > 0
    );
  }

  function loadGuestOrLegacyLocalState() {
    try {
      const guestSaved = global.localStorage.getItem(GUEST_KEY);
      if (guestSaved) {
        return normalizeState(JSON.parse(guestSaved));
      }
      const legacyV4 = global.localStorage.getItem(LEGACY_V4_KEY);
      if (legacyV4) {
        const normalized = normalizeState(JSON.parse(legacyV4));
        global.localStorage.setItem(GUEST_KEY, JSON.stringify(normalized));
        return normalized;
      }
      const legacyV3 = global.localStorage.getItem(LEGACY_V3_KEY);
      if (legacyV3) {
        const migrated = migrateLegacyPcw3(JSON.parse(legacyV3));
        global.localStorage.setItem(GUEST_KEY, JSON.stringify(migrated));
        return migrated;
      }
    } catch (err) {
      console.error('載入本機資料失敗：', err);
    }
    return createEmptyState();
  }

  function readUnmigratedLocalDataFor(userId) {
    try {
      const migratedFor = global.localStorage.getItem(MIGRATED_FLAG_KEY);
      if (migratedFor && migratedFor === userId) {
        return null;
      }
      const candidates = [
        global.localStorage.getItem(GUEST_KEY),
        global.localStorage.getItem(LEGACY_V4_KEY),
      ];
      for (const raw of candidates) {
        if (!raw) continue;
        const parsed = normalizeState(JSON.parse(raw));
        if (hasAnyUserContent(parsed)) return parsed;
      }
      const v3Raw = global.localStorage.getItem(LEGACY_V3_KEY);
      if (v3Raw) {
        const parsed = migrateLegacyPcw3(JSON.parse(v3Raw));
        if (hasAnyUserContent(parsed)) return parsed;
      }
    } catch (err) {
      console.error('讀取待轉移本機資料失敗：', err);
    }
    return null;
  }

  function markGuestDataMigrated(userId) {
    try {
      if (userId) {
        global.localStorage.setItem(MIGRATED_FLAG_KEY, userId);
      }
    } catch (_) {}
  }

  function loadStateForUid(userId) {
    if (!userId) {
      return loadGuestOrLegacyLocalState();
    }
    try {
      const raw = global.localStorage.getItem(getStorageKeyForUid(userId));
      if (raw) {
        return normalizeState(JSON.parse(raw));
      }
    } catch (err) {
      console.error('載入帳號本機快取失敗：', err);
    }
    return createEmptyState();
  }

  function switchAccountStorage(userId) {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    currentUid = userId || null;
    PCW.state = loadStateForUid(currentUid);
    return PCW.state;
  }

  let saveTimer = null;

  function setStatus(text, isSaving) {
    const el = document.getElementById('saveStatus');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('is-saving', Boolean(isSaving));
  }

  function writeCurrentToLocalStorage() {
    const key = getStorageKeyForUid(currentUid);
    global.localStorage.setItem(key, JSON.stringify(PCW.state));
  }

  function saveStateNow(options) {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    try {
      writeCurrentToLocalStorage();
      if (PCW.sync && PCW.sync.isSignedIn && PCW.sync.isSignedIn()) {
        PCW.sync.notifyLocalChange({ immediate: true, reason: options?.reason });
      } else {
        setStatus('已儲存', false);
      }
    } catch (err) {
      console.error('儲存本機資料失敗：', err);
      setStatus('儲存失敗（本機空間不足或受限）', false);
    }
  }

  function saveStateSilent() {
    try {
      writeCurrentToLocalStorage();
      if (PCW.sync && PCW.sync.isSignedIn && PCW.sync.isSignedIn()) {
        PCW.sync.notifyLocalChange({ immediate: false, silent: true, reason: 'ui' });
      }
    } catch (err) {
      console.error('儲存本機資料失敗：', err);
    }
  }

  function scheduleSave(delayMs, options) {
    setStatus('儲存中…', true);
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveStateNow(options), typeof delayMs === 'number' ? delayMs : 250);
  }

  PCW.MAX_DOC_CONTENT_BYTES = MAX_DOC_CONTENT_BYTES;
  PCW.state = loadStateForUid(null);
  PCW.uid = uid;
  PCW.escapeHtml = escapeHtml;
  PCW.stripHtml = stripHtml;
  PCW.htmlToMarkdown = htmlToMarkdown;
  PCW.saveLocalGraphView = saveLocalGraphView;
  PCW.getUtf8ByteLength = getUtf8ByteLength;
  PCW.formatTime = formatTime;
  PCW.createEmptyState = createEmptyState;
  PCW.normalizeState = normalizeState;
  PCW.hasAnyUserContent = hasAnyUserContent;
  PCW.switchAccountStorage = switchAccountStorage;
  PCW.readUnmigratedLocalDataFor = readUnmigratedLocalDataFor;
  PCW.markGuestDataMigrated = markGuestDataMigrated;
  PCW.getCurrentStorageUid = () => currentUid;
  PCW.writeCurrentToLocalStorage = writeCurrentToLocalStorage;
  PCW.saveStateNow = saveStateNow;
  PCW.saveStateSilent = saveStateSilent;
  PCW.scheduleSave = scheduleSave;
  PCW.setStatus = setStatus;
})(window);
