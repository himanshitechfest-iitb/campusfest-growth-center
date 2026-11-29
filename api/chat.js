// Vercel serverless function: forwards chat requests to the model provider so the API key stays on the server.
// Set ONE of these in the Vercel project's environment variables:
//   GROQ_API_KEY   (optional GROQ_MODEL, default openai/gpt-oss-120b)
//   GEMINI_API_KEY (optional GEMINI_MODEL, default gemini-3.5-flash)
// If both are set, Groq is used unless LLM_PROVIDER=gemini.
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
const GROQ = 'https://api.groq.com/openai/v1/chat/completions';

function serverProvider() {
  const want = (process.env.LLM_PROVIDER || '').toLowerCase();
  if (want === 'gemini' && process.env.GEMINI_API_KEY) return 'gemini';
  if (want === 'groq' && process.env.GROQ_API_KEY) return 'groq';
  if (process.env.GROQ_API_KEY) return 'groq';
  if (process.env.GEMINI_API_KEY) return 'gemini';
  return null;
}

module.exports = async (req, res) => {
  const provider = serverProvider();
  const defaults = { groq: process.env.GROQ_MODEL || 'openai/gpt-oss-120b', gemini: process.env.GEMINI_MODEL || 'gemini-3.5-flash' };
  try {
    if (req.method === 'GET') {
      if (req.query && req.query.list) {
        if (provider !== 'gemini') return res.status(200).json({ models: [] });
        const r = await fetch(`${GEMINI}/models?pageSize=200`, { headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY } });
        return res.status(r.status).json(await r.json());
      }
      return res.status(200).json({ configured: !!provider, provider: provider || 'gemini', model: provider ? defaults[provider] : '' });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!provider) return res.status(500).json({ error: 'No API key is set on the server. Add GROQ_API_KEY or GEMINI_API_KEY and redeploy.' });
    const payload = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const model = String(payload.model || defaults[provider]).replace(/[^a-zA-Z0-9.\-_\/:]/g, '');
    let r;
    if (provider === 'groq') {
      const body = Object.assign({}, payload.body || {}, { model });
      r = await fetch(GROQ, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.GROQ_API_KEY }, body: JSON.stringify(body) });
    } else {
      r = await fetch(`${GEMINI}/models/${model}:generateContent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY }, body: JSON.stringify(payload.body || {}) });
    }
    const retry = r.headers.get('retry-after'); if (retry) res.setHeader('retry-after', retry);
    res.status(r.status).setHeader('Content-Type', 'application/json');
    return res.send(await r.text());
  } catch (e) {
    return res.status(500).json({ error: String(e && e.message ? e.message : e) });
  }
};
