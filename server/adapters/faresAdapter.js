const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../config');
const { matchStation } = require('./stationsAdapter');

const FARES_FILE = path.join(DATA_DIR, 'fares.json');
let cachedFares = null;

function loadFaresData() {
  if (!cachedFares) {
    cachedFares = JSON.parse(fs.readFileSync(FARES_FILE, 'utf8'));
  }
  return cachedFares;
}

function getFareMeta() {
  return loadFaresData()._meta;
}

function calculateFare(fromInput, toInput, { passengers = 1, ticketType = 'single', isStudent = false } = {}) {
  const fromStation = typeof fromInput === 'object' ? fromInput : matchStation(fromInput);
  const toStation = typeof toInput === 'object' ? toInput : matchStation(toInput);
  if (!fromStation || !toStation) {
    return null;
  }

  const faresData = loadFaresData();
  const pax = Math.max(1, Math.min(20, Number(passengers) || 1));
  const normalizedType = String(ticketType || 'single').toLowerCase() === 'return' ? 'return' : 'single';

  let baseSingle = 10;
  let distanceKm = Math.abs((fromStation.distance_km || 0) - (toStation.distance_km || 0));

  if (fromStation.id === toStation.id) {
    baseSingle = 10;
    distanceKm = 0;
  } else {
    const pairKey = `${fromStation.id}__${toStation.id}`;
    if (faresData.pair_overrides && faresData.pair_overrides[pairKey]) {
      baseSingle = faresData.pair_overrides[pairKey];
    } else {
      // Cross-line fallback distance when stations are on different branches
      if (distanceKm < 1) distanceKm = 5;
      const slab = faresData.distance_slabs.find((s) => distanceKm <= s.max_km) ||
        faresData.distance_slabs[faresData.distance_slabs.length - 1];
      baseSingle = slab.single_fare;
    }
  }

  const perPassengerBase = normalizedType === 'return'
    ? Math.round(baseSingle * (faresData.return_multiplier || 1.85))
    : baseSingle;

  const studentDiscountPct = isStudent ? (faresData.discounts?.student_percent || 30) : 0;
  const perPassengerFinal = Math.round(perPassengerBase * (1 - studentDiscountPct / 100));
  const totalFare = perPassengerFinal * pax;

  return {
    isDemoData: true,
    currency: faresData.currency || 'INR',
    from: fromStation,
    to: toStation,
    distanceKm: Number(distanceKm.toFixed(1)),
    ticketType: normalizedType,
    passengers: pax,
    isStudent: Boolean(isStudent),
    studentDiscountPct,
    baseSingleFare: baseSingle,
    perPassengerFare: perPassengerFinal,
    totalFare,
    todoNotice: faresData._meta.todo
  };
}

function advisePasses({ from, to, daysPerWeek = 5, tripsPerDay = 2, isStudent = false } = {}) {
  const faresData = loadFaresData();
  const fareCalc = calculateFare(from, to, { passengers: 1, ticketType: 'single', isStudent: false });
  if (!fareCalc) return null;

  const days = Math.max(1, Math.min(7, Number(daysPerWeek) || 5));
  const trips = Math.max(1, Math.min(6, Number(tripsPerDay) || 2));
  const studentPct = isStudent ? (faresData.discounts?.student_percent || 30) : 0;

  const monthlyTrips = Math.round(days * 4.3 * trips);
  const singleUnit = Math.round(fareCalc.baseSingleFare * (1 - studentPct / 100));
  const monthlySingleCost = singleUnit * monthlyTrips;

  const dailyPassUnit = faresData.passes.daily_pass.price;
  const monthlyDailyPassCost = Math.round(dailyPassUnit * days * 4.3);

  const monthlyPassBase = faresData.passes.monthly_pass.price;
  const monthlyPassCost = Math.round(monthlyPassBase * (1 - studentPct / 100));

  const options = [
    {
      id: 'single',
      label: isStudent ? 'Single Tickets (Student Discount)' : 'Single Tickets',
      monthlyCost: monthlySingleCost,
      unitPrice: singleUnit,
      details: `${monthlyTrips} trips/month × ₹${singleUnit}`
    },
    {
      id: 'daily_pass',
      label: faresData.passes.daily_pass.name,
      monthlyCost: monthlyDailyPassCost,
      unitPrice: dailyPassUnit,
      details: `${Math.round(days * 4.3)} commute days/month × ₹${dailyPassUnit}/day`
    },
    {
      id: 'monthly_pass',
      label: isStudent ? `${faresData.passes.monthly_pass.name} (Student Discount)` : faresData.passes.monthly_pass.name,
      monthlyCost: monthlyPassCost,
      unitPrice: monthlyPassCost,
      details: isStudent ? `₹${monthlyPassBase} minus ${studentPct}% student discount` : 'Unlimited rides for 30 days'
    }
  ].sort((a, b) => a.monthlyCost - b.monthlyCost);

  return {
    isDemoData: true,
    from: fareCalc.from.name,
    to: fareCalc.to.name,
    daysPerWeek: days,
    tripsPerDay: trips,
    monthlyTrips,
    isStudent: Boolean(isStudent),
    studentDiscountPct: studentPct,
    baseSingleFare: fareCalc.baseSingleFare,
    options,
    cheapest: options[0],
    savingsVsSingle: Math.max(0, monthlySingleCost - options[0].monthlyCost),
    todoNotice: faresData._meta.todo
  };
}

module.exports = {
  loadFaresData,
  getFareMeta,
  calculateFare,
  advisePasses
};
