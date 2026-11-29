// Vercel serverless function: forwards chat requests to the Gemini API so the key stays on the server.
// Set GEMINI_API_KEY (and optionally GEMINI_MODEL) in the Vercel project's environment variables.
const BASE = 'https://generativelanguage.googleapis.com/v1beta';

module.exports = async (req, res) => {
  const key = process.env.GEMINI_API_KEY;
  const defaultModel = process.env.GEMINI_MODEL || 'gemini-3.5-flash';
  try {
    if (req.method === 'GET') {
      if (req.query && req.query.list) {
        if (!key) return res.status(200).json({ models: [] });
        const r = await fetch(`${BASE}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } });
        return res.status(r.status).json(await r.json());
      }
      return res.status(200).json({ configured: !!key, model: defaultModel });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!key) return res.status(500).json({ error: 'GEMINI_API_KEY is not set on the server.' });
    const payload = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const model = String(payload.model || defaultModel).replace(/[^a-zA-Z0-9.\-_]/g, '');
    const r = await fetch(`${BASE}/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(payload.body || {}),
    });
    const text = await r.text();
    res.status(r.status).setHeader('Content-Type', 'application/json');
    return res.send(text);
  } catch (e) {
    return res.status(500).json({ error: String(e && e.message ? e.message : e) });
  }
};
