const crypto = require('crypto');
const config = require('./config');
const { Link, Click } = require('./models');
const { sha256 } = require('./crypto');
const { HttpError, conflict } = require('./errors');

const BASE62 = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const RESERVED = new Set(['api', 'health', 'admin', 'login', 'static', 'assets', 'favicon.ico', 'robots.txt']);

const randomSlug = (length = 7) => Array.from(crypto.randomBytes(length), (b) => BASE62[b % 62]).join('');

function checkTarget(url) {
  const target = new URL(url);
  const own = new URL(config.publicBaseUrl);
  if (target.host === own.host) throw new HttpError(422, 'loop', 'A short link cannot point back to this shortener.');
}

async function createLink({ url, slug, expiresAt }) {
  checkTarget(url);
  if (slug && RESERVED.has(slug.toLowerCase())) throw conflict('slug_reserved', `"${slug}" is reserved. Pick another.`);
  const token = `sl_${crypto.randomBytes(24).toString('hex')}`;
  const base = { url, tokenHash: sha256(token), expiresAt: expiresAt ? new Date(expiresAt) : null };

  if (slug) {
    try {
      return { link: await Link.create({ ...base, slug }), token };
    } catch (err) {
      if (err.code === 11000) throw conflict('slug_taken', `"${slug}" is already taken.`);
      throw err;
    }
  }
  // Random slugs: 62^7 ≈ 3.5 trillion, but retry anyway in the rare case of a collision.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return { link: await Link.create({ ...base, slug: randomSlug() }), token };
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
  }
  throw new HttpError(503, 'slug_space_busy', 'Could not find a free short code. Try again.');
}

function deviceOf(userAgent = '') {
  if (/bot|crawler|spider|preview|facebookexternalhit|slackbot|whatsapp/i.test(userAgent)) return 'bot';
  if (/ipad|tablet/i.test(userAgent)) return 'tablet';
  if (/mobi|android|iphone/i.test(userAgent)) return 'mobile';
  return 'desktop';
}

function referrerHost(referrer) {
  try {
    return referrer ? new URL(referrer).host.replace(/^www\./, '') : 'direct';
  } catch {
    return 'direct';
  }
}

/** Records a click. Link previews and bots follow the redirect but aren't counted. */
async function recordClick(link, req) {
  const device = deviceOf(req.get('user-agent'));
  if (device === 'bot') return false;
  const country = (req.get('cf-ipcountry') || req.get('x-vercel-ip-country') || 'unknown').toUpperCase();
  await Promise.all([
    Click.create({ link: link._id, day: new Date().toISOString().slice(0, 10), referrer: referrerHost(req.get('referer')), device, country }),
    Link.updateOne({ _id: link._id }, { $inc: { clicks: 1 } }),
  ]);
  return true;
}

async function groupCount(linkId, field, limit = 10) {
  const rows = await Click.aggregate([{ $match: { link: linkId } }, { $group: { _id: `$${field}`, clicks: { $sum: 1 } } }, { $sort: { clicks: -1 } }, { $limit: limit }]);
  return rows.map((r) => ({ [field]: r._id, clicks: r.clicks }));
}

async function stats(link, days = 30) {
  const since = new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10);
  const daily = await Click.aggregate([{ $match: { link: link._id, day: { $gte: since } } }, { $group: { _id: '$day', clicks: { $sum: 1 } } }]);
  const byDay = new Map(daily.map((d) => [d._id, d.clicks]));
  const series = Array.from({ length: days }, (_, i) => {
    const day = new Date(Date.now() - (days - 1 - i) * 86400000).toISOString().slice(0, 10);
    return { day, clicks: byDay.get(day) || 0 };
  });
  const [referrers, devices, countries] = await Promise.all([groupCount(link._id, 'referrer'), groupCount(link._id, 'device'), groupCount(link._id, 'country')]);
  return { totalClicks: link.clicks, last30Days: series, referrers, devices, countries };
}

module.exports = { createLink, recordClick, stats, deviceOf, referrerHost, randomSlug };
