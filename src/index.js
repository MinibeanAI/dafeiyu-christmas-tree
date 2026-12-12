const ID_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ';
const MAX_PAYLOAD_BYTES = 10 * 1024 * 1024;
const SHARE_TTL_SECONDS = 90 * 24 * 60 * 60;

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...extraHeaders
    }
  });
}

function generateShareId(length = 8) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += ID_ALPHABET[bytes[i] % ID_ALPHABET.length];
  }
  return out;
}

function sanitizeSharePayload(parsed) {
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.cards) || parsed.cards.length > 50) {
    return null;
  }
  const theme = parsed.theme === 'day' ? 'day' : 'night';
  const treeStyle = parsed.treeStyle === 'pink' || parsed.treeStyle === 'aurora' ? 'pink' : 'painterly';
  const cards = parsed.cards.map((c) => ({
    sender: typeof c.sender === 'string' ? c.sender.slice(0, 40) : '神秘朋友',
    message: typeof c.message === 'string' ? c.message.slice(0, 280) : '圣诞快乐！',
    aspect: typeof c.aspect === 'string' ? c.aspect : '4:3',
    photo: typeof c.photo === 'string' && c.photo.startsWith('data:image/') ? c.photo : ''
  }));
  return { v: 2, theme, treeStyle, cards };
}

async function handleCreateShare(request, env) {
  if (!env.SHARES) {
    return jsonResponse({ error: 'kv_not_configured' }, 503);
  }
  const rawText = await request.text();
  if (rawText.length > MAX_PAYLOAD_BYTES) {
    return jsonResponse({ error: 'payload_too_large' }, 413);
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return jsonResponse({ error: 'invalid_json' }, 400);
  }
  const clean = sanitizeSharePayload(parsed);
  if (!clean) {
    return jsonResponse({ error: 'invalid_payload' }, 400);
  }

  let id = generateShareId(8);
  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = await env.SHARES.get(id);
    if (!existing) break;
    id = generateShareId(8);
  }

  await env.SHARES.put(id, JSON.stringify(clean), { expirationTtl: SHARE_TTL_SECONDS });
  console.log(JSON.stringify({ event: 'share_created', id, cardCount: clean.cards.length, treeStyle: clean.treeStyle }));
  return jsonResponse({ id }, 201);
}

async function handleGetShare(id, env) {
  if (!env.SHARES) {
    return jsonResponse({ error: 'kv_not_configured' }, 503);
  }
  if (!/^[A-Za-z0-9_-]{6,16}$/.test(id)) {
    return jsonResponse({ error: 'invalid_id' }, 400);
  }
  const value = await env.SHARES.get(id);
  if (!value) {
    return jsonResponse({ error: 'not_found' }, 404);
  }
  return new Response(value, {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=300'
    }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/share' && request.method === 'POST') {
      return handleCreateShare(request, env);
    }

    if (url.pathname.startsWith('/api/share/') && request.method === 'GET') {
      const id = decodeURIComponent(url.pathname.slice('/api/share/'.length));
      return handleGetShare(id, env);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Not Found', { status: 404 });
  }
};
