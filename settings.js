(function () {
  const STORAGE_KEY = 'OPENAI_API_KEY';

  function setStatus(message, isError) {
    const status = document.getElementById('status');
    status.style.color = isError ? '#a1282d' : '#117a3b';
    status.textContent = message;
  }

  function init() {
    const input = document.getElementById('apiKeyInput');
    const saveBtn = document.getElementById('saveBtn');
    const closeBtn = document.getElementById('closeBtn');

    input.value = localStorage.getItem(STORAGE_KEY) || '';

    saveBtn.addEventListener('click', () => {
      const key = input.value.trim();
      if (!key) {
        setStatus('Please enter an API key.', true);
        return;
      }
      localStorage.setItem(STORAGE_KEY, key);
      setStatus('API key saved locally.', false);
    });

    closeBtn.addEventListener('click', () => {
      window.close();
    });
  }

  window.addEventListener('DOMContentLoaded', init);
})();
