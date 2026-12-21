(function (global) {
  'use strict';

  const PCW = (global.PCW = global.PCW || {});

  const els = {};
  let activeDialogConfirm = null;
  let activeDialogCancel = null;
  let activeDialogExtra = null;
  let activeDialogFields = [];

  function cacheElements() {
    els.writeView = document.getElementById('writeView');
    els.graphView = document.getElementById('graphView');
    els.tabs = Array.from(document.querySelectorAll('.tab'));
    els.btnToggleDrawer = document.getElementById('btnToggleDrawer');
    els.drawerBackdrop = document.getElementById('drawerBackdrop');
    els.btnThemeToggle = document.getElementById('btnThemeToggle');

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
  }

  function openContextMenu(clientX, clientY, items) {
    closeContextMenu();
    if (!items || items.length === 0) return;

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
          els.dialogError.textContent = `請輸入${field.label || '內容'}`;
          els.dialogError.hidden = false;
          if (input) input.focus();
          return;
        }
        values[field.name] = val;
      }

      const callback = activeDialogConfirm;
      closeDialog(false);
      if (callback) callback(values);
    });

    document.addEventListener('pointerdown', (e) => {
      if (!els.contextMenu.hidden && !els.contextMenu.contains(e.target)) {
        closeContextMenu();
      }
    });

    global.addEventListener('resize', closeContextMenu);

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
      }
    });

    global.addEventListener('beforeunload', () => {
      PCW.saveStateNow();
    });
  }

  const THEME_KEY = 'pcw_theme';

  function applyTheme(isDark) {
    document.body.classList.toggle('theme-dark', isDark);
    if (els.btnThemeToggle) {
      els.btnThemeToggle.textContent = isDark ? '☀️' : '🌙';
      els.btnThemeToggle.title = isDark ? '切換為亮色模式' : '切換為深色模式';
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

  function init() {
    cacheElements();
    loadTheme();
    bindEvents();
    PCW.writing.init();
    PCW.graph.init();
    switchView(PCW.state.ui.activeView || 'write');
    PCW.setStatus('已儲存', false);
    if (PCW.sync && PCW.sync.init) {
      PCW.sync.init();
    }
  }

  PCW.switchView = switchView;
  PCW.closeDrawer = closeDrawer;
  PCW.openContextMenu = openContextMenu;
  PCW.closeContextMenu = closeContextMenu;
  PCW.openDialog = openDialog;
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
