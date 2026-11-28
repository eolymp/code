const http = require('http');

const SPACE = 'https://api.eolymp.com/spaces/00000000-0000-0000-0000-000000000000';

class Rejected extends Error {}

function listen(pages) {
  let server;
  let expected;
  const code = new Promise((resolve, reject) => {
    server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname !== '/callback' || !expected || url.searchParams.get('state') !== expected) {
        res.writeHead(404).end();
        return;
      }
      const granted = url.searchParams.get('code');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' }).end(granted ? pages.done : pages.failed);
      if (granted) resolve(granted);
      else reject(new Rejected(url.searchParams.get('error_description') || url.searchParams.get('error') || 'no code'));
    });
    server.on('error', reject);
  });
  code.catch(() => {});
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({
      redirect: `http://127.0.0.1:${server.address().port}/callback`,
      expect: (state) => {
        expected = state;
        return code;
      },
      close: () => server.close(),
    }));
  });
}

async function call(path, init) {
  const res = await fetch(`${SPACE}/${path}`, { method: 'POST', ...init });
  const body = await res.json().catch(() => ({}));
  if (res.ok) return body;
  if (res.status === 400 || res.status === 412) throw new Rejected(body.message || `HTTP ${res.status}`);
  throw new Error(body.message || `HTTP ${res.status}`);
}

const json = (body) => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const form = (fields) => ({ body: new URLSearchParams(fields) });

function session(body, refresh) {
  return {
    access: body.access_token || body.accessToken,
    refresh: body.refresh_token || body.refreshToken || refresh,
    expires: Date.now() + Number(body.expires_in || body.expiresIn || 0) * 1000,
  };
}

async function signIn({ open, pages, lang, cancelled }) {
  const local = await listen(pages);
  try {
    const { redirectUri } = await call('sso:request', json({ redirectUri: local.redirect }));
    const login = new URL(redirectUri);
    login.searchParams.set('lang', lang);
    const state = login.searchParams.get('state');
    const answer = local.expect(state);
    if (!await open(login.toString())) return undefined;
    const code = await Promise.race([answer, cancelled]);
    if (!code) return undefined;
    return session(await call('sso:exchange', json({ code, state })));
  } finally {
    local.close();
  }
}

async function refresh(kept) {
  if (!kept.refresh) throw new Rejected('session expired');
  return session(await call('oauth2/token', form({ grant_type: 'refresh_token', refresh_token: kept.refresh })), kept.refresh);
}

async function revoke(kept) {
  await call('oauth2/revoke', form({ token: kept.refresh || kept.access }));
}

async function userinfo(access) {
  const res = await fetch(`${SPACE}/oauth2/userinfo`, { headers: { Authorization: `Bearer ${access}` } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

module.exports = { Rejected, listen, signIn, refresh, revoke, userinfo };
