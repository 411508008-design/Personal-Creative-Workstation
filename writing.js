(function (global) {
  'use strict';

  const PCW = (global.PCW = global.PCW || {});

  const els = {};

  function cacheElements() {
    els.writeSidebar = document.getElementById('writeSidebar');
    els.docSearch = document.getElementById('docSearch');
    els.btnClearSearch = document.getElementById('btnClearSearch');
    els.folderTree = document.getElementById('folderTree');
    els.writeEmpty = document.getElementById('writeEmpty');
    els.editorBox = document.getElementById('editorBox');
    els.docTitle = document.getElementById('docTitle');
    els.docContent = document.getElementById('docContent');
    els.mdBackdrop = document.getElementById('mdBackdrop');
    els.editorScroll = document.getElementById('editorScroll');
    els.editorToolbar = document.getElementById('editorToolbar');
    els.wordCount = document.getElementById('wordCount');
    els.docModified = document.getElementById('docModified');
    els.btnAddFolder = document.getElementById('btnAddFolder');
    els.btnAddDoc = document.getElementById('btnAddDoc');
    els.btnEmptyAddDoc = document.getElementById('btnEmptyAddDoc');
    els.btnFocusMode = document.getElementById('btnFocusMode');
    els.btnDocRevisions = document.getElementById('btnDocRevisions');
    els.btnMoveDoc = document.getElementById('btnMoveDoc');
    els.btnDeleteDoc = document.getElementById('btnDeleteDoc');
    els.btnUndo = document.getElementById('btnUndo');
    els.btnRedo = document.getElementById('btnRedo');
    els.remoteDocBanner = document.getElementById('remoteDocBanner');
    els.btnApplyRemoteDoc = document.getElementById('btnApplyRemoteDoc');
    els.btnDismissRemoteDoc = document.getElementById('btnDismissRemoteDoc');
  }

  let pendingRemoteDocUpdate = null;

  function isEditorFocused() {
    const active = document.activeElement;
    if (!active) return false;
    return active === els.docTitle || active === els.docContent || els.docContent.contains(active);
  }

  function showRemoteDocBanner(remoteDoc) {
    pendingRemoteDocUpdate = remoteDoc;
    if (els.remoteDocBanner) {
      els.remoteDocBanner.hidden = false;
    }
  }

  function hideRemoteDocBanner() {
    pendingRemoteDocUpdate = null;
    if (els.remoteDocBanner) {
      els.remoteDocBanner.hidden = true;
    }
  }

  function getActiveDoc() {
    const id = PCW.state.ui.activeDocId;
    return PCW.state.documents.find((d) => d.id === id) || null;
  }

  function isFolderCollapsed(folderId) {
    return PCW.state.ui.collapsedFolderIds.includes(folderId);
  }

  function setFolderCollapsed(folderId, collapsed) {
    const list = PCW.state.ui.collapsedFolderIds;
    const idx = list.indexOf(folderId);
    if (collapsed && idx === -1) list.push(folderId);
    if (!collapsed && idx !== -1) list.splice(idx, 1);
  }

  function getFolderPath(folderId) {
    const parts = [];
    let currentId = folderId;
    const guard = new Set();
    while (currentId && !guard.has(currentId)) {
      guard.add(currentId);
      const folder = PCW.state.folders.find((f) => f.id === currentId);
      if (!folder) break;
      parts.unshift(folder.name);
      currentId = folder.parentId;
    }
    return parts.join(' / ');
  }

  function getDescendantFolderIds(rootFolderId) {
    const result = new Set([rootFolderId]);
    let added = true;
    while (added) {
      added = false;
      PCW.state.folders.forEach((f) => {
        if (f.parentId && result.has(f.parentId) && !result.has(f.id)) {
          result.add(f.id);
          added = true;
        }
      });
    }
    return result;
  }

  function buildFolderOptions(excludeSet) {
    const options = [{ value: '', label: '根目錄（最上層）' }];
    function walk(parentId, depth) {
      const children = PCW.state.folders.filter((f) => (f.parentId || null) === parentId);
      children.forEach((folder) => {
        if (excludeSet && excludeSet.has(folder.id)) return;
        const prefix = depth > 0 ? `${'　'.repeat(depth)}└ ` : '';
        options.push({ value: folder.id, label: `${prefix}${folder.name}` });
        walk(folder.id, depth + 1);
      });
    }
    walk(null, 0);
    return options;
  }

  function countWordsFromElement(el) {
    const raw = (el.value != null ? el.value : el.textContent || '').replace(/\u00a0/g, ' ');
    return raw.replace(/\s+/g, '').length;
  }

  // ---------------- 依文件分開管理的復原 / 重作系統 ----------------

  const UNDO_SESSION_KEY = 'pcw_undo_temp_v1';
  const MAX_UNDO_STEPS_PER_DOC = 50;
  const MAX_SAVED_UNDO_STEPS = 30;
  const MAX_CACHED_DOC_HISTORIES = 12;

  // Map<docId, { undoStack: Array, redoStack: Array, current: { content, selStart, selEnd }, lastPushAt, lastKind, unsaved: boolean, touchedAt: number }>
  const docHistoryMap = new Map();

  function loadUndoTempSession() {
    try {
      const raw = global.sessionStorage.getItem(UNDO_SESSION_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;
      Object.keys(parsed).forEach((docId) => {
        const entry = parsed[docId];
        if (entry && entry.current && typeof entry.current.content === 'string') {
          docHistoryMap.set(docId, {
            undoStack: Array.isArray(entry.undoStack) ? entry.undoStack : [],
            redoStack: Array.isArray(entry.redoStack) ? entry.redoStack : [],
            current: entry.current,
            lastPushAt: 0,
            lastKind: 'init',
            unsaved: Boolean(entry.unsaved),
            touchedAt: Number(entry.touchedAt) || Date.now(),
          });
        }
      });
    } catch (_) {}
  }

  function persistUnsavedUndoSession() {
    try {
      const payload = {};
      docHistoryMap.forEach((hist, docId) => {
        // 僅暫存尚未完成儲存或仍有有效步驟的近期紀錄
        if (hist.unsaved && (hist.undoStack.length > 0 || hist.redoStack.length > 0)) {
          payload[docId] = {
            undoStack: hist.undoStack.slice(-20),
            redoStack: hist.redoStack.slice(-20),
            current: hist.current,
            unsaved: true,
            touchedAt: hist.touchedAt,
          };
        }
      });
      if (Object.keys(payload).length === 0) {
        global.sessionStorage.removeItem(UNDO_SESSION_KEY);
      } else {
        global.sessionStorage.setItem(UNDO_SESSION_KEY, JSON.stringify(payload));
      }
    } catch (_) {}
  }

  function ensureDocHistory(doc) {
    if (!doc) return null;
    let hist = docHistoryMap.get(doc.id);
    const currentText = doc.contentMarkdown || '';
    if (!hist) {
      hist = {
        undoStack: [],
        redoStack: [],
        current: { content: currentText, selStart: 0, selEnd: 0 },
        lastPushAt: 0,
        lastKind: 'init',
        unsaved: false,
        touchedAt: Date.now(),
      };
      docHistoryMap.set(doc.id, hist);
    } else if (!hist.unsaved && hist.current.content !== currentText) {
      // 若外部（如雲端同步或載入遠端版本）更新了文件內容，同步對齊基準
      hist.current = { content: currentText, selStart: 0, selEnd: 0 };
      hist.lastPushAt = 0;
      hist.lastKind = 'sync';
    }
    hist.touchedAt = Date.now();
    return hist;
  }

  function syncCurrentCursorSelection() {
    const doc = getActiveDoc();
    if (!doc || !els.docContent) return;
    const hist = docHistoryMap.get(doc.id);
    if (!hist) return;
    if (els.docContent.value === hist.current.content) {
      hist.current.selStart = els.docContent.selectionStart || 0;
      hist.current.selEnd = els.docContent.selectionEnd || 0;
    }
  }

  function updateUndoRedoButtons() {
    if (!els.btnUndo || !els.btnRedo) return;
    const doc = getActiveDoc();
    const hist = doc ? docHistoryMap.get(doc.id) : null;
    const canUndo = Boolean(hist && hist.undoStack.length > 0);
    const canRedo = Boolean(hist && hist.redoStack.length > 0);
    els.btnUndo.disabled = !canUndo;
    els.btnRedo.disabled = !canRedo;
  }

  function recordDocEdit(doc, editKind) {
    if (!doc || !els.docContent) return;
    const hist = ensureDocHistory(doc);
    const newContent = els.docContent.value;
    const selStart = els.docContent.selectionStart || 0;
    const selEnd = els.docContent.selectionEnd || 0;

    if (newContent === hist.current.content) {
      hist.current.selStart = selStart;
      hist.current.selEnd = selEnd;
      updateUndoRedoButtons();
      return;
    }

    const now = Date.now();
    const prevContent = hist.current.content;
    const delta = newContent.length - prevContent.length;
    const prevLines = (prevContent.match(/\n/g) || []).length;
    const nextLines = (newContent.match(/\n/g) || []).length;
    const newlineChanged = prevLines !== nextLines;

    let shouldCoalesce = false;
    let nextKind = editKind;

    if (editKind === 'input') {
      nextKind = delta < 0 ? 'delete' : 'insert';
      shouldCoalesce =
        hist.undoStack.length > 0 &&
        hist.lastKind === nextKind &&
        !newlineChanged &&
        Math.abs(delta) <= 4 &&
        now - hist.lastPushAt < 850;
    }

    if (!shouldCoalesce) {
      hist.undoStack.push({
        content: hist.current.content,
        selStart: hist.current.selStart,
        selEnd: hist.current.selEnd,
      });
      if (hist.undoStack.length > MAX_UNDO_STEPS_PER_DOC) {
        hist.undoStack.splice(0, hist.undoStack.length - MAX_UNDO_STEPS_PER_DOC);
      }
      hist.lastPushAt = now;
      hist.lastKind = nextKind;
    }

    hist.redoStack = [];
    hist.current = { content: newContent, selStart, selEnd };
    hist.unsaved = true;
    hist.touchedAt = now;

    persistUnsavedUndoSession();
    updateUndoRedoButtons();
  }

  function performUndo() {
    const doc = getActiveDoc();
    if (!doc || isComposing) return;
    const hist = ensureDocHistory(doc);
    if (!hist || hist.undoStack.length === 0) {
      updateUndoRedoButtons();
      return;
    }

    hist.redoStack.push({
      content: els.docContent.value,
      selStart: els.docContent.selectionStart || 0,
      selEnd: els.docContent.selectionEnd || 0,
    });

    const prev = hist.undoStack.pop();
    hist.current = { ...prev };
    hist.lastPushAt = 0;
    hist.lastKind = 'undo';
    hist.unsaved = true;
    hist.touchedAt = Date.now();

    els.docContent.value = prev.content;
    doc.contentMarkdown = prev.content;
    doc.updatedAt = PCW.nextTimestamp(doc.updatedAt);

    els.docContent.focus();
    const safeStart = Math.min(prev.selStart || 0, prev.content.length);
    const safeEnd = Math.min(prev.selEnd || 0, prev.content.length);
    els.docContent.setSelectionRange(safeStart, safeEnd);

    syncMarkdownOverlay();
    updateWordCountAndTime(doc);
    persistUnsavedUndoSession();
    updateUndoRedoButtons();
    PCW.scheduleSave(250);
  }

  function performRedo() {
    const doc = getActiveDoc();
    if (!doc || isComposing) return;
    const hist = ensureDocHistory(doc);
    if (!hist || hist.redoStack.length === 0) {
      updateUndoRedoButtons();
      return;
    }

    hist.undoStack.push({
      content: els.docContent.value,
      selStart: els.docContent.selectionStart || 0,
      selEnd: els.docContent.selectionEnd || 0,
    });

    const next = hist.redoStack.pop();
    hist.current = { ...next };
    hist.lastPushAt = 0;
    hist.lastKind = 'redo';
    hist.unsaved = true;
    hist.touchedAt = Date.now();

    els.docContent.value = next.content;
    doc.contentMarkdown = next.content;
    doc.updatedAt = PCW.nextTimestamp(doc.updatedAt);

    els.docContent.focus();
    const safeStart = Math.min(next.selStart || 0, next.content.length);
    const safeEnd = Math.min(next.selEnd || 0, next.content.length);
    els.docContent.setSelectionRange(safeStart, safeEnd);

    syncMarkdownOverlay();
    updateWordCountAndTime(doc);
    persistUnsavedUndoSession();
    updateUndoRedoButtons();
    PCW.scheduleSave(250);
  }

  function cleanupUnneededUndoRecords() {
    const validDocIds = new Set((PCW.state.documents || []).map((d) => d.id));
    const activeId = PCW.state.ui.activeDocId;

    // 1. 移除已刪除文件的復原紀錄，並標記所有已存檔文件的暫存狀態為已落盤
    docHistoryMap.forEach((hist, docId) => {
      if (!validDocIds.has(docId)) {
        docHistoryMap.delete(docId);
        return;
      }
      hist.unsaved = false;
      // 已儲存的非當前開啟文件若無重作需求，裁剪過舊步驟以釋放記憶體
      if (docId !== activeId) {
        if (hist.undoStack.length > 10) {
          hist.undoStack = hist.undoStack.slice(-10);
        }
        if (hist.redoStack.length === 0 && hist.undoStack.length === 0) {
          docHistoryMap.delete(docId);
        }
      } else if (hist.undoStack.length > MAX_SAVED_UNDO_STEPS) {
        hist.undoStack = hist.undoStack.slice(-MAX_SAVED_UNDO_STEPS);
      }
    });

    // 2. 若同時保留超過上限數量的文件歷史，清除最久未使用的非活動文件紀錄
    if (docHistoryMap.size > MAX_CACHED_DOC_HISTORIES) {
      const inactiveEntries = Array.from(docHistoryMap.entries())
        .filter(([id]) => id !== activeId)
        .sort((a, b) => a[1].touchedAt - b[1].touchedAt);
      while (docHistoryMap.size > MAX_CACHED_DOC_HISTORIES && inactiveEntries.length > 0) {
        const [oldId] = inactiveEntries.shift();
        docHistoryMap.delete(oldId);
      }
    }

    // 3. 儲存成功後清除 sessionStorage 中不再需要的未存檔暫存復原紀錄
    persistUnsavedUndoSession();
    updateUndoRedoButtons();
  }

  function updateRevisionsButtonState() {
    if (!els.btnDocRevisions) return;
    const doc = getActiveDoc();
    const linked = Boolean(PCW.sync && PCW.sync.isLinked && PCW.sync.isLinked());
    els.btnDocRevisions.hidden = !doc || !linked;
  }

  function updateToolbarStates() {
    updateUndoRedoButtons();
    updateRevisionsButtonState();
  }

  let folderLongPressTimer = null;
  let lastTouchFolderMenuAt = 0;

  function cancelFolderLongPress() {
    if (folderLongPressTimer) {
      clearTimeout(folderLongPressTimer);
      folderLongPressTimer = null;
    }
  }

  function isMobileViewport() {
    return Boolean(global.matchMedia && global.matchMedia('(max-width: 768px)').matches);
  }

  function attachTreeTouchLongPress(row, onLongPress) {
    let pointerState = null;
    let suppressClickUntil = 0;

    row.addEventListener('selectstart', (e) => {
      e.preventDefault();
    });

    row.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' || e.button !== 0) return;
      if (e.target.closest('.tree-actions')) return;

      cancelFolderLongPress();
      const startX = e.clientX;
      const startY = e.clientY;
      pointerState = { pointerId: e.pointerId, startX, startY };

      folderLongPressTimer = setTimeout(() => {
        folderLongPressTimer = null;
        pointerState = null;
        suppressClickUntil = Date.now() + 650;
        lastTouchFolderMenuAt = Date.now();
        onLongPress(startX, startY);
      }, 500);
    });

    row.addEventListener('pointermove', (e) => {
      if (!pointerState || pointerState.pointerId !== e.pointerId) return;
      if (Math.hypot(e.clientX - pointerState.startX, e.clientY - pointerState.startY) > 10) {
        cancelFolderLongPress();
        pointerState = null;
      }
    });

    const clearPointer = (e) => {
      if (pointerState && pointerState.pointerId === e.pointerId) {
        cancelFolderLongPress();
        pointerState = null;
      }
    };

    row.addEventListener('pointerup', clearPointer);
    row.addEventListener('pointercancel', clearPointer);

    row.addEventListener(
      'click',
      (e) => {
        if (Date.now() < suppressClickUntil) {
          suppressClickUntil = 0;
          e.preventDefault();
          e.stopPropagation();
        }
      },
      true
    );
  }

  function renderTree() {
    cancelFolderLongPress();
    const query = (els.docSearch.value || '').trim().toLowerCase();
    els.btnClearSearch.hidden = !query;

    const activeDocId = PCW.state.ui.activeDocId;
    els.folderTree.innerHTML = '';

    if (query) {
      const matches = PCW.state.documents.filter((doc) => {
        const titleMatch = (doc.title || '').toLowerCase().includes(query);
        const bodyMatch = (doc.contentMarkdown || '').toLowerCase().includes(query);
        return titleMatch || bodyMatch;
      });

      if (matches.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'tree-empty';
        empty.textContent = '找不到符合條件的文件';
        els.folderTree.appendChild(empty);
        return;
      }

      matches.forEach((doc) => {
        const row = createDocRow(doc, activeDocId, getFolderPath(doc.folderId));
        els.folderTree.appendChild(row);
      });
      return;
    }

    if (PCW.state.folders.length === 0 && PCW.state.documents.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'tree-empty';
      empty.textContent = '尚無文件或資料夾';
      els.folderTree.appendChild(empty);
      return;
    }

    function renderBranch(parentId, container) {
      const folders = PCW.state.folders.filter((f) => (f.parentId || null) === parentId);
      const docs = PCW.state.documents.filter((d) => (d.folderId || null) === parentId);

      folders.forEach((folder) => {
        const collapsed = isFolderCollapsed(folder.id);
        const wrap = document.createElement('div');
        wrap.className = 'tree-folder';

        const row = document.createElement('div');
        row.className = 'tree-row';
        row.dataset.folderId = folder.id;

        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'tree-toggle';
        toggleBtn.textContent = collapsed ? '▸' : '▾';
        toggleBtn.title = collapsed ? '展開資料夾' : '收合資料夾';

        const labelBtn = document.createElement('button');
        labelBtn.type = 'button';
        labelBtn.className = 'tree-label';
        labelBtn.innerHTML = `📁 <span>${PCW.escapeHtml(folder.name)}</span>`;

        const actions = document.createElement('div');
        actions.className = 'tree-actions';

        const addChildDocBtn = document.createElement('button');
        addChildDocBtn.type = 'button';
        addChildDocBtn.className = 'tree-action-add';
        addChildDocBtn.textContent = '+頁';
        addChildDocBtn.title = '在此新增文件';
        addChildDocBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          createDocument(folder.id);
        });

        const addSubFolderBtn = document.createElement('button');
        addSubFolderBtn.type = 'button';
        addSubFolderBtn.className = 'tree-action-add';
        addSubFolderBtn.textContent = '+夾';
        addSubFolderBtn.title = '新增子資料夾';
        addSubFolderBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          promptCreateFolder(folder.id);
        });

        const moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.textContent = '⋯';
        moreBtn.title = '資料夾選單';
        moreBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const rect = moreBtn.getBoundingClientRect();
          openFolderMenu(folder, rect.right, rect.bottom);
        });

        actions.append(addChildDocBtn, addSubFolderBtn, moreBtn);
        row.append(toggleBtn, labelBtn, actions);

        const toggleFolder = () => {
          setFolderCollapsed(folder.id, !isFolderCollapsed(folder.id));
          PCW.saveStateSilent();
          renderTree();
        };

        toggleBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          toggleFolder();
        });
        labelBtn.addEventListener('click', toggleFolder);
        attachTreeTouchLongPress(row, (cx, cy) => {
          openFolderMenu(folder, cx, cy);
        });
        row.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          cancelFolderLongPress();
          if (Date.now() - lastTouchFolderMenuAt < 650) return;
          openFolderMenu(folder, e.clientX, e.clientY);
        });

        wrap.appendChild(row);

        if (!collapsed) {
          const childrenBox = document.createElement('div');
          childrenBox.className = 'tree-children';
          renderBranch(folder.id, childrenBox);
          wrap.appendChild(childrenBox);
        }

        container.appendChild(wrap);
      });

      docs.forEach((doc) => {
        container.appendChild(createDocRow(doc, activeDocId, ''));
      });
    }

    renderBranch(null, els.folderTree);
  }

  function createDocRow(doc, activeDocId, pathLabel) {
    const row = document.createElement('div');
    row.className = `tree-row ${doc.id === activeDocId ? 'is-selected' : ''}`;
    row.dataset.docId = doc.id;

    const spacer = document.createElement('span');
    spacer.className = 'tree-toggle';
    spacer.textContent = '';

    const labelBtn = document.createElement('button');
    labelBtn.type = 'button';
    labelBtn.className = 'tree-label';
    const safeTitle = PCW.escapeHtml(doc.title || '未命名文件');
    if (pathLabel) {
      labelBtn.innerHTML = `<span>▤</span><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;">${safeTitle}<span class="search-result-meta">${PCW.escapeHtml(pathLabel)}</span></span>`;
    } else {
      labelBtn.innerHTML = `<span>▤</span><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;">${safeTitle}</span>`;
    }

    const actions = document.createElement('div');
    actions.className = 'tree-actions';

    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.textContent = '⋯';
    moreBtn.title = '文件操作';
    moreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const rect = moreBtn.getBoundingClientRect();
      openDocMenu(doc, rect.right, rect.bottom);
    });

    actions.appendChild(moreBtn);
    row.append(spacer, labelBtn, actions);

    labelBtn.addEventListener('click', () => selectDocument(doc.id));
    attachTreeTouchLongPress(row, (cx, cy) => {
      openDocMenu(doc, cx, cy);
    });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      cancelFolderLongPress();
      if (Date.now() - lastTouchFolderMenuAt < 650) return;
      openDocMenu(doc, e.clientX, e.clientY);
    });

    return row;
  }

  function renderEditor(options) {
    const preserve = Boolean(options && options.preserveActiveEditor);
    const doc = getActiveDoc();
    els.writeEmpty.hidden = Boolean(doc);
    els.editorBox.hidden = !doc;

    if (!doc) {
      hideRemoteDocBanner();
      if (document.body.classList.contains('focus-mode')) {
        toggleFocusMode(false);
      }
      updateToolbarStates();
      return;
    }

    if (preserve && isEditorFocused()) {
      updateRevisionsButtonState();
      return;
    }

    hideRemoteDocBanner();
    if (els.docTitle.value !== doc.title) {
      els.docTitle.value = doc.title || '';
    }
    if (els.docContent.value !== (doc.contentMarkdown || '')) {
      els.docContent.value = doc.contentMarkdown || '';
    }
    ensureDocHistory(doc);
    syncMarkdownOverlay();
    if (!preserve) {
      els.editorScroll.scrollTop = 0;
    }
    updateWordCountAndTime(doc);
    updateToolbarStates();
  }

  function updateWordCountAndTime(doc) {
    const count = countWordsFromElement(els.docContent);
    els.wordCount.textContent = `${count} 字`;
    els.docModified.textContent = doc && doc.updatedAt ? `最後編輯：${PCW.formatTime(doc.updatedAt)}` : '';
  }

  function selectDocument(docId) {
    const doc = PCW.state.documents.find((d) => d.id === docId);
    if (!doc) return;
    PCW.state.ui.activeDocId = doc.id;

    // 確保所在資料夾展開
    let parentId = doc.folderId;
    const guard = new Set();
    while (parentId && !guard.has(parentId)) {
      guard.add(parentId);
      setFolderCollapsed(parentId, false);
      const folder = PCW.state.folders.find((f) => f.id === parentId);
      parentId = folder ? folder.parentId : null;
    }

    PCW.saveStateSilent();
    renderTree();
    renderEditor();
    if (PCW.closeDrawer) PCW.closeDrawer();
  }

  function createDocument(folderId) {
    const targetFolderId = folderId || null;
    if (targetFolderId) setFolderCollapsed(targetFolderId, false);

    const doc = {
      id: PCW.uid('doc'),
      title: '未命名文件',
      folderId: targetFolderId,
      contentMarkdown: '',
      updatedAt: PCW.nextTimestamp(),
    };
    PCW.state.documents.unshift(doc);
    PCW.state.ui.activeDocId = doc.id;
    PCW.saveStateNow();
    renderTree();
    renderEditor();
    els.docTitle.focus();
    els.docTitle.select();
  }

  function promptCreateFolder(parentId) {
    PCW.openDialog({
      title: parentId ? '新增子資料夾' : '新增資料夾',
      fields: [
        { name: 'name', label: '資料夾名稱', type: 'text', value: '', placeholder: '例如：人物設定、第一章', required: true },
      ],
      confirmText: '建立',
      onConfirm: (values) => {
        const folder = {
          id: PCW.uid('folder'),
          name: values.name.trim(),
          parentId: parentId || null,
          updatedAt: PCW.nextTimestamp(),
        };
        if (parentId) setFolderCollapsed(parentId, false);
        PCW.state.folders.push(folder);
        PCW.saveStateNow();
        renderTree();
      },
    });
  }

  function promptRenameFolder(folder) {
    PCW.openDialog({
      title: '重新命名資料夾',
      fields: [
        { name: 'name', label: '資料夾名稱', type: 'text', value: folder.name, required: true },
      ],
      confirmText: '儲存',
      onConfirm: (values) => {
        folder.name = values.name.trim();
        folder.updatedAt = PCW.nextTimestamp(folder.updatedAt);
        PCW.saveStateNow();
        renderTree();
      },
    });
  }

  function promptMoveFolder(folder) {
    const excluded = getDescendantFolderIds(folder.id);
    const options = buildFolderOptions(excluded);
    PCW.openDialog({
      title: `移動資料夾「${folder.name}」`,
      fields: [
        { name: 'parentId', label: '目標位置', type: 'select', value: folder.parentId || '', options },
      ],
      confirmText: '移動',
      onConfirm: (values) => {
        folder.parentId = values.parentId || null;
        folder.updatedAt = PCW.nextTimestamp(folder.updatedAt);
        if (folder.parentId) setFolderCollapsed(folder.parentId, false);
        PCW.saveStateNow();
        renderTree();
      },
    });
  }

  function promptDeleteFolder(folder) {
    const folderSet = getDescendantFolderIds(folder.id);
    const subFolderCount = folderSet.size - 1;
    const docsInside = PCW.state.documents.filter((d) => d.folderId && folderSet.has(d.folderId));
    const detail =
      subFolderCount > 0 || docsInside.length > 0
        ? `此操作將同時刪除其中的 ${subFolderCount} 個子資料夾與 ${docsInside.length} 份文件。`
        : '此資料夾目前為空。';

    PCW.openDialog({
      title: '刪除資料夾',
      message: `確定要刪除資料夾「${folder.name}」嗎？${detail}`,
      confirmText: '刪除',
      danger: true,
      onConfirm: () => {
        PCW.state.folders = PCW.state.folders.filter((f) => !folderSet.has(f.id));
        PCW.state.documents = PCW.state.documents.filter((d) => !d.folderId || !folderSet.has(d.folderId));
        PCW.state.ui.collapsedFolderIds = PCW.state.ui.collapsedFolderIds.filter((id) => !folderSet.has(id));
        if (!getActiveDoc()) {
          PCW.state.ui.activeDocId = PCW.state.documents[0]?.id || null;
        }
        PCW.saveStateNow();
        renderTree();
        renderEditor();
      },
    });
  }

  function promptRenameDoc(doc) {
    PCW.openDialog({
      title: '重新命名文件',
      fields: [
        { name: 'title', label: '文件標題', type: 'text', value: doc.title || '', required: true },
      ],
      confirmText: '儲存',
      onConfirm: (values) => {
        doc.title = values.title.trim();
        doc.updatedAt = PCW.nextTimestamp(doc.updatedAt);
        PCW.saveStateNow();
        renderTree();
        if (PCW.state.ui.activeDocId === doc.id) {
          els.docTitle.value = doc.title;
          updateWordCountAndTime(doc);
        }
      },
    });
  }

  function promptMoveDoc(doc) {
    const options = buildFolderOptions(null);
    PCW.openDialog({
      title: `移動文件「${doc.title || '未命名文件'}」`,
      fields: [
        { name: 'folderId', label: '目標資料夾', type: 'select', value: doc.folderId || '', options },
      ],
      confirmText: '移動',
      onConfirm: (values) => {
        doc.folderId = values.folderId || null;
        doc.updatedAt = PCW.nextTimestamp(doc.updatedAt);
        if (doc.folderId) setFolderCollapsed(doc.folderId, false);
        PCW.saveStateNow();
        renderTree();
      },
    });
  }

  function promptDeleteDoc(doc) {
    PCW.openDialog({
      title: '刪除文件',
      message: `確定要刪除文件「${doc.title || '未命名文件'}」嗎？此動作無法復原。`,
      confirmText: '刪除',
      danger: true,
      onConfirm: () => {
        PCW.state.documents = PCW.state.documents.filter((d) => d.id !== doc.id);
        if (PCW.state.ui.activeDocId === doc.id) {
          PCW.state.ui.activeDocId = PCW.state.documents[0]?.id || null;
        }
        PCW.saveStateNow();
        renderTree();
        renderEditor();
        if (PCW.graph && PCW.graph.refresh) PCW.graph.refresh();
      },
    });
  }

  function openFolderMenu(folder, x, y) {
    PCW.openContextMenu(x, y, [
      { label: '在此新增文件', onClick: () => createDocument(folder.id) },
      { label: '新增子資料夾', onClick: () => promptCreateFolder(folder.id) },
      { divider: true },
      { label: '重新命名', onClick: () => promptRenameFolder(folder) },
      { label: '移動資料夾…', onClick: () => promptMoveFolder(folder) },
      { label: '刪除資料夾', danger: true, onClick: () => promptDeleteFolder(folder) },
    ]);
  }

  function openDocMenu(doc, x, y) {
    PCW.openContextMenu(x, y, [
      { label: '開啟文件', onClick: () => selectDocument(doc.id) },
      { label: '重新命名', onClick: () => promptRenameDoc(doc) },
      { label: '移動到資料夾…', onClick: () => promptMoveDoc(doc) },
      { divider: true },
      { label: '刪除文件', danger: true, onClick: () => promptDeleteDoc(doc) },
    ]);
  }

  function toggleFocusMode(forceState) {
    const wantActive =
      typeof forceState === 'boolean'
        ? forceState
        : !document.body.classList.contains('focus-mode');
    const active = isMobileViewport() ? false : wantActive;
    document.body.classList.toggle('focus-mode', active);
    if (els.btnFocusMode) {
      els.btnFocusMode.classList.toggle('is-active', active);
      els.btnFocusMode.textContent = active ? '退出專注模式' : '專注模式';
      els.btnFocusMode.title = active ? '退出專注模式' : '開啟專注模式';
    }
  }

  let isComposing = false;

  function renderInlineMarkdown(escapedText) {
    // 單次掃描，避免後續正則誤匹配已產生的 HTML 標籤內之星號
    return escapedText.replace(
      /\*\*\*([^\n*]+?)\*\*\*|\*\*([^\n*]+?)\*\*|\*([^\n*]+?)\*/g,
      (match, boldItalic, bold, italic) => {
        if (boldItalic !== undefined) {
          return `<span class="md-bold-italic"><span class="md-syntax">***</span>${boldItalic}<span class="md-syntax">***</span></span>`;
        }
        if (bold !== undefined) {
          return `<span class="md-bold"><span class="md-syntax">**</span>${bold}<span class="md-syntax">**</span></span>`;
        }
        return `<span class="md-italic"><span class="md-syntax">*</span>${italic}<span class="md-syntax">*</span></span>`;
      }
    );
  }

  function renderMarkdownHighlightHtml(text) {
    const lines = String(text || '').split('\n');
    return lines
      .map((rawLine) => {
        const safe = PCW.escapeHtml(rawLine);
        let match;
        if ((match = safe.match(/^(#{1}\s+)(.*)$/))) {
          return `<span class="md-line md-line-h1"><span class="md-syntax">${match[1]}</span>${renderInlineMarkdown(match[2])}</span>`;
        }
        if ((match = safe.match(/^(#{2,6}\s+)(.*)$/))) {
          return `<span class="md-line md-line-h2"><span class="md-syntax">${match[1]}</span>${renderInlineMarkdown(match[2])}</span>`;
        }
        if ((match = safe.match(/^(&gt;\s?)(.*)$/))) {
          return `<span class="md-line md-line-quote"><span class="md-syntax">${match[1]}</span>${renderInlineMarkdown(match[2])}</span>`;
        }
        if ((match = safe.match(/^([-*]\s+)(.*)$/))) {
          return `<span class="md-line"><span class="md-list-marker">${match[1]}</span>${renderInlineMarkdown(match[2])}</span>`;
        }
        return renderInlineMarkdown(safe);
      })
      .join('\n') + (String(text || '').endsWith('\n') ? '\n' : '');
  }

  function syncMarkdownOverlay() {
    if (!els.mdBackdrop || !els.docContent) return;
    els.mdBackdrop.innerHTML = renderMarkdownHighlightHtml(els.docContent.value);
  }

  function replaceRangePreservingUndo(textarea, start, end, text) {
    textarea.focus();
    textarea.setRangeText(text, start, end, 'select');
  }

  // 集中辨識與切換行內格式：plain / bold / italic / boldItalic
  function getInlineWrapInfo(val, start, end) {
    const selected = val.slice(start, end);
    const innerMatch = selected.match(/^(\*{1,3})([\s\S]*?)(\*{1,3})$/);
    if (innerMatch && innerMatch[1].length === innerMatch[3].length) {
      const len = innerMatch[1].length;
      return {
        mode: 'inner',
        stars: Math.min(3, len),
        rangeStart: start,
        rangeEnd: end,
        core: innerMatch[2],
      };
    }

    let leftStars = 0;
    while (start - leftStars - 1 >= 0 && val[start - leftStars - 1] === '*') {
      leftStars += 1;
    }
    let rightStars = 0;
    while (end + rightStars < val.length && val[end + rightStars] === '*') {
      rightStars += 1;
    }
    const outerStars = Math.min(3, Math.min(leftStars, rightStars));
    if (outerStars > 0) {
      return {
        mode: 'outer',
        stars: outerStars,
        rangeStart: start - outerStars,
        rangeEnd: end + outerStars,
        core: selected,
      };
    }

    return {
      mode: 'none',
      stars: 0,
      rangeStart: start,
      rangeEnd: end,
      core: selected,
    };
  }

  function toggleInlineFormat(textarea, target) {
    let start = textarea.selectionStart;
    let end = textarea.selectionEnd;
    const val = textarea.value;

    // 辨識標題行首的 # / ##，避免選取整行時將標題符號包進 ** 或 *
    const lineStart = val.lastIndexOf('\n', start - 1) + 1;
    const lineEndIdx = val.indexOf('\n', lineStart);
    const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
    const headingMatch = val.slice(lineStart, lineEnd).match(/^(#{1,2}\s+)/);
    if (headingMatch) {
      const contentStart = lineStart + headingMatch[1].length;
      if (start < contentStart && end >= contentStart) {
        start = contentStart;
      } else if (start === lineStart && end <= contentStart && end > start) {
        start = contentStart;
        end = contentStart;
      }
    }

    const info = getInlineWrapInfo(val, start, end);

    const hasBold = info.stars === 2 || info.stars === 3;
    const hasItalic = info.stars === 1 || info.stars === 3;
    const nextBold = target === 'bold' ? !hasBold : hasBold;
    const nextItalic = target === 'italic' ? !hasItalic : hasItalic;
    const nextStars = (nextBold ? 2 : 0) + (nextItalic ? 1 : 0);

    const core = info.core || (target === 'bold' ? '粗體文字' : '斜體文字');
    const marker = '*'.repeat(nextStars);
    const replacement = `${marker}${core}${marker}`;

    replaceRangePreservingUndo(textarea, info.rangeStart, info.rangeEnd, replacement);
    textarea.setSelectionRange(
      info.rangeStart + marker.length,
      info.rangeStart + marker.length + core.length
    );
  }

  function setParagraphBlock(textarea) {
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const val = textarea.value;
    const lineStart = val.lastIndexOf('\n', start - 1) + 1;
    const nextNewline = val.indexOf('\n', end);
    const lineEnd = nextNewline === -1 ? val.length : nextNewline;
    const updated = val
      .slice(lineStart, lineEnd)
      .split('\n')
      .map((line) => line.replace(/^(#{1,6}\s+|>\s+|-\s+|\*\s+)/, ''))
      .join('\n');
    replaceRangePreservingUndo(textarea, lineStart, lineEnd, updated);
    textarea.setSelectionRange(lineStart, lineStart + updated.length);
  }

  function toggleLinePrefix(textarea, prefix) {
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const val = textarea.value;
    const lineStart = val.lastIndexOf('\n', start - 1) + 1;
    const nextNewline = val.indexOf('\n', end);
    const lineEnd = nextNewline === -1 ? val.length : nextNewline;
    const lines = val.slice(lineStart, lineEnd).split('\n');
    const allHave = lines.every((line) => line.startsWith(prefix));
    const updated = lines
      .map((line) => {
        if (allHave) return line.slice(prefix.length);
        const stripped = line.replace(/^(#{1,6}\s+|>\s+|-\s+)/, '');
        return `${prefix}${stripped}`;
      })
      .join('\n');
    replaceRangePreservingUndo(textarea, lineStart, lineEnd, updated);
    textarea.setSelectionRange(lineStart, lineStart + updated.length);
  }

  function clearMarkdownFormatting(textarea) {
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const val = textarea.value;
    const lineStart = val.lastIndexOf('\n', start - 1) + 1;
    const nextNewline = val.indexOf('\n', end);
    const lineEnd = nextNewline === -1 ? val.length : nextNewline;
    const cleaned = val
      .slice(lineStart, lineEnd)
      .split('\n')
      .map((line) =>
        line
          .replace(/^(#{1,6}\s+|>\s+|-\s+|\*\s+)/, '')
          .replace(/\*\*\*([^\n*]+?)\*\*\*/g, '$1')
          .replace(/\*\*([^\n*]+?)\*\*/g, '$1')
          .replace(/\*([^\n*]+?)\*/g, '$1')
          .replace(/__(.+?)__/g, '$1')
          .replace(/_(.+?)_/g, '$1')
          .replace(/`(.+?)`/g, '$1')
      )
      .join('\n');
    replaceRangePreservingUndo(textarea, lineStart, lineEnd, cleaned);
    textarea.setSelectionRange(lineStart, lineStart + cleaned.length);
  }

  function applyEditorCommand(btn) {
    if (btn === els.btnUndo) {
      performUndo();
      return;
    }
    if (btn === els.btnRedo) {
      performRedo();
      return;
    }

    const doc = getActiveDoc();
    if (!doc || isComposing) return;
    els.docContent.focus();
    syncCurrentCursorSelection();

    const cmd = btn.dataset.cmd;
    const block = btn.dataset.block;
    if (!cmd && !block) return;

    if (cmd === 'bold') {
      toggleInlineFormat(els.docContent, 'bold');
    } else if (cmd === 'italic') {
      toggleInlineFormat(els.docContent, 'italic');
    } else if (cmd === 'insertUnorderedList') {
      toggleLinePrefix(els.docContent, '- ');
    } else if (cmd === 'removeFormat') {
      clearMarkdownFormatting(els.docContent);
    } else if (block === 'h1') {
      toggleLinePrefix(els.docContent, '# ');
    } else if (block === 'h2') {
      toggleLinePrefix(els.docContent, '## ');
    } else if (block === 'blockquote') {
      toggleLinePrefix(els.docContent, '> ');
    } else if (block === 'p') {
      // 「內文」只清除行首區塊符號，保留所有行內 Markdown 格式
      setParagraphBlock(els.docContent);
    }

    recordDocEdit(doc, 'command');
    doc.contentMarkdown = els.docContent.value;
    doc.updatedAt = PCW.nextTimestamp(doc.updatedAt);
    syncMarkdownOverlay();
    updateWordCountAndTime(doc);
    PCW.scheduleSave(250);
  }

  function applyExternalContentWithUndo(docId, newMarkdown) {
    const doc = PCW.state.documents.find((d) => d.id === docId);
    if (!doc) return;
    if (PCW.state.ui.activeDocId === doc.id && els.docContent) {
      syncCurrentCursorSelection();
      els.docContent.value = newMarkdown || '';
      els.docContent.setSelectionRange(0, 0);
      recordDocEdit(doc, 'revision');
      syncMarkdownOverlay();
    }
    doc.contentMarkdown = newMarkdown || '';
    doc.updatedAt = PCW.nextTimestamp(doc.updatedAt);
    updateWordCountAndTime(doc);
    PCW.saveStateNow({ immediate: true, reason: 'revisionRestore' });
  }

  function bindEvents() {
    els.btnAddFolder.addEventListener('click', () => promptCreateFolder(null));
    els.btnAddDoc.addEventListener('click', () => createDocument(null));
    els.btnEmptyAddDoc.addEventListener('click', () => createDocument(null));

    els.docSearch.addEventListener('input', renderTree);
    els.folderTree.addEventListener('scroll', cancelFolderLongPress, { passive: true });
    els.btnClearSearch.addEventListener('click', () => {
      els.docSearch.value = '';
      renderTree();
      els.docSearch.focus();
    });

    els.docTitle.addEventListener('input', () => {
      const doc = getActiveDoc();
      if (!doc) return;
      doc.title = els.docTitle.value;
      doc.updatedAt = PCW.nextTimestamp(doc.updatedAt);
      updateWordCountAndTime(doc);

      const rowLabel = els.folderTree.querySelector(`.tree-row[data-doc-id="${doc.id}"] .tree-label span:last-child`);
      if (rowLabel && !els.docSearch.value.trim()) {
        rowLabel.textContent = doc.title || '未命名文件';
      } else {
        renderTree();
      }
      PCW.scheduleSave(250);
    });

    let pendingInputKind = 'input';

    els.docContent.addEventListener('beforeinput', (e) => {
      if (isComposing) return;
      syncCurrentCursorSelection();
      if (e.inputType === 'insertFromPaste' || e.inputType === 'insertFromDrop') {
        pendingInputKind = 'paste';
      } else if (e.inputType === 'deleteByCut') {
        pendingInputKind = 'cut';
      } else {
        pendingInputKind = 'input';
      }
    });

    els.docContent.addEventListener('keydown', (e) => {
      if (e.isComposing || isComposing || e.keyCode === 229) return;
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;

      const key = (e.key || '').toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        performUndo();
        return;
      }
      if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault();
        performRedo();
        return;
      }
      if (key === 'b' && !e.shiftKey) {
        e.preventDefault();
        const boldBtn = els.editorToolbar.querySelector('[data-cmd="bold"]');
        if (boldBtn) applyEditorCommand(boldBtn);
        return;
      }
      if (key === 'i' && !e.shiftKey) {
        e.preventDefault();
        const italicBtn = els.editorToolbar.querySelector('[data-cmd="italic"]');
        if (italicBtn) applyEditorCommand(italicBtn);
      }
    });

    els.docContent.addEventListener('keyup', syncCurrentCursorSelection);
    els.docContent.addEventListener('mouseup', syncCurrentCursorSelection);
    els.docContent.addEventListener('touchend', syncCurrentCursorSelection, { passive: true });
    els.docContent.addEventListener('select', syncCurrentCursorSelection);

    els.docContent.addEventListener('compositionstart', () => {
      syncCurrentCursorSelection();
      isComposing = true;
    });

    els.docContent.addEventListener('compositionend', () => {
      isComposing = false;
      syncMarkdownOverlay();
      const doc = getActiveDoc();
      if (!doc) return;
      recordDocEdit(doc, 'ime');
      doc.contentMarkdown = els.docContent.value;
      doc.updatedAt = PCW.nextTimestamp(doc.updatedAt);
      updateWordCountAndTime(doc);
      PCW.scheduleSave(300);
    });

    els.docContent.addEventListener('input', () => {
      syncMarkdownOverlay();
      if (isComposing) return;
      const doc = getActiveDoc();
      if (!doc) return;
      recordDocEdit(doc, pendingInputKind);
      pendingInputKind = 'input';
      doc.contentMarkdown = els.docContent.value;
      doc.updatedAt = PCW.nextTimestamp(doc.updatedAt);
      updateWordCountAndTime(doc);
      PCW.scheduleSave(300);
    });

    els.editorScroll.addEventListener('click', (e) => {
      if (e.target === els.editorScroll || e.target.classList.contains('md-editor-stack')) {
        els.docContent.focus();
      }
    });

    els.editorToolbar.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) {
        e.preventDefault();
      }
    });

    els.editorToolbar.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (btn) applyEditorCommand(btn);
    });

    document.addEventListener('selectionchange', () => {
      if (PCW.state.ui.activeView === 'write') {
        updateToolbarStates();
      }
    });

    els.btnFocusMode.addEventListener('click', () => toggleFocusMode());
    if (els.btnDocRevisions) {
      els.btnDocRevisions.addEventListener('click', () => {
        const doc = getActiveDoc();
        if (doc && PCW.sync && PCW.sync.openDocumentRevisionsDialog) {
          PCW.sync.openDocumentRevisionsDialog(doc, (restoredContent) => {
            applyExternalContentWithUndo(doc.id, restoredContent);
          });
        }
      });
    }
    els.btnMoveDoc.addEventListener('click', () => {
      const doc = getActiveDoc();
      if (doc) promptMoveDoc(doc);
    });
    els.btnDeleteDoc.addEventListener('click', () => {
      const doc = getActiveDoc();
      if (doc) promptDeleteDoc(doc);
    });

    if (els.btnApplyRemoteDoc) {
      els.btnApplyRemoteDoc.addEventListener('click', () => {
        if (!pendingRemoteDocUpdate) return;
        const target = PCW.state.documents.find((d) => d.id === pendingRemoteDocUpdate.id);
        if (target) {
          target.title = pendingRemoteDocUpdate.title;
          target.folderId = pendingRemoteDocUpdate.folderId;
          applyExternalContentWithUndo(target.id, pendingRemoteDocUpdate.contentMarkdown);
          target.updatedAt = PCW.nextTimestamp(
            Math.max(target.updatedAt || 0, pendingRemoteDocUpdate.updatedAt || 0)
          );
          PCW.saveStateNow();
        }
        hideRemoteDocBanner();
        renderTree();
        renderEditor();
      });
    }

    if (els.btnDismissRemoteDoc) {
      els.btnDismissRemoteDoc.addEventListener('click', () => {
        hideRemoteDocBanner();
      });
    }
  }

  function resetTransientState() {
    hideRemoteDocBanner();
    if (els.docSearch) els.docSearch.value = '';
    if (els.btnClearSearch) els.btnClearSearch.hidden = true;
    if (els.docTitle) els.docTitle.value = '';
    if (els.docContent) els.docContent.value = '';
    if (els.mdBackdrop) els.mdBackdrop.innerHTML = '';
    if (els.wordCount) els.wordCount.textContent = '0 字';
    if (els.docModified) els.docModified.textContent = '';
    if (document.body.classList.contains('focus-mode')) {
      toggleFocusMode(false);
    }
  }

  function init() {
    cacheElements();
    loadUndoTempSession();
    bindEvents();
    renderTree();
    renderEditor();
  }

  PCW.writing = {
    init,
    refresh(options) {
      renderTree();
      renderEditor(options);
      updateToolbarStates();
    },
    openDocument(docId) {
      selectDocument(docId);
    },
    isEditingDocument(docId) {
      const active = getActiveDoc();
      return Boolean(active && active.id === docId && isEditorFocused());
    },
    notifyRemoteDocConflict(remoteDoc) {
      showRemoteDocBanner(remoteDoc);
    },
    onSaveSucceeded: cleanupUnneededUndoRecords,
    updateRevisionsButtonState,
    resetTransientState,
    toggleFocusMode,
  };
})(window);
