const crypto = require('crypto');
const QRCode = require('qrcode');
const { db } = require('../db');
const { calculateFare } = require('./faresAdapter');

function mapTicketRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    isDemoTicket: true,
    watermark: 'SIMULATION - NOT VALID AT AFC GATES',
    from: row.from_station,
    to: row.to_station,
    passengers: row.passengers,
    ticketType: row.ticket_type,
    totalFare: row.total_fare,
    currency: 'INR',
    isStudent: Boolean(row.is_student),
    issuedAt: row.issued_at,
    validUntil: row.valid_until,
    paymentMethod: row.payment_method,
    qrDataUrl: row.qr_data_url
  };
}

async function createDemoTicket({ from, to, passengers = 1, ticketType = 'single', isStudent = false }) {
  const fareCalc = calculateFare(from, to, { passengers, ticketType, isStudent });
  if (!fareCalc) {
    return null;
  }

  const now = new Date();
  const validHours = fareCalc.ticketType === 'return' ? 24 : 4;
  const validUntil = new Date(now.getTime() + validHours * 60 * 60 * 1000);
  const ticketId = `MM-SIM-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  const qrPayload = JSON.stringify({
    simulation: true,
    notice: 'SIMULATION - NOT VALID AT AFC GATES',
    id: ticketId,
    from: fareCalc.from.id,
    to: fareCalc.to.id,
    pax: fareCalc.passengers,
    type: fareCalc.ticketType,
    fareINR: fareCalc.totalFare,
    issuedAt: now.toISOString(),
    validUntil: validUntil.toISOString()
  });

  const qrDataUrl = await QRCode.toDataURL(qrPayload, {
    width: 240,
    margin: 2,
    color: {
      dark: '#0f172a',
      light: '#ffffff'
    }
  });

  const paymentMethod = 'Simulated UPI (Requires MahaMetro/NPCI API for live settlement)';

  db.prepare(`
    INSERT INTO tickets
    (id, from_station, to_station, passengers, ticket_type, total_fare, is_student, issued_at, valid_until, qr_data_url, payment_method)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    ticketId,
    fareCalc.from.name,
    fareCalc.to.name,
    fareCalc.passengers,
    fareCalc.ticketType,
    fareCalc.totalFare,
    isStudent ? 1 : 0,
    now.toISOString(),
    validUntil.toISOString(),
    qrDataUrl,
    paymentMethod
  );

  return mapTicketRow(db.prepare('SELECT * FROM tickets WHERE id = ?').get(ticketId));
}

function listRecentTickets(limit = 20) {
  return db
    .prepare('SELECT * FROM tickets ORDER BY issued_at DESC LIMIT ?')
    .all(limit)
    .map(mapTicketRow);
}

module.exports = {
  createDemoTicket,
  listRecentTickets
};
