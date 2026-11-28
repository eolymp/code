const assert = require('node:assert/strict');
const { test } = require('node:test');
const oauth = require('../../ext/eolymp/oauth');

test('the sign-in callback takes the code only with its own state', async () => {
  const local = await oauth.listen({ done: 'done', failed: 'failed' });
  try {
    assert.equal((await fetch(`${local.redirect}?code=early&state=expected`)).status, 404);
    const code = local.expect('expected');
    assert.equal((await fetch(`${local.redirect}?code=stolen&state=other`)).status, 404);
    const res = await fetch(`${local.redirect}?code=granted&state=expected`);
    assert.equal(await res.text(), 'done');
    assert.equal(await code, 'granted');
  } finally {
    local.close();
  }
});

test('a refused sign-in is reported', async () => {
  const local = await oauth.listen({ done: 'done', failed: 'failed' });
  try {
    const code = local.expect('expected');
    assert.equal(await (await fetch(`${local.redirect}?error=access_denied&state=expected`)).text(), 'failed');
    await assert.rejects(code, oauth.Rejected);
  } finally {
    local.close();
  }
});
