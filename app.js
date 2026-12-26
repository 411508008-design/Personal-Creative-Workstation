(function (global) {
  'use strict';

  const PCW = (global.PCW = global.PCW || {});

  const els = {};
  let activeDialogConfirm = null;
  let activeDialogCancel = null;
  let activeDialogExtra = null;
  let activeDialogFields = [];
  let contextMenuOpenedAt = 0;
  let contextMenuPointerArmed = false;

  function cacheElements() {
    els.writeView = document.getElementById('writeView');
    els.graphView = document.getElementById('graphView');
    els.tabs = Array.from(document.querySelectorAll('.tab'));
    els.btnToggleDrawer = document.getElementById('btnToggleDrawer');
    els.drawerBackdrop = document.getElementById('drawerBackdrop');
    els.btnThemeToggle = document.getElementById('btnThemeToggle');
    els.btnBackupMenu = document.getElementById('btnBackupMenu');
    els.backupFileInput = document.getElementById('backupFileInput');

    els.upgradeNoticeBanner = document.getElementById('upgradeNoticeBanner');
    els.btnUpgradeExport = document.getElementById('btnUpgradeExport');
    els.btnUpgradeMigrate = document.getElementById('btnUpgradeMigrate');
    els.btnUpgradeDismiss = document.getElementById('btnUpgradeDismiss');

    els.contextMenu = document.getElementById('contextMenu');

    els.appDialog = document.getElementById('appDialog');
    els.dialogForm = document.getElementById('dialogForm');
    els.dialogTitle = document.getElementById('dialogTitle');
    els.dialogFields = document.getElementById('dialogFields');
    els.dialogError = document.getElementById('dialogError');
    els.dialogActions = els.dialogForm.querySelector('.dialog-actions');
    els.dialogClose = document.getElementById('dialogClose');
    els.dialogCancel = document.getElementById('dialogCancel');
    els.dialogConfirm = document.getElementById('dialogConfirm');
  }

  function switchView(viewName) {
    const target = viewName === 'graph' ? 'graph' : 'write';
    PCW.state.ui.activeView = target;
    PCW.state.ui.updatedAt = Date.now();

    els.writeView.hidden = target !== 'write';
    els.graphView.hidden = target !== 'graph';

    els.tabs.forEach((tab) => {
      tab.classList.toggle('is-active', tab.dataset.view === target);
    });

    if (target === 'graph') {
      if (PCW.writing && PCW.writing.toggleFocusMode) {
        PCW.writing.toggleFocusMode(false);
      }
      if (PCW.graph && PCW.graph.refresh) {
        PCW.graph.refresh();
      }
    } else if (PCW.writing && PCW.writing.refresh) {
      PCW.writing.refresh();
    }

    PCW.saveStateSilent();
  }

  function closeContextMenu() {
    if (!els.contextMenu) return;
    els.contextMenu.hidden = true;
    els.contextMenu.innerHTML = '';
    contextMenuPointerArmed = false;
  }

  function openContextMenu(clientX, clientY, items) {
    closeContextMenu();
    if (!items || items.length === 0) return;

    contextMenuOpenedAt = Date.now();
    contextMenuPointerArmed = false;

    items.forEach((item) => {
      if (item.divider) {
        els.contextMenu.appendChild(document.createElement('hr'));
        return;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      if (item.danger) btn.className = 'danger';
      btn.textContent = item.label;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        // 避免手機長按放開手指時產生的合成 click 誤觸剛彈出的選單按鈕
        if (e.detail !== 0 && !contextMenuPointerArmed && Date.now() - contextMenuOpenedAt < 900) {
          e.preventDefault();
          return;
        }
        closeContextMenu();
        if (item.onClick) item.onClick();
      });
      els.contextMenu.appendChild(btn);
    });

    els.contextMenu.hidden = false;
    const rect = els.contextMenu.getBoundingClientRect();
    const maxX = Math.max(8, global.innerWidth - rect.width - 8);
    const maxY = Math.max(8, global.innerHeight - rect.height - 8);
    els.contextMenu.style.left = `${Math.min(Math.max(8, clientX), maxX)}px`;
    els.contextMenu.style.top = `${Math.min(Math.max(8, clientY), maxY)}px`;
  }

  function removeExtraDialogBtn() {
    const existing = els.dialogActions && els.dialogActions.querySelector('.dialog-extra-btn');
    if (existing) existing.remove();
  }

  function closeDialog(triggerCancel) {
    const cancelCb = triggerCancel ? activeDialogCancel : null;
    activeDialogConfirm = null;
    activeDialogCancel = null;
    activeDialogExtra = null;
    activeDialogFields = [];
    removeExtraDialogBtn();
    els.dialogError.hidden = true;
    els.dialogError.textContent = '';
    if (els.appDialog.open) {
      els.appDialog.close();
    }
    if (cancelCb) cancelCb();
  }

  function openDialog(options) {
    closeContextMenu();
    removeExtraDialogBtn();
    els.dialogTitle.textContent = options.title || '';
    els.dialogFields.innerHTML = '';
    els.dialogError.hidden = true;
    els.dialogError.textContent = '';

    activeDialogFields = Array.isArray(options.fields) ? options.fields : [];
    activeDialogConfirm = typeof options.onConfirm === 'function' ? options.onConfirm : null;
    activeDialogCancel = typeof options.onCancel === 'function' ? options.onCancel : null;
    activeDialogExtra = typeof options.onExtraAction === 'function' ? options.onExtraAction : null;

    if (options.message) {
      const p = document.createElement('p');
      p.className = 'dialog-msg';
      p.textContent = options.message;
      els.dialogFields.appendChild(p);
    }

    let firstInput = null;

    activeDialogFields.forEach((field) => {
      if (field.type === 'custom') {
        const wrap = document.createElement('div');
        wrap.className = 'field field-custom';
        if (field.label) {
          const titleEl = document.createElement('div');
          titleEl.className = 'field-custom-label';
          titleEl.textContent = field.label;
          wrap.appendChild(titleEl);
        }
        const hiddenInput = document.createElement('input');
        hiddenInput.type = 'hidden';
        hiddenInput.value = field.value != null ? String(field.value) : '';
        hiddenInput.dataset.fieldName = field.name;
        wrap.appendChild(hiddenInput);
        if (typeof field.render === 'function') {
          field.render(wrap, hiddenInput, {
            clearError() {
              els.dialogError.hidden = true;
              els.dialogError.textContent = '';
            },
          });
        }
        els.dialogFields.appendChild(wrap);
        return;
      }

      const label = document.createElement('label');
      label.className = 'field';
      label.textContent = field.label || '';

      let input;
      if (field.type === 'select') {
        input = document.createElement('select');
        (field.options || []).forEach((opt) => {
          const optionEl = document.createElement('option');
          optionEl.value = opt.value;
          optionEl.textContent = opt.label;
          input.appendChild(optionEl);
        });
        if (field.value != null) input.value = String(field.value);
      } else {
        input = document.createElement('input');
        input.type = field.type || 'text';
        input.value = field.value != null ? String(field.value) : '';
        if (field.placeholder) input.placeholder = field.placeholder;
      }

      input.dataset.fieldName = field.name;
      label.appendChild(input);
      els.dialogFields.appendChild(label);

      if (!firstInput && field.type !== 'color') {
        firstInput = input;
      }
    });

    els.dialogCancel.hidden = Boolean(options.hideCancel);
    els.dialogCancel.textContent = options.cancelText || '取消';
    els.dialogConfirm.textContent = options.confirmText || '確認';
    els.dialogConfirm.className = options.danger ? 'danger' : 'primary';

    if (options.extraActionText && els.dialogActions) {
      const extraBtn = document.createElement('button');
      extraBtn.type = 'button';
      extraBtn.className = `dialog-extra-btn ${options.extraActionDanger ? 'danger' : ''}`;
      extraBtn.textContent = options.extraActionText;
      extraBtn.addEventListener('click', () => {
        const cb = activeDialogExtra;
        closeDialog(false);
        if (cb) cb();
      });
      els.dialogActions.insertBefore(extraBtn, els.dialogCancel);
    }

    els.appDialog.showModal();
    if (firstInput) {
      firstInput.focus();
      if (typeof firstInput.select === 'function' && firstInput.tagName === 'INPUT') {
        firstInput.select();
      }
    }
  }

  function bindEvents() {
    if (els.btnToggleDrawer) {
      els.btnToggleDrawer.addEventListener('click', () => {
        const open = document.body.classList.toggle('drawer-open');
        if (els.drawerBackdrop) els.drawerBackdrop.hidden = !open;
      });
    }

    if (els.drawerBackdrop) {
      els.drawerBackdrop.addEventListener('click', () => {
        closeDrawer();
      });
    }

    if (els.btnThemeToggle) {
      els.btnThemeToggle.addEventListener('click', () => {
        const dark = !document.body.classList.contains('theme-dark');
        applyTheme(dark);
      });
    }

    if (els.btnBackupMenu) {
      els.btnBackupMenu.addEventListener('click', (e) => {
        e.stopPropagation();
        const rect = els.btnBackupMenu.getBoundingClientRect();
        openBackupContextMenu(rect.right, rect.bottom + 4);
      });
    }

    if (els.backupFileInput) {
      els.backupFileInput.addEventListener('change', handleBackupFileSelected);
    }

    if (els.btnUpgradeExport) {
      els.btnUpgradeExport.addEventListener('click', () => {
        PCW.storage.exportJsonBackup('pcw-backup');
      });
    }

    if (els.btnUpgradeMigrate) {
      els.btnUpgradeMigrate.addEventListener('click', () => {
        startLegacyFirebaseMigration();
      });
    }

    if (els.btnUpgradeDismiss) {
      els.btnUpgradeDismiss.addEventListener('click', () => {
        hideUpgradeBanner(true);
      });
    }

    els.tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        closeDrawer();
        switchView(tab.dataset.view);
      });
    });

    els.dialogClose.addEventListener('click', () => closeDialog(true));
    els.dialogCancel.addEventListener('click', () => closeDialog(true));
    els.appDialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      closeDialog(true);
    });

    els.dialogForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const values = {};
      for (const field of activeDialogFields) {
        const input = els.dialogFields.querySelector(`[data-field-name="${field.name}"]`);
        const val = input ? input.value : '';
        if (field.required && !val.trim()) {
          els.dialogError.textContent = field.requiredMessage || `請輸入${field.label || '內容'}`;
          els.dialogError.hidden = false;
          if (input && input.type !== 'hidden') input.focus();
          return;
        }
        values[field.name] = val;
      }

      const callback = activeDialogConfirm;
      closeDialog(false);
      if (callback) callback(values);
    });

    els.contextMenu.addEventListener('pointerdown', () => {
      contextMenuPointerArmed = true;
    });

    document.addEventListener('pointerdown', (e) => {
      if (!els.contextMenu.hidden && !els.contextMenu.contains(e.target)) {
        closeContextMenu();
      }
    });

    global.addEventListener('resize', () => {
      closeContextMenu();
      if (global.matchMedia && global.matchMedia('(max-width: 768px)').matches) {
        if (document.body.classList.contains('focus-mode') && PCW.writing && PCW.writing.toggleFocusMode) {
          PCW.writing.toggleFocusMode(false);
        }
        if (document.body.classList.contains('graph-focus-mode') && PCW.graph && PCW.graph.toggleFocusMode) {
          PCW.graph.toggleFocusMode(false);
        }
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!els.contextMenu.hidden) {
        closeContextMenu();
        return;
      }
      if (PCW.graph && PCW.graph.isLinking && PCW.graph.isLinking()) {
        PCW.graph.clearLinkMode();
        return;
      }
      if (document.body.classList.contains('focus-mode') && PCW.writing) {
        PCW.writing.toggleFocusMode(false);
        return;
      }
      if (document.body.classList.contains('graph-focus-mode') && PCW.graph && PCW.graph.toggleFocusMode) {
        PCW.graph.toggleFocusMode(false);
      }
    });

    global.addEventListener('beforeunload', () => {
      PCW.flushPendingLocalSave();
    });
  }

  const loadedScripts = new Map();

  function loadScriptOnce(src) {
    if (loadedScripts.has(src)) return loadedScripts.get(src);
    const p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        loadedScripts.delete(src);
        reject(new Error(`無法載入腳本：${src}`));
      };
      document.head.appendChild(s);
    });
    loadedScripts.set(src, p);
    return p;
  }

  async function startLegacyFirebaseMigration() {
    try {
      await loadScriptOnce('firebase-config.js').catch(() => {});
      await loadScriptOnce('legacy-firebase-migrate.js');
      if (typeof PCW.runOneTimeFirebaseMigration === 'function') {
        await PCW.runOneTimeFirebaseMigration();
      }
    } catch (_) {
      openDialog({
        title: '舊版 Firebase 遷移模組已移除',
        message: '目前專案已移除舊版 Firebase 遷移檔案。若您有先前匯出的 .json 備份檔，請使用「匯入 JSON 備份檔」還原資料。',
        confirmText: '知道了',
        hideCancel: true,
      });
    }
  }

  async function promptRestoreLocalSnapshot() {
    const list = await PCW.storage.listBackupSnapshots();
    if (!list || list.length === 0) {
      openDialog({
        title: '尚無本機自動快照',
        message: '系統會在跨裝置合併、匯入備份或歷史版本回檔前自動建立本機安全快照。目前尚無快照紀錄。',
        confirmText: '知道了',
        hideCancel: true,
      });
      return;
    }

    const options = list.map((snap) => ({
      value: snap.id,
      label: `${PCW.formatTime(snap.createdAt)} · ${snap.reason}（${snap.summary}）`,
    }));

    openDialog({
      title: '還原本機備份快照',
      message: '選擇要還原的本機快照（還原前會先將目前狀態另存為新快照，避免誤操作）：',
      fields: [{ name: 'backupId', label: '可用快照清單', type: 'select', value: options[0].value, options }],
      confirmText: '還原此快照',
      onConfirm: async (values) => {
        if (!values.backupId) return;
        const ok = await PCW.storage.restoreBackupSnapshot(values.backupId);
        if (ok) {
          PCW.writing.refresh();
          PCW.graph.refresh();
          PCW.setStatus('已還原本機快照', false);
        }
      },
    });
  }

  function handleBackupFileSelected(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        const candidate = parsed && parsed.data ? parsed.data : parsed;
        if (!candidate || typeof candidate !== 'object') {
          throw new Error('INVALID_FORMAT');
        }
        const normalized = PCW.normalizeState(candidate);
        openDialog({
          title: '匯入 JSON 備份檔',
          message:
            `備份檔「${file.name}」包含 ${normalized.documents.length} 篇文件、${normalized.folders.length} 個資料夾與 ${normalized.graphs.length} 張關聯圖。\n請選擇匯入方式（匯入前會自動建立目前狀態的本機快照）：`,
          confirmText: '合併至目前資料',
          extraActionText: '完全取代目前資料',
          extraActionDanger: true,
          onConfirm: async () => {
            await PCW.storage.createBackupSnapshot('匯入 JSON 備份合併前快照');
            await PCW.storage.replaceOrMergeWorkspace(normalized, 'merge');
            PCW.writing.refresh();
            PCW.graph.refresh();
            PCW.setStatus('已匯入並合併備份', false);
          },
          onExtraAction: async () => {
            await PCW.storage.createBackupSnapshot('匯入 JSON 備份取代前快照');
            await PCW.storage.replaceOrMergeWorkspace(normalized, 'replace');
            PCW.writing.refresh();
            PCW.graph.refresh();
            PCW.setStatus('已載入備份資料', false);
          },
        });
      } catch (err) {
        console.error('解析備份檔失敗：', err);
        openDialog({
          title: '備份檔格式錯誤',
          message: '無法讀取此 JSON 檔案，請確認選擇的是由 PCW 匯出的備份檔。',
          confirmText: '知道了',
          hideCancel: true,
        });
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  function promptReloadWelcomeSample() {
    openDialog({
      title: '重新載入教學範例',
      message:
        '將在目前工作區中新增一份全新的「歡迎使用 PCW」教學資料夾與「範例關聯圖」。\n此操作不會覆蓋、修改或刪除您現有的任何文件與關聯圖（若目前已有內容，執行前也會自動建立本機快照）。',
      confirmText: '載入教學範例',
      onConfirm: async () => {
        if (!PCW.storage || typeof PCW.storage.appendWelcomeSampleWorkspace !== 'function') return;
        const added = await PCW.storage.appendWelcomeSampleWorkspace();
        if (added) {
          switchView('write');
          PCW.writing.refresh();
          PCW.graph.refresh();
          if (!(PCW.sync && PCW.sync.isLinked && PCW.sync.isLinked())) {
            PCW.setStatus('已載入教學範例', false);
          }
        }
      },
    });
  }

  function openBackupContextMenu(x, y) {
    openContextMenu(x, y, [
      { label: '匯出完整 JSON 備份檔', onClick: () => PCW.storage.exportJsonBackup('pcw-backup') },
      { label: '匯入 JSON 備份檔…', onClick: () => els.backupFileInput && els.backupFileInput.click() },
      { label: '還原本機自動快照…', onClick: () => promptRestoreLocalSnapshot() },
      { divider: true },
      { label: '重新載入教學範例…', onClick: () => promptReloadWelcomeSample() },
      { label: '從舊版 Firebase 一次性備份並遷移…', onClick: () => startLegacyFirebaseMigration() },
    ]);
  }

  function hideUpgradeBanner(persistDismiss) {
    if (els.upgradeNoticeBanner) {
      els.upgradeNoticeBanner.hidden = true;
    }
    if (persistDismiss && PCW.storage && PCW.storage.saveAppMeta) {
      PCW.storage.saveAppMeta({ upgradeNoticeDismissed: true });
    }
  }

  const THEME_KEY = 'pcw_theme';
  const SUN_ICON_SVG =
    '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="4.5"></circle>' +
    '<path d="M12 2.2v2.4M12 19.4v2.4M4.93 4.93l1.7 1.7M17.37 17.37l1.7 1.7M2.2 12h2.4M19.4 12h2.4M4.93 19.07l1.7-1.7M17.37 6.63l1.7-1.7"></path>' +
    '</svg>';
  const MOON_ICON_SVG =
    '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z"></path>' +
    '</svg>';

  function applyTheme(isDark) {
    document.body.classList.toggle('theme-dark', isDark);
    if (els.btnThemeToggle) {
      els.btnThemeToggle.innerHTML = isDark ? MOON_ICON_SVG : SUN_ICON_SVG;
      const label = isDark ? '黑色模式（點擊切換為亮色模式）' : '亮色模式（點擊切換為黑色模式）';
      els.btnThemeToggle.title = label;
      els.btnThemeToggle.setAttribute('aria-label', label);
    }
    try {
      global.localStorage.setItem(THEME_KEY, isDark ? 'dark' : 'light');
    } catch (_) {}
  }

  function loadTheme() {
    try {
      applyTheme(global.localStorage.getItem(THEME_KEY) === 'dark');
    } catch (_) {
      applyTheme(false);
    }
  }

  function closeDrawer() {
    document.body.classList.remove('drawer-open');
    if (els.drawerBackdrop) els.drawerBackdrop.hidden = true;
  }

  async function init() {
    cacheElements();
    loadTheme();
    bindEvents();
    await PCW.initStorage();
    PCW.writing.init();
    PCW.graph.init();
    switchView(PCW.state.ui.activeView || 'write');

    const appMeta = PCW.storage.getAppMeta();
    if (els.upgradeNoticeBanner && appMeta.hadLegacyData && !appMeta.upgradeNoticeDismissed) {
      els.upgradeNoticeBanner.hidden = false;
    }

    if (PCW.sync && PCW.sync.init) {
      await PCW.sync.init();
    } else {
      PCW.setStatus('已儲存（本機）', false);
    }
  }

  PCW.switchView = switchView;
  PCW.closeDrawer = closeDrawer;
  PCW.openContextMenu = openContextMenu;
  PCW.closeContextMenu = closeContextMenu;
  PCW.openDialog = openDialog;
  PCW.hideUpgradeBanner = () => hideUpgradeBanner(true);
  PCW.openDocumentInWriting = function (docId) {
    switchView('write');
    PCW.writing.openDocument(docId);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
