const { GOOGLE_MAPS_API_KEY } = require('../config');
const mapsService = require('../services/maps');
const stationsAdapter = require('./stationsAdapter');
const faresAdapter = require('./faresAdapter');
const pmpmlAdapter = require('./pmpmlAdapter');

function getCurrentIstHHMM() {
  const now = new Date();
  const ist = new Date(now.getTime() + 330 * 60 * 1000);
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mm = String(ist.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function parseMinutes(hhmm) {
  const [h, m] = String(hhmm || '12:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

async function resolvePlace(input, fallbackLat, fallbackLng) {
  if (Number.isFinite(Number(fallbackLat)) && Number.isFinite(Number(fallbackLng)) && !input) {
    const nearest = stationsAdapter.findNearestStations(fallbackLat, fallbackLng, 1)[0];
    return {
      label: 'Your GPS Location',
      lat: Number(fallbackLat),
      lng: Number(fallbackLng),
      nearestMetro: nearest?.station || null,
      nearestMetroKm: nearest?.distanceKm ?? 99,
      walkToMetroMin: nearest?.walkMinutes || 5,
      isMetroStation: false
    };
  }

  // 1. Exact/fuzzy match against Pune Metro stations first (avoid matching generic short substrings unless strong)
  const metro = stationsAdapter.matchStation(input);
  if (metro) {
    return {
      label: metro.name,
      lat: metro.lat,
      lng: metro.lng,
      nearestMetro: metro,
      nearestMetroKm: 0,
      walkToMetroMin: 0,
      isMetroStation: true
    };
  }

  // 2. Try Google Maps Places API (New) Text Search for ANY address, landmark, city, or area anywhere!
  if (GOOGLE_MAPS_API_KEY && input) {
    try {
      const place = await mapsService.searchPlaceByText(input);
      if (place && Number.isFinite(place.lat) && Number.isFinite(place.lng)) {
        const nearest = stationsAdapter.findNearestStations(place.lat, place.lng, 1)[0];
        return {
          label: place.name,
          address: place.address,
          lat: place.lat,
          lng: place.lng,
          nearestMetro: nearest?.station || null,
          nearestMetroKm: nearest?.distanceKm ?? 99,
          walkToMetroMin: nearest?.walkMinutes || 10,
          isMetroStation: false
        };
      }
    } catch (err) {
      console.warn('Google Places text resolve fallback:', err.message);
    }
  }

  // 3. Fallback to PMPML GTFS bus stop search
  const busStop = pmpmlAdapter.findBusStopByName(input);
  if (busStop) {
    const nearest = stationsAdapter.findNearestStations(busStop.lat, busStop.lng, 1)[0];
    return {
      label: busStop.stopName,
      lat: busStop.lat,
      lng: busStop.lng,
      nearestMetro: nearest?.station || null,
      nearestMetroKm: nearest?.distanceKm ?? 99,
      walkToMetroMin: nearest?.walkMinutes || 6,
      isMetroStation: false
    };
  }

  return null;
}

/**
 * Calculates fares, travel durations, and time-based availability across:
 * Pune Metro, PMPML Bus (real GTFS), Auto-Rickshaw, and Cab, then ranks journey plans.
 */
async function planMultimodalJourney({
  from = '',
  to = '',
  fromLat = null,
  fromLng = null,
  toLat = null,
  toLng = null,
  departureTime = ''
} = {}) {
  const timeHHMM = /^\d{2}:\d{2}$/.test(String(departureTime || '').trim())
    ? String(departureTime).trim()
    : getCurrentIstHHMM();
  const minsOfDay = parseMinutes(timeHHMM);

  const origin = await resolvePlace(from, fromLat, fromLng);
  const dest = await resolvePlace(to, toLat, toLng);

  if (!origin || !dest) {
    return { error: 'Could not find origin or destination location. Try a specific landmark, area, or station name.' };
  }

  const straightKm = pmpmlAdapter.haversineKm(origin.lat, origin.lng, dest.lat, dest.lng);
  let roadKm = Number((straightKm * 1.28).toFixed(2));
  let roadDriveMin = Math.max(5, Math.round((roadKm / 23) * 60));
  let distanceSource = 'haversine-road-estimate';

  if (GOOGLE_MAPS_API_KEY) {
    try {
      const route = await mapsService.computeRoute(origin.lat, origin.lng, dest.lat, dest.lng, 'DRIVE');
      if (route) {
        roadKm = route.distanceKm;
        roadDriveMin = route.durationMin;
        distanceSource = route.source;
      }
    } catch (err) {
      console.warn('Multimodal Google Routes fallback:', err.message);
    }
  }

  const isNight = minsOfDay < 5 * 60; // 00:00 - 04:59
  const isLateNight = minsOfDay >= 22 * 60 + 30 || minsOfDay < 6 * 60;
  const isPeak = (minsOfDay >= 8 * 60 + 30 && minsOfDay <= 11 * 60) ||
                 (minsOfDay >= 17 * 60 + 30 && minsOfDay <= 20 * 60 + 30);

  // 1. PUNE METRO (operating 06:00 - 22:30, only practical when both endpoints are within 12 km of Pune Metro)
  const metroFrom = origin.nearestMetro;
  const metroTo = dest.nearestMetro;
  const withinMetroArea = (origin.nearestMetroKm ?? 0) <= 12 && (dest.nearestMetroKm ?? 0) <= 12;
  const metroFareCalc = metroFrom && metroTo
    ? faresAdapter.calculateFare(metroFrom, metroTo, { passengers: 1, ticketType: 'single' })
    : null;
  const metroOpen = minsOfDay >= 6 * 60 && minsOfDay <= 22 * 60 + 30;
  const metroWaitMin = isPeak ? 6 : 10;
  const metroRideMin = metroFareCalc ? Math.max(5, Math.round((metroFareCalc.distanceKm / 34) * 60)) : 18;
  // If > 1.5 km from station, assume short auto/feeder connector at ~20 km/h instead of long walk
  const originAccessMin = origin.nearestMetroKm > 1.5 ? Math.max(5, Math.round((origin.nearestMetroKm / 20) * 60) + 3) : origin.walkToMetroMin;
  const destAccessMin = dest.nearestMetroKm > 1.5 ? Math.max(5, Math.round((dest.nearestMetroKm / 20) * 60) + 3) : dest.walkToMetroMin;
  const metroAccessMin = originAccessMin + destAccessMin;
  const metroTotalMin = metroWaitMin + metroRideMin + metroAccessMin;
  const metroAvailable = Boolean(metroOpen && withinMetroArea && metroFrom && metroTo && metroFrom.id !== metroTo.id);

  const metroMode = {
    mode: 'Pune Metro',
    id: 'metro',
    available: metroAvailable,
    availabilityNote: !metroOpen
      ? `Closed at ${timeHHMM} (Pune Metro operates 06:00–22:30)`
      : !withinMetroArea
        ? `Outside Pune Metro coverage (nearest stations are ${origin.nearestMetroKm} km / ${dest.nearestMetroKm} km away)`
        : metroFrom?.id === metroTo?.id
          ? 'Origin and destination share the same nearest station; road transport is better.'
          : `Running every ~${metroWaitMin} min (${metroFrom.name} → ${metroTo.name})`,
    fareInr: metroFareCalc ? metroFareCalc.totalFare : 0,
    fareNote: metroFareCalc ? `Published distance slab (~${metroFareCalc.distanceKm} km)` : 'N/A',
    rideMin: metroRideMin,
    waitMin: metroWaitMin,
    accessWalkMin: metroAccessMin,
    totalMin: metroTotalMin,
    distanceKm: metroFareCalc ? metroFareCalc.distanceKm : roadKm
  };

  // 2. PMPML BUS (Real GTFS croyla/pmpml-gtfs)
  const gtfsBus = pmpmlAdapter.findDirectBusTrips({
    fromLat: origin.lat,
    fromLng: origin.lng,
    toLat: dest.lat,
    toLng: dest.lng,
    timeHHMM
  });
  const busFareInr = pmpmlAdapter.getBusFareInr(roadKm);
  const busNext = gtfsBus.nextBus;
  const busMode = {
    mode: 'PMPML Bus (GTFS)',
    id: 'bus',
    available: gtfsBus.available,
    availabilityNote: gtfsBus.available
      ? `Route ${busNext.routeShortName} (${busNext.fromStopName} → ${busNext.toStopName}) departs ${busNext.departureTime} (in ${busNext.waitMin} min)`
      : gtfsBus.reason,
    fareInr: busFareInr,
    fareNote: `PMPML standard slab estimate (~${roadKm} km)`,
    rideMin: busNext ? busNext.rideMin : Math.max(10, Math.round(roadDriveMin * 1.35)),
    waitMin: busNext ? busNext.waitMin : 0,
    totalMin: busNext ? busNext.waitMin + busNext.rideMin : Math.max(15, Math.round(roadDriveMin * 1.35)),
    distanceKm: roadKm,
    gtfsTrips: gtfsBus.trips || [],
    firstBus: gtfsBus.firstBus || null,
    lastBus: gtfsBus.lastBus || null
  };

  // 3. AUTO-RICKSHAW (24x7, Pune RTO meter tariff estimate)
  const autoBase = 25;
  const autoExtraKm = Math.max(0, roadKm - 1.5);
  const autoDayFare = Math.round(autoBase + autoExtraKm * 17);
  const autoFareInr = isNight ? Math.round(autoDayFare * 1.25) : autoDayFare;
  const autoWaitMin = isNight ? 8 : (isPeak ? 6 : 3);
  const autoRideMin = Math.max(5, Math.round(roadDriveMin * (isPeak ? 1.15 : 1.0)));

  const rickshawMode = {
    mode: 'Auto-Rickshaw',
    id: 'rickshaw',
    available: true,
    availabilityNote: isNight
      ? `Available 24×7 (25% Pune RTO night charge applies at ${timeHHMM})`
      : 'Available 24×7 (meter tariff: ₹25 first 1.5 km + ₹17/km)',
    fareInr: autoFareInr,
    fareNote: isNight ? `Includes 25% night surcharge (${roadKm} km)` : `Meter estimate (${roadKm} km)`,
    rideMin: autoRideMin,
    waitMin: autoWaitMin,
    totalMin: autoRideMin + autoWaitMin,
    distanceKm: roadKm
  };

  // 4. CAB (24x7, Mini/Sedan estimate)
  const cabBase = Math.max(65, Math.round(50 + Math.max(0, roadKm - 2) * 18));
  const cabMultiplier = isPeak || isNight ? 1.2 : 1.0;
  const cabFareInr = Math.round(cabBase * cabMultiplier);
  const cabWaitMin = isNight ? 9 : (isPeak ? 7 : 4);
  const cabRideMin = Math.max(5, Math.round(roadDriveMin * (isPeak ? 1.12 : 1.0)));

  const cabMode = {
    mode: 'Cab (Mini / Sedan)',
    id: 'cab',
    available: true,
    availabilityNote: isPeak
      ? `Available 24×7 (peak-hour ~1.2× demand estimate at ${timeHHMM})`
      : isNight
        ? `Available 24×7 (late-night ~1.2× estimate at ${timeHHMM})`
        : 'Available 24×7 (standard non-surge estimate)',
    fareInr: cabFareInr,
    fareNote: `Road distance ${roadKm} km`,
    rideMin: cabRideMin,
    waitMin: cabWaitMin,
    totalMin: cabRideMin + cabWaitMin,
    distanceKm: roadKm
  };

  const modes = [metroMode, busMode, rickshawMode, cabMode];
  const availableModes = modes.filter((m) => m.available);

  const cheapest = [...availableModes].sort((a, b) => a.fareInr - b.fareInr)[0];
  const fastest = [...availableModes].sort((a, b) => a.totalMin - b.totalMin)[0];

  const recommendedPlans = [];
  if (cheapest) {
    recommendedPlans.push({
      tag: 'Cheapest Available Now',
      title: cheapest.mode,
      fareInr: cheapest.fareInr,
      totalMin: cheapest.totalMin,
      summary: `${cheapest.availabilityNote}. Total ~${cheapest.totalMin} min for ₹${cheapest.fareInr}.`
    });
  }
  if (fastest && fastest.id !== cheapest?.id) {
    recommendedPlans.push({
      tag: 'Fastest Available Now',
      title: fastest.mode,
      fareInr: fastest.fareInr,
      totalMin: fastest.totalMin,
      summary: `${fastest.availabilityNote}. Total ~${fastest.totalMin} min for ₹${fastest.fareInr}.`
    });
  }

  // Multimodal combo if Metro is open and at least one endpoint needs first/last-mile connector
  if (metroMode.available && (origin.walkToMetroMin > 6 || dest.walkToMetroMin > 6 || !busMode.available)) {
    const comboFare = metroMode.fareInr + (origin.walkToMetroMin > 6 ? 25 : 0) + (dest.walkToMetroMin > 6 ? 25 : 0);
    const comboMin = metroMode.waitMin + metroMode.rideMin + (origin.walkToMetroMin > 6 ? 6 : origin.walkToMetroMin) + (dest.walkToMetroMin > 6 ? 6 : dest.walkToMetroMin);
    recommendedPlans.push({
      tag: 'Smart Combo (Feeder + Metro)',
      title: `Auto/PMPML Feeder + Pune Metro (${metroFrom.name} → ${metroTo.name})`,
      fareInr: comboFare,
      totalMin: comboMin,
      summary: `Avoid road congestion on long stretches: ~${comboMin} min total, ~₹${comboFare} estimated.`
    });
  } else if (isLateNight) {
    recommendedPlans.push({
      tag: 'Late-Night Guidance',
      title: 'Auto-Rickshaw or Cab Only',
      fareInr: rickshawMode.fareInr,
      totalMin: rickshawMode.totalMin,
      summary: `At ${timeHHMM}, Pune Metro (06:00–22:30) and most PMPML buses are closed. Auto or Cab is recommended.`
    });
  }

  return {
    origin: { label: origin.label, lat: origin.lat, lng: origin.lng },
    destination: { label: dest.label, lat: dest.lat, lng: dest.lng },
    departureTime: timeHHMM,
    roadDistanceKm: roadKm,
    distanceSource,
    modes,
    recommendedPlans
  };
}

module.exports = {
  planMultimodalJourney
};
