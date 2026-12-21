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
    els.editorScroll = document.getElementById('editorScroll');
    els.editorToolbar = document.getElementById('editorToolbar');
    els.wordCount = document.getElementById('wordCount');
    els.docModified = document.getElementById('docModified');
    els.btnAddFolder = document.getElementById('btnAddFolder');
    els.btnAddDoc = document.getElementById('btnAddDoc');
    els.btnEmptyAddDoc = document.getElementById('btnEmptyAddDoc');
    els.btnFocusMode = document.getElementById('btnFocusMode');
    els.btnMoveDoc = document.getElementById('btnMoveDoc');
    els.btnDeleteDoc = document.getElementById('btnDeleteDoc');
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
    const raw = (el.innerText || el.textContent || '').replace(/\u00a0/g, ' ');
    return raw.replace(/\s+/g, '').length;
  }

  function normalizeEmptyEditorContent() {
    const text = (els.docContent.textContent || '').replace(/\u200b/g, '').trim();
    const hasListOrHeading = els.docContent.querySelector('h1, h2, blockquote, ul, ol, li');
    if (!text && !hasListOrHeading) {
      if (els.docContent.innerHTML !== '') {
        els.docContent.innerHTML = '';
      }
      return '';
    }
    return els.docContent.innerHTML;
  }

  function sanitizePastedHtml(html) {
    const parser = new DOMParser();
    const parsed = parser.parseFromString(html, 'text/html');
    const allowedTags = new Set([
      'P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'H1', 'H2', 'H3', 'BLOCKQUOTE', 'UL', 'OL', 'LI', 'DIV',
    ]);

    function cleanNode(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        return document.createTextNode(node.nodeValue);
      }
      if (node.nodeType !== Node.ELEMENT_NODE) {
        return document.createDocumentFragment();
      }
      const tag = node.tagName.toUpperCase();
      if (tag === 'SCRIPT' || tag === 'STYLE') {
        return document.createDocumentFragment();
      }
      if (!allowedTags.has(tag)) {
        const frag = document.createDocumentFragment();
        Array.from(node.childNodes).forEach((child) => frag.appendChild(cleanNode(child)));
        return frag;
      }
      const targetTag = tag === 'DIV' ? 'p' : tag === 'H3' ? 'h2' : tag.toLowerCase();
      const out = document.createElement(targetTag);
      Array.from(node.childNodes).forEach((child) => out.appendChild(cleanNode(child)));
      return out;
    }

    const container = document.createElement('div');
    Array.from(parsed.body.childNodes).forEach((child) => container.appendChild(cleanNode(child)));
    return container.innerHTML;
  }

  function updateToolbarStates() {
    if (!els.editorToolbar || els.editorBox.hidden) return;
    const selection = global.getSelection();
    const insideEditor =
      selection &&
      selection.rangeCount > 0 &&
      els.docContent.contains(selection.anchorNode);

    let activeBlock = '';
    if (insideEditor) {
      let node = selection.anchorNode;
      if (node && node.nodeType === Node.TEXT_NODE) node = node.parentElement;
      while (node && node !== els.docContent) {
        const tag = node.tagName ? node.tagName.toLowerCase() : '';
        if (tag === 'h1' || tag === 'h2' || tag === 'blockquote' || tag === 'p') {
          activeBlock = tag;
          break;
        }
        node = node.parentElement;
      }
    }

    els.editorToolbar.querySelectorAll('button').forEach((btn) => {
      const cmd = btn.dataset.cmd;
      const block = btn.dataset.block;
      let isActive = false;
      if (insideEditor) {
        if (cmd === 'bold' || cmd === 'italic' || cmd === 'insertUnorderedList') {
          try {
            isActive = document.queryCommandState(cmd);
          } catch (_) {
            isActive = false;
          }
        } else if (block) {
          isActive = activeBlock === block || (block === 'p' && activeBlock === '');
        }
      }
      btn.classList.toggle('is-active', isActive);
    });
  }

  function renderTree() {
    const query = (els.docSearch.value || '').trim().toLowerCase();
    els.btnClearSearch.hidden = !query;

    const activeDocId = PCW.state.ui.activeDocId;
    els.folderTree.innerHTML = '';

    if (query) {
      const matches = PCW.state.documents.filter((doc) => {
        const titleMatch = (doc.title || '').toLowerCase().includes(query);
        const bodyMatch = PCW.stripHtml(doc.contentHtml).toLowerCase().includes(query);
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
        addChildDocBtn.textContent = '+頁';
        addChildDocBtn.title = '在此新增文件';
        addChildDocBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          createDocument(folder.id);
        });

        const addSubFolderBtn = document.createElement('button');
        addSubFolderBtn.type = 'button';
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
        row.addEventListener('contextmenu', (e) => {
          e.preventDefault();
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
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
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
      return;
    }

    if (preserve && isEditorFocused()) {
      return;
    }

    hideRemoteDocBanner();
    if (els.docTitle.value !== doc.title) {
      els.docTitle.value = doc.title || '';
    }
    if (els.docContent.innerHTML !== (doc.contentHtml || '')) {
      els.docContent.innerHTML = doc.contentHtml || '';
    }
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
  }

  function createDocument(folderId) {
    const targetFolderId = folderId || null;
    if (targetFolderId) setFolderCollapsed(targetFolderId, false);

    const doc = {
      id: PCW.uid('doc'),
      title: '未命名文件',
      folderId: targetFolderId,
      contentHtml: '',
      updatedAt: Date.now(),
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
        doc.updatedAt = Date.now();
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
    const active =
      typeof forceState === 'boolean'
        ? forceState
        : !document.body.classList.contains('focus-mode');
    document.body.classList.toggle('focus-mode', active);
    els.btnFocusMode.classList.toggle('is-active', active);
    els.btnFocusMode.textContent = active ? '退出專注' : '專注模式';
  }

  function applyEditorCommand(btn) {
    const doc = getActiveDoc();
    if (!doc) return;
    els.docContent.focus();

    const cmd = btn.dataset.cmd;
    const block = btn.dataset.block;

    if (cmd) {
      document.execCommand(cmd, false, null);
    } else if (block) {
      let currentBlock = '';
      try {
        currentBlock = (document.queryCommandValue('formatBlock') || '').replace(/[<>]/g, '').toLowerCase();
      } catch (_) {
        currentBlock = '';
      }
      const target = block !== 'p' && currentBlock === block ? 'p' : block;
      document.execCommand('formatBlock', false, `<${target}>`);
    }

    doc.contentHtml = normalizeEmptyEditorContent();
    doc.updatedAt = Date.now();
    updateWordCountAndTime(doc);
    updateToolbarStates();
    PCW.scheduleSave(250);
  }

  function bindEvents() {
    els.btnAddFolder.addEventListener('click', () => promptCreateFolder(null));
    els.btnAddDoc.addEventListener('click', () => createDocument(null));
    els.btnEmptyAddDoc.addEventListener('click', () => createDocument(null));

    els.docSearch.addEventListener('input', renderTree);
    els.btnClearSearch.addEventListener('click', () => {
      els.docSearch.value = '';
      renderTree();
      els.docSearch.focus();
    });

    els.docTitle.addEventListener('input', () => {
      const doc = getActiveDoc();
      if (!doc) return;
      doc.title = els.docTitle.value;
      doc.updatedAt = Date.now();
      updateWordCountAndTime(doc);

      const rowLabel = els.folderTree.querySelector(`.tree-row[data-doc-id="${doc.id}"] .tree-label span:last-child`);
      if (rowLabel && !els.docSearch.value.trim()) {
        rowLabel.textContent = doc.title || '未命名文件';
      } else {
        renderTree();
      }
      PCW.scheduleSave(250);
    });

    els.docContent.addEventListener('input', () => {
      const doc = getActiveDoc();
      if (!doc) return;
      doc.contentHtml = normalizeEmptyEditorContent();
      doc.updatedAt = Date.now();
      updateWordCountAndTime(doc);
      updateToolbarStates();
      PCW.scheduleSave(300);
    });

    els.docContent.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.shiftKey) return;
      const sel = global.getSelection();
      if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
      let node = sel.anchorNode;
      if (node && node.nodeType === Node.TEXT_NODE) node = node.parentElement;
      const bq = node ? node.closest('blockquote') : null;
      if (!bq || !els.docContent.contains(bq)) return;

      const currentLine = node === bq ? bq : node.closest('div, p') || node;
      const isEmptyLine = (currentLine.textContent || '').replace(/\u200b/g, '').trim() === '';
      if (!isEmptyLine) return;

      e.preventDefault();
      const p = document.createElement('p');
      p.appendChild(document.createElement('br'));
      const bqEmpty = (bq.textContent || '').replace(/\u200b/g, '').trim() === '';
      if (bqEmpty) {
        bq.replaceWith(p);
      } else {
        if (currentLine !== bq) currentLine.remove();
        bq.insertAdjacentElement('afterend', p);
      }
      const range = document.createRange();
      range.setStart(p, 0);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);

      const doc = getActiveDoc();
      if (doc) {
        doc.contentHtml = normalizeEmptyEditorContent();
        doc.updatedAt = Date.now();
        updateWordCountAndTime(doc);
        updateToolbarStates();
        PCW.scheduleSave(250);
      }
    });

    els.docContent.addEventListener('paste', (e) => {
      const clipboard = e.clipboardData;
      if (!clipboard) return;
      const html = clipboard.getData('text/html');
      if (html) {
        e.preventDefault();
        const cleaned = sanitizePastedHtml(html);
        document.execCommand('insertHTML', false, cleaned);
      }
    });

    els.editorScroll.addEventListener('click', (e) => {
      if (e.target === els.editorScroll) {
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
          target.contentHtml = pendingRemoteDocUpdate.contentHtml;
          target.folderId = pendingRemoteDocUpdate.folderId;
          target.updatedAt = pendingRemoteDocUpdate.updatedAt;
          PCW.writeCurrentToLocalStorage();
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
    if (els.docContent) els.docContent.innerHTML = '';
    if (els.wordCount) els.wordCount.textContent = '0 字';
    if (els.docModified) els.docModified.textContent = '';
    if (document.body.classList.contains('focus-mode')) {
      toggleFocusMode(false);
    }
  }

  function init() {
    cacheElements();
    bindEvents();
    renderTree();
    renderEditor();
  }

  PCW.writing = {
    init,
    refresh(options) {
      renderTree();
      renderEditor(options);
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
    resetTransientState,
    toggleFocusMode,
  };
})(window);
