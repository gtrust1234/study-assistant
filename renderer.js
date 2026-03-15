(function () {
  const MAX_PAGE_CHARS = 12000;
  const MAX_READ_CHARS = 8000;
  const TTS_CHUNK_CHARS = 1800;
  const { ipcRenderer } = require('electron');

  async function encryptString(text) {
    try {
      return await ipcRenderer.invoke('safe-encrypt', text);
    } catch (_) {
      return text;
    }
  }

  async function decryptString(cipher) {
    try {
      return await ipcRenderer.invoke('safe-decrypt', cipher);
    } catch (_) {
      return cipher;
    }
  }

  const STORAGE_KEYS = {
    notes: 'STUDY_NOTES',
    pins: 'PINNED_PAGES',
    credentials: 'SITE_CREDENTIALS',
    lastUrl: 'LAST_VISITED_URL'
  };

  const state = {
    messages: [],
    lastAIMessage: '',
    busy: false,
    pinnedPages: [],
    credentials: {},
    pendingAutofillHost: '',
    promptCooldownHost: '',
    loginPromptTimer: null,
    isReading: false,
    ttsToken: 0,
    currentAudio: null,
    activeReadButton: null
  };

  function nowTimestamp() {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function loadJson(key, fallbackValue) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) {
        return fallbackValue;
      }
      return JSON.parse(raw);
    } catch (_) {
      return fallbackValue;
    }
  }

  function saveJson(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  async function loadCredentials() {
    const raw = localStorage.getItem(STORAGE_KEYS.credentials);
    if (!raw) {
      return {};
    }
    try {
      const wrapped = JSON.parse(raw);
      const result = {};
      for (const [domain, entry] of Object.entries(wrapped)) {
        result[domain] = {
          username: await decryptString(entry.username),
          password: await decryptString(entry.password),
          updatedAt: entry.updatedAt
        };
      }
      return result;
    } catch (_) {
      return {};
    }
  }

  async function saveCredentials(credentialsMap) {
    const wrapped = {};
    for (const [domain, entry] of Object.entries(credentialsMap)) {
      wrapped[domain] = {
        username: await encryptString(entry.username),
        password: await encryptString(entry.password),
        updatedAt: entry.updatedAt
      };
    }
    localStorage.setItem(STORAGE_KEYS.credentials, JSON.stringify(wrapped));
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

  function addMessage(sender, message, kind) {
    const entry = {
      sender,
      message,
      timestamp: nowTimestamp()
    };
    state.messages.push(entry);
    renderMessage(entry, kind || sender.toLowerCase());
    return entry;
  }

  function renderMessage(entry, kindClass) {
    const chat = document.getElementById('chatMessages');
    const wrap = document.createElement('article');
    wrap.className = `chat-message ${kindClass}`;

    const meta = document.createElement('div');
    meta.className = 'chat-meta';

    const sender = document.createElement('span');
    sender.textContent = entry.sender;
    const ts = document.createElement('span');
    ts.textContent = entry.timestamp;

    meta.appendChild(sender);
    meta.appendChild(ts);

    const body = document.createElement('div');
    body.className = 'chat-body';
    body.textContent = entry.message;

    const actions = document.createElement('div');
    actions.className = 'chat-message-actions';

    const readBtn = document.createElement('button');
    readBtn.className = 'msg-read-btn';
    readBtn.textContent = 'Read Aloud';
    readBtn.addEventListener('click', async () => {
      await readMessageAloud(entry, readBtn);
    });

    actions.appendChild(readBtn);

    wrap.appendChild(meta);
    wrap.appendChild(body);
    wrap.appendChild(actions);
    chat.appendChild(wrap);
    chat.scrollTop = chat.scrollHeight;
  }

  function showToast(message, success) {
    const footer = document.querySelector('.chat-input-wrap');
    if (!footer) {
      return;
    }
    const existing = footer.querySelector('.notes-toast');
    if (existing) {
      existing.remove();
    }

    const toast = document.createElement('div');
    toast.className = 'notes-toast';
    toast.textContent = message;
    if (!success) {
      toast.style.background = '#a1282d';
    }

    footer.appendChild(toast);
    setTimeout(() => toast.remove(), 2600);
  }

  function saveLastAiAsNote() {
    if (!state.lastAIMessage) {
      showToast('No AI response available to save yet.', false);
      return;
    }

    const notes = loadJson(STORAGE_KEYS.notes, []);
    notes.push({
      savedAt: new Date().toISOString(),
      url: window.BrowserPanel.getCurrentUrl() || '',
      note: state.lastAIMessage
    });
    saveJson(STORAGE_KEYS.notes, notes);
    showToast('Saved latest AI response to local notes.', true);
  }

  async function askQuestion(question, opts) {
    if (state.busy) {
      return;
    }

    state.busy = true;
    const sendBtn = document.getElementById('sendBtn');
    sendBtn.disabled = true;

    try {
      addMessage('User', question, 'user');

      let pageText = '';
      if (opts && opts.useSelection) {
        pageText = await window.BrowserPanel.extractSelectionText(MAX_PAGE_CHARS);
      } else {
        pageText = await window.BrowserPanel.extractPageText(MAX_PAGE_CHARS);
      }

      const aiText = await window.StudyAI.askOpenAI({
        pageContent: pageText,
        question
      });

      state.lastAIMessage = aiText;
      addMessage('AI', aiText, 'ai');
    } catch (error) {
      addMessage('System', error.message || 'Something went wrong.', 'error');
    } finally {
      state.busy = false;
      sendBtn.disabled = false;
    }
  }

  function openSettingsWindow() {
    const settingsWin = window.open('settings.html', 'study-settings', 'width=560,height=300,resizable=no,nodeIntegration=yes');
    if (!settingsWin) {
      addMessage('System', 'Could not open settings window.', 'error');
    }
  }

  function renderPinnedPages() {
    const container = document.getElementById('pinnedPages');
    container.innerHTML = '';

    if (!state.pinnedPages.length) {
      const empty = document.createElement('span');
      empty.className = 'pin-empty';
      empty.textContent = 'No pinned pages yet.';
      container.appendChild(empty);
      return;
    }

    state.pinnedPages.forEach((pin) => {
      const chip = document.createElement('div');
      chip.className = 'pin-chip';

      const openBtn = document.createElement('button');
      openBtn.className = 'pin-chip-open';
      openBtn.textContent = pin.title || pin.url;
      openBtn.title = pin.url;
      openBtn.addEventListener('click', () => window.BrowserPanel.navigateTo(pin.url));

      const removeBtn = document.createElement('button');
      removeBtn.className = 'pin-chip-remove';
      removeBtn.textContent = 'x';
      removeBtn.title = 'Remove pin';
      removeBtn.addEventListener('click', () => {
        state.pinnedPages = state.pinnedPages.filter((item) => item.url !== pin.url);
        saveJson(STORAGE_KEYS.pins, state.pinnedPages);
        renderPinnedPages();
      });

      chip.appendChild(openBtn);
      chip.appendChild(removeBtn);
      container.appendChild(chip);
    });
  }

  function pinCurrentPage() {
    const url = window.BrowserPanel.getCurrentUrl();
    if (!url || url === 'about:blank') {
      addMessage('System', 'Load a page before pinning it.', 'error');
      return;
    }

    if (state.pinnedPages.some((item) => item.url === url)) {
      showToast('This page is already pinned.', false);
      return;
    }

    const title = window.BrowserPanel.getCurrentTitle() || url;
    state.pinnedPages.push({
      url,
      title,
      pinnedAt: new Date().toISOString()
    });

    saveJson(STORAGE_KEYS.pins, state.pinnedPages);
    renderPinnedPages();
    showToast('Pinned page saved.', true);
  }

  function showCredentialModal(prefill) {
    document.getElementById('credDomainInput').value = prefill?.domain || '';
    document.getElementById('credUsernameInput').value = prefill?.username || '';
    document.getElementById('credPasswordInput').value = prefill?.password || '';
    document.getElementById('credentialModal').classList.remove('hidden');
  }

  function closeCredentialModal() {
    document.getElementById('credentialModal').classList.add('hidden');
  }

  function normalizeDomain(input) {
    return (input || '').trim().toLowerCase().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/.*/, '');
  }

  async function saveCredentialFromModal() {
    const domain = normalizeDomain(document.getElementById('credDomainInput').value);
    const username = (document.getElementById('credUsernameInput').value || '').trim();
    const password = document.getElementById('credPasswordInput').value || '';

    if (!domain || !username || !password) {
      showToast('Site, username, and password are required.', false);
      return;
    }

    state.credentials[domain] = {
      username,
      password,
      updatedAt: new Date().toISOString()
    };

    await saveCredentials(state.credentials);
    closeCredentialModal();
    showToast(`Saved login for ${domain}.`, true);
  }

  async function saveLoginForCurrentSite() {
    try {
      const host = window.BrowserPanel.getCurrentHost();
      const formData = await window.BrowserPanel.extractLoginFormData();
      const existing = state.credentials[host] || {};
      showCredentialModal({
        domain: host,
        username: formData?.username || existing.username || '',
        password: existing.password || ''
      });
    } catch (error) {
      addMessage('System', error.message || 'Could not inspect login fields on this page.', 'error');
    }
  }

  async function autofillCurrentSite() {
    const host = window.BrowserPanel.getCurrentHost();
    if (!host) {
      addMessage('System', 'Open a webpage before using autofill.', 'error');
      return;
    }

    const credential = state.credentials[host];
    if (!credential) {
      addMessage('System', `No saved login found for ${host}.`, 'error');
      return;
    }

    try {
      await window.BrowserPanel.fillLoginForm(credential.username, credential.password);
      addMessage('System', `Autofilled login details for ${host}.`, 'ai');
    } catch (error) {
      addMessage('System', error.message || 'Unable to autofill this login form.', 'error');
    }
  }

  function showAutofillPrompt(host) {
    const credential = state.credentials[host];
    if (!credential) {
      return;
    }

    state.pendingAutofillHost = host;
    document.getElementById('autofillPromptText').textContent = `Use saved login for ${host} (${credential.username})?`;
    document.getElementById('autofillPrompt').classList.remove('hidden');
  }

  function closeAutofillPrompt() {
    document.getElementById('autofillPrompt').classList.add('hidden');
    state.pendingAutofillHost = '';
  }

  async function checkLoginPrompt() {
    const host = window.BrowserPanel.getCurrentHost();
    if (!host || !state.credentials[host]) {
      return;
    }

    if (state.promptCooldownHost === host) {
      return;
    }

    try {
      const hasForm = await window.BrowserPanel.hasLoginForm();
      if (!hasForm) {
        return;
      }
      state.promptCooldownHost = host;
      showAutofillPrompt(host);
    } catch (_) {
      // Ignore form probing errors on restricted pages.
    }
  }

  function scheduleLoginPrompt() {
    clearTimeout(state.loginPromptTimer);
    state.loginPromptTimer = setTimeout(checkLoginPrompt, 900);
  }

  function splitTextChunks(text, maxChars) {
    const normalized = (text || '').replace(/\s+/g, ' ').trim();
    if (!normalized) {
      return [];
    }

    const chunks = [];
    let cursor = 0;
    while (cursor < normalized.length) {
      let end = Math.min(cursor + maxChars, normalized.length);
      if (end < normalized.length) {
        const lastSpace = normalized.lastIndexOf(' ', end);
        if (lastSpace > cursor + 180) {
          end = lastSpace;
        }
      }
      chunks.push(normalized.slice(cursor, end));
      cursor = end;
    }
    return chunks;
  }

  function setReadButtonState(button, isReading) {
    if (!button) {
      return;
    }
    button.textContent = isReading ? 'Stop' : 'Read Aloud';
    button.dataset.reading = isReading ? '1' : '0';
  }

  function stopAudioPlayback(showStoppedToast) {
    state.ttsToken += 1;
    state.isReading = false;

    if (state.currentAudio) {
      state.currentAudio.pause();
      state.currentAudio.src = '';
      state.currentAudio = null;
    }

    if (state.activeReadButton) {
      setReadButtonState(state.activeReadButton, false);
      state.activeReadButton = null;
    }

    if (showStoppedToast) {
      showToast('Stopped reading.', false);
    }
  }

  function playAudioDataUrl(dataUrl, token) {
    return new Promise((resolve, reject) => {
      if (token !== state.ttsToken) {
        resolve();
        return;
      }

      const audio = new Audio(dataUrl);
      state.currentAudio = audio;

      audio.onended = () => {
        if (state.currentAudio === audio) {
          state.currentAudio = null;
        }
        resolve();
      };

      audio.onerror = () => {
        if (state.currentAudio === audio) {
          state.currentAudio = null;
        }
        reject(new Error('Audio playback failed.'));
      };

      audio.play().catch((error) => {
        if (state.currentAudio === audio) {
          state.currentAudio = null;
        }
        reject(error);
      });
    });
  }

  async function speakTextWithOpenAI(text, opts) {
    const normalized = (text || '').trim();
    const chunks = splitTextChunks(normalized, TTS_CHUNK_CHARS);
    if (!chunks.length) {
      throw new Error('No readable text was found.');
    }

    const button = opts?.button || null;
    const startedToast = opts?.startedToast || '';
    const finishedToast = opts?.finishedToast || '';

    stopAudioPlayback(false);

    state.ttsToken += 1;
    const token = state.ttsToken;
    state.isReading = true;

    if (button) {
      state.activeReadButton = button;
      setReadButtonState(button, true);
    }

    if (startedToast) {
      showToast(startedToast, true);
    }

    try {
      for (const chunk of chunks) {
        if (token !== state.ttsToken) {
          return;
        }

        const audioDataUrl = await window.StudyAI.synthesizeSpeech({ text: chunk });
        if (token !== state.ttsToken) {
          return;
        }

        await playAudioDataUrl(audioDataUrl, token);
      }

      if (token !== state.ttsToken) {
        return;
      }

      state.isReading = false;
      if (button && state.activeReadButton === button) {
        setReadButtonState(button, false);
        state.activeReadButton = null;
      }

      if (finishedToast) {
        showToast(finishedToast, true);
      }
    } catch (error) {
      if (token === state.ttsToken) {
        stopAudioPlayback(false);
        addMessage('System', error.message || 'Unable to read text aloud.', 'error');
      }
    }
  }

  async function readMessageAloud(entry, button) {
    const text = (entry?.message || '').trim();
    if (!text) {
      addMessage('System', 'This message has no readable text.', 'error');
      return;
    }

    if (!window.StudyAI.getApiKey()) {
      addMessage('System', 'No API key found. Open Settings to save your OpenAI API key.', 'error');
      return;
    }

    if (button && button.dataset.reading === '1') {
      stopAudioPlayback(true);
      return;
    }

    await speakTextWithOpenAI(text, {
      button,
      startedToast: 'Reading message aloud...',
      finishedToast: 'Finished reading message.'
    });
  }

  function stopReadingPage() {
    stopAudioPlayback(true);
  }

  async function readPageAloud() {
    if (!window.StudyAI.getApiKey()) {
      addMessage('System', 'No API key found. Open Settings to save your OpenAI API key.', 'error');
      return;
    }

    try {
      const text = await window.BrowserPanel.extractPageText(MAX_READ_CHARS);
      if (!(text || '').trim()) {
        addMessage('System', 'Could not find readable text on this page.', 'error');
        return;
      }

      await speakTextWithOpenAI(text, {
        startedToast: 'Reading page aloud now.',
        finishedToast: 'Finished reading page.'
      });
    } catch (error) {
      addMessage('System', error.message || 'Could not read this page aloud.', 'error');
    }
  }

  function bindUI() {
    const questionInput = document.getElementById('questionInput');
    const sendBtn = document.getElementById('sendBtn');
    const settingsBtn = document.getElementById('settingsBtn');
    const summarizeBtn = document.getElementById('summarizeBtn');
    const simpleBtn = document.getElementById('simpleBtn');
    const quizBtn = document.getElementById('quizBtn');
    const selectionBtn = document.getElementById('selectionBtn');
    const saveNoteBtn = document.getElementById('saveNoteBtn');

    const pinPageBtn = document.getElementById('pinPageBtn');
    const saveLoginBtn = document.getElementById('saveLoginBtn');
    const autofillLoginBtn = document.getElementById('autofillLoginBtn');
    const readPageBtn = document.getElementById('readPageBtn');
    const stopReadBtn = document.getElementById('stopReadBtn');

    const saveCredentialConfirmBtn = document.getElementById('saveCredentialConfirmBtn');
    const saveCredentialCancelBtn = document.getElementById('saveCredentialCancelBtn');
    const autofillUseBtn = document.getElementById('autofillUseBtn');
    const autofillDismissBtn = document.getElementById('autofillDismissBtn');

    sendBtn.addEventListener('click', async () => {
      const text = questionInput.value.trim();
      if (!text) {
        return;
      }
      questionInput.value = '';
      await askQuestion(text);
    });

    questionInput.addEventListener('keydown', async (event) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        sendBtn.click();
      }
    });

    summarizeBtn.addEventListener('click', async () => {
      await askQuestion('Summarize this page into concise study notes.');
    });

    simpleBtn.addEventListener('click', async () => {
      await askQuestion('Explain this page in simple terms for a beginner.');
    });

    quizBtn.addEventListener('click', async () => {
      await askQuestion('Create 8 quiz questions with short answers from this page.');
    });

    selectionBtn.addEventListener('click', async () => {
      const text = questionInput.value.trim() || 'Explain the selected text from the page.';
      questionInput.value = '';
      await askQuestion(text, { useSelection: true });
    });

    saveNoteBtn.addEventListener('click', saveLastAiAsNote);
    settingsBtn.addEventListener('click', openSettingsWindow);

    pinPageBtn.addEventListener('click', pinCurrentPage);
    saveLoginBtn.addEventListener('click', saveLoginForCurrentSite);
    autofillLoginBtn.addEventListener('click', autofillCurrentSite);
    readPageBtn.addEventListener('click', readPageAloud);
    stopReadBtn.addEventListener('click', stopReadingPage);

    saveCredentialConfirmBtn.addEventListener('click', saveCredentialFromModal);
    saveCredentialCancelBtn.addEventListener('click', closeCredentialModal);

    autofillUseBtn.addEventListener('click', async () => {
      closeAutofillPrompt();
      await autofillCurrentSite();
    });

    autofillDismissBtn.addEventListener('click', closeAutofillPrompt);

    if (!window.StudyAI.getApiKey()) {
      addMessage('System', 'No API key found. Open Settings to save your OpenAI API key.', 'error');
    } else {
      addMessage('System', 'Ready. Open any webpage and ask your question.', 'ai');
    }
  }

  function initializeState() {
    state.pinnedPages = loadJson(STORAGE_KEYS.pins, []);
    loadCredentials().then((creds) => {
      state.credentials = creds;
    });
    renderPinnedPages();

    const lastUrl = localStorage.getItem(STORAGE_KEYS.lastUrl) || '';
    if (lastUrl) {
      window.BrowserPanel.navigateTo(lastUrl);
    }
  }

  function initNavigationHooks() {
    window.BrowserPanel.setOnNavigation(({ url, host }) => {
      if (url && url !== 'about:blank') {
        localStorage.setItem(STORAGE_KEYS.lastUrl, url);
      }

      if (host !== state.promptCooldownHost) {
        state.promptCooldownHost = '';
      }

      scheduleLoginPrompt();
    });
  }

  window.addEventListener('DOMContentLoaded', () => {
    window.BrowserPanel.init();
    bindUI();
    initNavigationHooks();
    initializeState();
  });

  window.addEventListener('beforeunload', () => {
    stopAudioPlayback(false);
  });
})();
