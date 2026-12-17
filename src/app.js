const express = require('express');
const { httpLogger } = require('./logger');
const helmet = require('helmet');
const cors = require('cors');
const QRCode = require('qrcode');
const { rateLimit } = require('express-rate-limit');
const { z } = require('zod');
const config = require('./config');
const { Link } = require('./models');
const links = require('./links');
const { sha256, safeEqual } = require('./crypto');
const { validate, notFoundHandler, errorHandler } = require('./middleware');
const { notFound, unauthorized, HttpError } = require('./errors');

const createSchema = z.object({
  url: z.url({ protocol: /^https?$/, error: 'Enter a full http(s) URL, like https://example.com/page' }).max(2048),
  slug: z
    .string()
    .regex(/^[A-Za-z0-9_-]{3,32}$/, 'Use 3 to 32 letters, numbers, - or _')
    .optional(),
  expiresAt: z.iso.datetime().refine((d) => new Date(d) > new Date(), 'Must be in the future').optional(),
});

const publicLink = (link) => ({
  slug: link.slug,
  shortUrl: `${config.publicBaseUrl}/${link.slug}`,
  url: link.url,
  clicks: link.clicks,
  expiresAt: link.expiresAt,
  createdAt: link.createdAt,
});

/** The manage token from link creation: Authorization: Bearer sl_... */
async function ownLink(req) {
  const link = await Link.findOne({ slug: req.params.slug });
  if (!link) throw notFound('No link with that code.');
  const token = String(req.get('authorization') || '').replace(/^Bearer /, '');
  if (!token || !safeEqual(sha256(token), link.tokenHash)) throw unauthorized('Send the manage token you got when you created this link.');
  return link;
}

function createApp() {
  const app = express();
  app.use(httpLogger);
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors());
  app.use(express.json({ limit: '10kb' }));

  app.get('/health', (req, res) => res.json({ ok: true }));

  app.post(
    '/api/links',
    rateLimit({ windowMs: 60 * 60 * 1000, limit: config.createLimitPerHour, standardHeaders: 'draft-7', legacyHeaders: false }),
    validate(createSchema),
    async (req, res) => {
      const { link, token } = await links.createLink(req.body);
      res.status(201).json({ link: publicLink(link), manageToken: token, note: 'Keep the manage token: you need it for stats, the QR code and deleting the link.' });
    }
  );

  app.get('/api/links/:slug', async (req, res) => {
    res.json({ link: publicLink(await ownLink(req)) });
  });

  app.get('/api/links/:slug/stats', async (req, res) => {
    const link = await ownLink(req);
    res.json({ link: publicLink(link), stats: await links.stats(link) });
  });

  app.get('/api/links/:slug/qr.png', async (req, res) => {
    const link = await Link.findOne({ slug: req.params.slug, disabledAt: null });
    if (!link) throw notFound('No link with that code.');
    const png = await QRCode.toBuffer(`${config.publicBaseUrl}/${link.slug}`, { width: 512, margin: 2 });
    res.type('png').send(png);
  });

  app.delete('/api/links/:slug', async (req, res) => {
    const link = await ownLink(req);
    link.disabledAt = new Date();
    await link.save();
    res.status(204).end();
  });

  // The redirect itself. 302 (not 301) so browsers don't cache it and every click is counted.
  app.get('/:slug', async (req, res) => {
    const link = await Link.findOne({ slug: req.params.slug });
    if (!link) throw notFound('This short link does not exist.');
    if (link.disabledAt || (link.expiresAt && link.expiresAt < new Date())) {
      throw new HttpError(410, 'gone', 'This short link has expired or was removed.');
    }
    await links.recordClick(link, req).catch(() => {}); // never block a redirect on analytics
    res.set('Cache-Control', 'private, max-age=0').redirect(302, link.url);
  });

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
