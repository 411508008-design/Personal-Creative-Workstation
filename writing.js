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
    const raw = (el.value != null ? el.value : el.textContent || '').replace(/\u00a0/g, ' ');
    return raw.replace(/\s+/g, '').length;
  }

  function updateToolbarStates() {
    // 純文字 Markdown 編輯器不需切換 execCommand 樣式高亮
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
    if (els.docContent.value !== (doc.contentMarkdown || '')) {
      els.docContent.value = doc.contentMarkdown || '';
    }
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
    textarea.setSelectionRange(start, end);
    let ok = false;
    try {
      ok = document.execCommand('insertText', false, text);
    } catch (_) {
      ok = false;
    }
    if (!ok) {
      textarea.setRangeText(text, start, end, 'select');
    }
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
    const doc = getActiveDoc();
    if (!doc || isComposing) return;
    els.docContent.focus();

    const cmd = btn.dataset.cmd;
    const block = btn.dataset.block;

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

    doc.contentMarkdown = els.docContent.value;
    doc.updatedAt = Date.now();
    syncMarkdownOverlay();
    updateWordCountAndTime(doc);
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

    els.docContent.addEventListener('compositionstart', () => {
      isComposing = true;
    });

    els.docContent.addEventListener('compositionend', () => {
      isComposing = false;
      syncMarkdownOverlay();
      const doc = getActiveDoc();
      if (!doc) return;
      doc.contentMarkdown = els.docContent.value;
      doc.updatedAt = Date.now();
      updateWordCountAndTime(doc);
      PCW.scheduleSave(300);
    });

    els.docContent.addEventListener('input', () => {
      syncMarkdownOverlay();
      if (isComposing) return;
      const doc = getActiveDoc();
      if (!doc) return;
      doc.contentMarkdown = els.docContent.value;
      doc.updatedAt = Date.now();
      updateWordCountAndTime(doc);
      PCW.scheduleSave(300);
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
          target.contentMarkdown = pendingRemoteDocUpdate.contentMarkdown;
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
