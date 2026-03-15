(function () {
  let urlInput;
  let backBtn;
  let forwardBtn;
  let refreshBtn;
  let tabBar;
  let webviewContainer;
  let navigationCallback = null;

  let tabIdCounter = 0;
  const tabs = [];
  let activeTabId = null;

  function normalizeUrl(input) {
    const trimmed = (input || '').trim();
    if (!trimmed) {
      return '';
    }
    if (/^https?:\/\//i.test(trimmed)) {
      return trimmed;
    }
    return `https://${trimmed}`;
  }

  function parseHost(url) {
    if (!url) {
      return '';
    }
    try {
      return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
    } catch (_) {
      return '';
    }
  }

  function getActiveTab() {
    return tabs.find((t) => t.id === activeTabId) || null;
  }

  function getActiveWebview() {
    const tab = getActiveTab();
    return tab ? tab.webview : null;
  }

  function getCurrentUrl() {
    const wv = getActiveWebview();
    if (!wv) return '';
    try { return wv.getURL() || ''; } catch (_) { return ''; }
  }

  function getCurrentTitle() {
    const wv = getActiveWebview();
    if (!wv) return '';
    try { return wv.getTitle() || ''; } catch (_) { return ''; }
  }

  function notifyNavigation() {
    if (typeof navigationCallback !== 'function') {
      return;
    }
    navigationCallback({
      url: getCurrentUrl(),
      title: getCurrentTitle(),
      host: parseHost(getCurrentUrl())
    });
  }

  function tabLabel(tab) {
    try {
      const title = tab.webview.getTitle() || '';
      if (title && title !== 'about:blank') {
        return title.length > 28 ? title.slice(0, 26) + '...' : title;
      }
    } catch (_) {}
    try {
      const url = tab.webview.getURL() || '';
      if (url && url !== 'about:blank') {
        const host = parseHost(url);
        return host || url.slice(0, 28);
      }
    } catch (_) {}
    return 'New Tab';
  }

  function renderTabBar() {
    tabBar.innerHTML = '';
    tabs.forEach((tab) => {
      const chip = document.createElement('div');
      chip.className = 'tab-chip' + (tab.id === activeTabId ? ' tab-active' : '');

      const label = document.createElement('button');
      label.className = 'tab-label';
      label.textContent = tabLabel(tab);
      try { label.title = tab.webview.getURL() || 'New Tab'; } catch (_) { label.title = 'New Tab'; }
      label.addEventListener('click', () => switchToTab(tab.id));

      const closeBtn = document.createElement('button');
      closeBtn.className = 'tab-close';
      closeBtn.textContent = '\u00d7';
      closeBtn.title = 'Close tab';
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeTab(tab.id);
      });

      chip.appendChild(label);
      chip.appendChild(closeBtn);
      tabBar.appendChild(chip);
    });

    const addBtn = document.createElement('button');
    addBtn.className = 'tab-add';
    addBtn.textContent = '+';
    addBtn.title = 'New tab';
    addBtn.addEventListener('click', () => createTab('https://www.google.com'));
    tabBar.appendChild(addBtn);
  }

  function syncNavigationState() {
    const wv = getActiveWebview();
    if (!wv) {
      return;
    }
    try {
      backBtn.disabled = !wv.canGoBack();
      forwardBtn.disabled = !wv.canGoForward();
      urlInput.value = wv.getURL() || urlInput.value;
    } catch (_) {}
    renderTabBar();
    notifyNavigation();
  }

  function attachWebviewListeners(tab) {
    const wv = tab.webview;
    const handler = () => {
      if (tab.id === activeTabId) {
        syncNavigationState();
      } else {
        renderTabBar();
      }
    };
    wv.addEventListener('did-navigate', handler);
    wv.addEventListener('did-navigate-in-page', handler);
    wv.addEventListener('did-stop-loading', handler);
    wv.addEventListener('did-finish-load', handler);
    wv.addEventListener('dom-ready', handler);

    wv.addEventListener('context-menu', (e) => {
      e.preventDefault();
      const { ipcRenderer } = require('electron');
      ipcRenderer.send('show-webview-context-menu');
    });
  }

  function createTab(url) {
    const id = ++tabIdCounter;
    const wv = document.createElement('webview');
    wv.setAttribute('allowpopups', '');
    wv.style.width = '100%';
    wv.style.height = '100%';
    wv.style.display = 'none';
    wv.src = normalizeUrl(url) || 'https://www.google.com';
    webviewContainer.appendChild(wv);

    const tab = { id, webview: wv };
    tabs.push(tab);
    attachWebviewListeners(tab);
    switchToTab(id);
    return tab;
  }

  function switchToTab(id) {
    activeTabId = id;
    tabs.forEach((t) => {
      t.webview.style.display = t.id === id ? '' : 'none';
    });
    syncNavigationState();
  }

  function closeTab(id) {
    const index = tabs.findIndex((t) => t.id === id);
    if (index === -1) {
      return;
    }

    if (tabs.length === 1) {
      tabs[0].webview.loadURL('https://www.google.com');
      return;
    }

    const tab = tabs[index];
    tab.webview.remove();
    tabs.splice(index, 1);

    if (activeTabId === id) {
      const next = tabs[Math.min(index, tabs.length - 1)];
      switchToTab(next.id);
    } else {
      renderTabBar();
    }
  }

  function navigateTo(inputUrl) {
    const wv = getActiveWebview();
    if (!wv) {
      return;
    }
    const target = normalizeUrl(inputUrl);
    if (!target) {
      return;
    }
    wv.loadURL(target);
  }

  async function extractPageText(maxChars) {
    const wv = getActiveWebview();
    if (!wv) {
      throw new Error('Browser is not ready yet.');
    }

    const currentUrl = wv.getURL();
    if (!currentUrl || currentUrl === 'about:blank') {
      throw new Error('Please load a webpage before asking a question.');
    }

    const text = await wv.executeJavaScript(
      `(() => {
        if (!document || !document.body) return '';
        return (document.body.innerText || '').trim();
      })();`,
      true
    );

    const value = typeof text === 'string' ? text : '';
    if (!value.trim()) {
      throw new Error('This page has no readable text content.');
    }

    return value.slice(0, maxChars);
  }

  async function extractSelectionText(maxChars) {
    const wv = getActiveWebview();
    if (!wv) {
      throw new Error('Browser is not ready yet.');
    }

    const selected = await wv.executeJavaScript(
      `(() => {
        const sel = window.getSelection ? window.getSelection().toString() : '';
        return (sel || '').trim();
      })();`,
      true
    );

    const value = typeof selected === 'string' ? selected : '';
    if (!value.trim()) {
      throw new Error('No text is selected on the page.');
    }

    return value.slice(0, maxChars);
  }

  async function hasLoginForm() {
    const wv = getActiveWebview();
    if (!wv) {
      return false;
    }
    return wv.executeJavaScript(
      `(() => !!document.querySelector('input[type="password"]'))();`,
      true
    );
  }

  async function extractLoginFormData() {
    const wv = getActiveWebview();
    if (!wv) {
      throw new Error('Browser is not ready yet.');
    }

    return wv.executeJavaScript(
      `(() => {
        const pass = document.querySelector('input[type="password"]');
        if (!pass) {
          return { hasLoginForm: false, username: '' };
        }

        const scope = pass.form || document;
        const allInputs = Array.from(scope.querySelectorAll('input'));
        const usernameCandidates = allInputs.filter((input) => {
          const t = (input.type || 'text').toLowerCase();
          const name = (input.name || '') + ' ' + (input.id || '');
          if (input === pass) return false;
          if (['text', 'email', 'tel', 'search'].includes(t)) return true;
          if (/user|email|login|account/i.test(name)) return true;
          return false;
        });

        const usernameInput = usernameCandidates[0] || null;
        return {
          hasLoginForm: true,
          username: usernameInput ? (usernameInput.value || '').trim() : ''
        };
      })();`,
      true
    );
  }

  async function fillLoginForm(username, password) {
    const wv = getActiveWebview();
    if (!wv) {
      throw new Error('Browser is not ready yet.');
    }

    const user = JSON.stringify(username || '');
    const pass = JSON.stringify(password || '');

    const result = await wv.executeJavaScript(
      `(() => {
        const usernameValue = ${user};
        const passwordValue = ${pass};

        const passInput = document.querySelector('input[type="password"]');
        if (!passInput) {
          return { ok: false, reason: 'No login form found on this page.' };
        }

        const scope = passInput.form || document;
        const allInputs = Array.from(scope.querySelectorAll('input'));
        const usernameInput = allInputs.find((input) => {
          const t = (input.type || 'text').toLowerCase();
          const name = (input.name || '') + ' ' + (input.id || '');
          if (input === passInput) return false;
          if (['text', 'email', 'tel', 'search'].includes(t)) return true;
          if (/user|email|login|account/i.test(name)) return true;
          return false;
        });

        const applyValue = (node, value) => {
          if (!node) return;
          node.focus();
          node.value = value;
          node.dispatchEvent(new Event('input', { bubbles: true }));
          node.dispatchEvent(new Event('change', { bubbles: true }));
        };

        applyValue(usernameInput, usernameValue);
        applyValue(passInput, passwordValue);
        return { ok: true };
      })();`,
      true
    );

    if (!result || !result.ok) {
      throw new Error(result?.reason || 'Could not autofill login on this page.');
    }
  }

  function setOnNavigation(handler) {
    navigationCallback = handler;
  }

  function init() {
    urlInput = document.getElementById('urlInput');
    backBtn = document.getElementById('backBtn');
    forwardBtn = document.getElementById('forwardBtn');
    refreshBtn = document.getElementById('refreshBtn');
    tabBar = document.getElementById('tabBar');
    webviewContainer = document.getElementById('webviewContainer');
    const goBtn = document.getElementById('goBtn');

    if (!urlInput || !backBtn || !forwardBtn || !refreshBtn || !goBtn || !tabBar || !webviewContainer) {
      return;
    }

    goBtn.addEventListener('click', () => navigateTo(urlInput.value));
    urlInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        navigateTo(urlInput.value);
      }
    });

    backBtn.addEventListener('click', () => {
      const wv = getActiveWebview();
      if (wv && wv.canGoBack()) {
        wv.goBack();
      }
    });

    forwardBtn.addEventListener('click', () => {
      const wv = getActiveWebview();
      if (wv && wv.canGoForward()) {
        wv.goForward();
      }
    });

    refreshBtn.addEventListener('click', () => {
      const wv = getActiveWebview();
      if (wv && wv.getURL()) {
        wv.reload();
      }
    });

    createTab('https://www.google.com');
  }

  window.BrowserPanel = {
    init,
    navigateTo,
    extractPageText,
    extractSelectionText,
    hasLoginForm,
    extractLoginFormData,
    fillLoginForm,
    setOnNavigation,
    getCurrentUrl,
    getCurrentTitle,
    getCurrentHost: () => parseHost(getCurrentUrl()),
    createTab,
    closeTab,
    switchToTab
  };
})();
