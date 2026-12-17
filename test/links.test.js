process.env.NODE_ENV = 'test';
process.env.PUBLIC_BASE_URL = 'https://sho.rt';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../src/app');
const { deviceOf, referrerHost } = require('../src/links');
const { Link } = require('../src/models');
const { startTestDB, clearTestDB, stopTestDB } = require('./testdb');

let app;
before(startTestDB);
after(stopTestDB);
beforeEach(async () => {
  await clearTestDB();
  app = createApp();
});

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
const DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
const shorten = (body) => request(app).post('/api/links').send(body);

test('shortening a URL returns a short link and a manage token', async () => {
  const res = await shorten({ url: 'https://paystack.com/docs/api/' });
  assert.equal(res.status, 201);
  assert.match(res.body.link.slug, /^[0-9a-zA-Z]{7}$/);
  assert.equal(res.body.link.shortUrl, `https://sho.rt/${res.body.link.slug}`);
  assert.match(res.body.manageToken, /^sl_[0-9a-f]{48}$/);
});

test('custom slugs must be valid, free and not reserved', async () => {
  assert.equal((await shorten({ url: 'https://example.com', slug: 'launch-day' })).status, 201);
  assert.equal((await shorten({ url: 'https://example.com', slug: 'launch-day' })).body.error.code, 'slug_taken');
  assert.equal((await shorten({ url: 'https://example.com', slug: 'api' })).body.error.code, 'slug_reserved');
  assert.equal((await shorten({ url: 'https://example.com', slug: 'no spaces!' })).status, 422);
});

test('only http(s) URLs are accepted, and never back to the shortener itself', async () => {
  assert.equal((await shorten({ url: 'javascript:alert(1)' })).status, 422);
  assert.equal((await shorten({ url: 'ftp://files.example.com' })).status, 422);
  const loop = await shorten({ url: 'https://sho.rt/abc1234' });
  assert.equal(loop.status, 422);
  assert.equal(loop.body.error.code, 'loop');
});

test('visiting a short link redirects with 302 and counts the click', async () => {
  const { link } = (await shorten({ url: 'https://example.com/a?b=c' })).body;
  const res = await request(app).get(`/${link.slug}`).set('user-agent', IPHONE);
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, 'https://example.com/a?b=c');
  assert.equal((await Link.findOne({ slug: link.slug })).clicks, 1);
});

test('link previews and bots are redirected but not counted', async () => {
  const { link } = (await shorten({ url: 'https://example.com' })).body;
  const res = await request(app).get(`/${link.slug}`).set('user-agent', 'WhatsApp/2.23.20 A');
  assert.equal(res.status, 302);
  assert.equal((await Link.findOne({ slug: link.slug })).clicks, 0);
});

test('stats break clicks down by day, referrer, device and country, for the owner only', async () => {
  const { link, manageToken } = (await shorten({ url: 'https://example.com' })).body;
  const visit = (ua, referer, country) => {
    const r = request(app).get(`/${link.slug}`).set('user-agent', ua);
    if (referer) r.set('referer', referer);
    if (country) r.set('cf-ipcountry', country);
    return r;
  };
  await visit(IPHONE, 'https://www.twitter.com/some/post', 'NG');
  await visit(IPHONE, 'https://twitter.com/other', 'NG');
  await visit(DESKTOP, 'https://www.linkedin.com/feed', 'GH');
  await visit(DESKTOP, null, 'NG');

  assert.equal((await request(app).get(`/api/links/${link.slug}/stats`)).status, 401);
  assert.equal((await request(app).get(`/api/links/${link.slug}/stats`).set('authorization', 'Bearer sl_wrong')).status, 401);

  const res = await request(app).get(`/api/links/${link.slug}/stats`).set('authorization', `Bearer ${manageToken}`);
  assert.equal(res.status, 200);
  const s = res.body.stats;
  assert.equal(s.totalClicks, 4);
  assert.equal(s.last30Days.length, 30);
  assert.equal(s.last30Days.at(-1).clicks, 4, 'all today');
  assert.deepEqual(s.referrers[0], { referrer: 'twitter.com', clicks: 2 });
  assert.deepEqual(Object.fromEntries(s.devices.map((d) => [d.device, d.clicks])), { mobile: 2, desktop: 2 });
  assert.deepEqual(s.countries[0], { country: 'NG', clicks: 3 });
});

test('expired and deleted links answer 410 Gone', async () => {
  const { link, manageToken } = (await shorten({ url: 'https://example.com', expiresAt: new Date(Date.now() + 60000).toISOString() })).body;
  await Link.updateOne({ slug: link.slug }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await request(app).get(`/${link.slug}`)).status, 410);

  const other = (await shorten({ url: 'https://example.com/2' })).body;
  const del = await request(app).delete(`/api/links/${other.link.slug}`).set('authorization', `Bearer ${other.manageToken}`);
  assert.equal(del.status, 204);
  assert.equal((await request(app).get(`/${other.link.slug}`)).status, 410);
  assert.equal(manageToken.length > 0, true);
});

test('unknown codes are a 404, and every live link has a QR code', async () => {
  assert.equal((await request(app).get('/nope123')).status, 404);
  const { link } = (await shorten({ url: 'https://example.com' })).body;
  const qr = await request(app).get(`/api/links/${link.slug}/qr.png`).buffer(true);
  assert.equal(qr.headers['content-type'], 'image/png');
  assert.ok(qr.body.length > 500);
});

test('device and referrer parsing', () => {
  assert.equal(deviceOf(IPHONE), 'mobile');
  assert.equal(deviceOf('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)'), 'tablet');
  assert.equal(deviceOf(DESKTOP), 'desktop');
  assert.equal(deviceOf('Googlebot/2.1'), 'bot');
  assert.equal(referrerHost('https://www.google.com/search?q=x'), 'google.com');
  assert.equal(referrerHost('not a url'), 'direct');
  assert.equal(referrerHost(undefined), 'direct');
});
