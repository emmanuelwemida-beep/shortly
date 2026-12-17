const mongoose = require('mongoose');

const { Schema, model } = mongoose;

const Link = model(
  'Link',
  new Schema(
    {
      slug: { type: String, required: true, unique: true },
      url: { type: String, required: true },
      // The manage token is shown once; only its hash is kept.
      tokenHash: { type: String, required: true },
      clicks: { type: Number, default: 0 },
      expiresAt: { type: Date, default: null },
      disabledAt: { type: Date, default: null },
    },
    { timestamps: true }
  )
);

// One document per click, with the fields analytics group by stored up front
// (day, referrer host, device, country), so reports are simple group-bys.
const clickSchema = new Schema({
  link: { type: Schema.Types.ObjectId, ref: 'Link', required: true },
  day: { type: String, required: true }, // YYYY-MM-DD (UTC)
  referrer: { type: String, default: 'direct' },
  device: { type: String, enum: ['mobile', 'tablet', 'desktop'], required: true },
  country: { type: String, default: 'unknown' },
  at: { type: Date, default: Date.now },
});
clickSchema.index({ link: 1, day: 1 });
const Click = model('Click', clickSchema);

module.exports = { Link, Click };
