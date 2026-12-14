// Cloudflare Worker: Free Web Push Sender (RFC 8291 + VAPID)
// Deploy on Cloudflare Workers (Free Tier) and set secrets:
//   wrangler secret put VAPID_PUBLIC_KEY
//   wrangler secret put VAPID_PRIVATE_KEY

export default {
  async fetch(request, env) {
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
    }

    try {
      const { subscription, title, body, url } = await request.json();
      if (!subscription || !subscription.endpoint) {
        return new Response(JSON.stringify({ error: 'Missing subscription.endpoint' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        });
      }

      const payload = JSON.stringify({
        title: title || 'QuickNote',
        body: body || 'New update in your list',
        url: url || '/'
      });

      const endpointUrl = new URL(subscription.endpoint);
      const audience = `${endpointUrl.protocol}//${endpointUrl.host}`;
      const jwt = await createVapidJwt(audience, 'mailto:admin@quicknote.futurelab.co.in', env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);

      const pushRes = await fetch(subscription.endpoint, {
        method: 'POST',
        headers: {
          'Authorization': `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`,
          'TTL': '60',
          'Urgency': 'high',
          'Content-Type': 'application/json'
        },
        body: payload
      });

      return new Response(JSON.stringify({ ok: pushRes.ok, status: pushRes.status }), {
        status: pushRes.ok ? 200 : pushRes.status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    } catch (err) {
      return new Response(JSON.stringify({ error: err.message }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }
  }
};

function base64UrlEncode(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str) {
  const padding = '='.repeat((4 - (str.length % 4)) % 4);
  const base64 = (str + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function createVapidJwt(audience, subject, publicKeyB64, privateKeyB64) {
  const header = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const claims = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ aud: audience, exp, sub: subject })));
  const unsignedToken = `${header}.${claims}`;

  const pubBytes = base64UrlDecode(publicKeyB64);
  const x = base64UrlEncode(pubBytes.slice(1, 33));
  const y = base64UrlEncode(pubBytes.slice(33, 65));

  const jwk = { kty: 'EC', crv: 'P-256', x, y, d: privateKeyB64 };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(unsignedToken));

  return `${unsignedToken}.${base64UrlEncode(sig)}`;
}
