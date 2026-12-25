const router = require('express').Router({ mergeParams: true });
const { Schema, model } = require('mongoose');
const Booking = require('../models/Booking');
const bookingPayable = require('../bookingPayable');

// The unique _id reserves one delivery attempt per saved revision across server instances.
const Attempt = model('BookingMessage', new Schema({
  _id: String, messageId: String, consentConfirmedAt: Date,
}, { timestamps: true }));

function configured() {
  const env = process.env;
  return Boolean(env.WHATSAPP_ACCESS_TOKEN && /^\d+$/.test(env.WHATSAPP_PHONE_NUMBER_ID || '') &&
    /^v\d+\.\d+$/.test(env.WHATSAPP_GRAPH_VERSION || '') && env.WHATSAPP_TEMPLATE_NAME && env.WHATSAPP_TEMPLATE_LANGUAGE);
}

router.get('/', (req, res) => res.json({ configured: configured() }));

router.post('/', async (req, res, next) => {
  try {
    if (!configured()) return res.status(503).json({ error: 'WhatsApp Business setup is incomplete.' });
    if (req.body?.consent !== true) return res.status(400).json({ error: 'Confirm client consent first.' });
    const b = await Booking.findById(req.params.id);
    if (!b) return res.status(404).json({ error: 'Booking not found.' });
    if (!['confirmed', 'paid'].includes(b.status) || !b.updatedAt || req.body.revision !== b.updatedAt.toISOString()) {
      return res.status(409).json({ error: 'Refresh the booking and review its current status before sending.' });
    }
    const phone = b.phone.replace(/[\s()-]/g, '').replace(/^\+?91(?=\d{10}$)/, '');
    if (!/^\d{10}$/.test(phone)) return res.status(400).json({ error: 'Check the client mobile number.' });
    const total = bookingPayable(b);
    const paid = b.payments.reduce((sum, p) => sum + Math.round(p.amount * 100), 0);
    const money = n => '₹' + (n / 100).toLocaleString('en-IN');
    const [year, month, day] = b.date.split('-');
    const date = Number(day) + ' ' + 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[Number(month) - 1] + ' ' + year;
    const parameters = [b.client, b.venue, b.eventName, date, b.slot === 'morning' ? 'Morning' : 'Evening',
      b.guestCount, money(total), money(paid), money(Math.max(0, total - paid))]
      .map(value => ({ type: 'text', text: String(value).trim().replace(/\s+/g, ' ') }));
    const key = b.id + ':' + b.updatedAt.getTime();
    try {
      await Attempt.create({ _id: key, consentConfirmedAt: new Date() });
    } catch (error) {
      if (error.code !== 11000) throw error;
      const prior = await Attempt.findById(key);
      if (prior?.messageId) return res.json({ accepted: true, previous: true });
      return res.status(409).json({ error: 'Already submitted. Check WhatsApp Manager before sending again.' });
    }
    const env = process.env;
    try {
      const response = await fetch(`https://graph.facebook.com/${env.WHATSAPP_GRAPH_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
        method: 'POST', signal: AbortSignal.timeout(20000), redirect: 'error',
        headers: { Authorization: 'Bearer ' + env.WHATSAPP_ACCESS_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp', to: '91' + phone, type: 'template',
          template: { name: env.WHATSAPP_TEMPLATE_NAME, language: { code: env.WHATSAPP_TEMPLATE_LANGUAGE },
            components: [{ type: 'body', parameters }] },
        }),
      });
      const data = await response.json();
      if (response.status >= 400 && response.status < 500 && data.error) {
        await Attempt.deleteOne({ _id: key });
        return res.status(422).json({ error: 'Meta rejected the message. Check the number, template and WhatsApp settings.' });
      }
      const messageId = data.messages?.[0]?.id;
      if (!response.ok || !messageId) throw new Error('Unconfirmed');
      await Attempt.updateOne({ _id: key }, { messageId });
      return res.json({ accepted: true });
    } catch {
      return res.status(502).json({ error: 'Message status unknown. Check WhatsApp Manager before sending again.' });
    }
  } catch (error) { next(error); }
});

module.exports = router;
