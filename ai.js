(function () {
  const OpenAI = require('openai');
  const { Buffer } = require('buffer');

  const SYSTEM_PROMPT = 'You are a study assistant helping the user understand webpage content.';

  function getApiKey() {
    return (localStorage.getItem('OPENAI_API_KEY') || '').trim();
  }

  async function askOpenAI({ pageContent, question }) {
    const apiKey = getApiKey();
    if (!apiKey) {
      throw new Error('Missing API key. Open Settings and save your OpenAI API key.');
    }

    const client = new OpenAI({
      apiKey,
      dangerouslyAllowBrowser: true
    });

    const userPrompt = `PAGE CONTENT:\n${pageContent}\n\nQUESTION:\n${question}`;

    try {
      const result = await client.chat.completions.create({
        model: 'gpt-4o-mini',
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userPrompt }
        ]
      });

      const text = result?.choices?.[0]?.message?.content;
      if (!text) {
        throw new Error('OpenAI returned an empty response.');
      }
      return text;
    } catch (error) {
      if (error && typeof error.status === 'number' && error.status === 401) {
        throw new Error('OpenAI authentication failed. Please verify your API key in Settings.');
      }
      if (error && typeof error.status === 'number' && error.status >= 500) {
        throw new Error('OpenAI service is temporarily unavailable. Try again shortly.');
      }
      if (error && /network|fetch|timeout/i.test(String(error.message || ''))) {
        throw new Error('Network error while contacting OpenAI. Check your internet connection.');
      }
      throw new Error(error?.message || 'OpenAI request failed.');
    }
  }

  async function synthesizeSpeech({ text, voice = 'alloy', model = 'gpt-4o-mini-tts', format = 'mp3' }) {
    const apiKey = getApiKey();
    if (!apiKey) {
      throw new Error('Missing API key. Open Settings and save your OpenAI API key.');
    }

    const input = (text || '').trim();
    if (!input) {
      throw new Error('Cannot generate speech from empty text.');
    }

    const client = new OpenAI({
      apiKey,
      dangerouslyAllowBrowser: true
    });

    try {
      const response = await client.audio.speech.create({
        model,
        voice,
        input,
        format
      });

      const arrayBuffer = await response.arrayBuffer();
      const base64Audio = Buffer.from(arrayBuffer).toString('base64');
      return `data:audio/${format};base64,${base64Audio}`;
    } catch (error) {
      if (error && typeof error.status === 'number' && error.status === 401) {
        throw new Error('OpenAI authentication failed. Please verify your API key in Settings.');
      }
      if (error && typeof error.status === 'number' && error.status === 429) {
        throw new Error('OpenAI rate limit reached. Please wait and try again.');
      }
      if (error && typeof error.status === 'number' && error.status >= 500) {
        throw new Error('OpenAI speech service is temporarily unavailable. Try again shortly.');
      }
      if (error && /network|fetch|timeout/i.test(String(error.message || ''))) {
        throw new Error('Network error while contacting OpenAI speech service.');
      }
      throw new Error(error?.message || 'OpenAI text-to-speech request failed.');
    }
  }

  window.StudyAI = {
    askOpenAI,
    getApiKey,
    synthesizeSpeech
  };
})();
