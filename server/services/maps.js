const { GOOGLE_MAPS_API_KEY } = require('../config');

const MAPS_TIMEOUT_MS = 6000;

async function computeRoute(originLat, originLng, destLat, destLng, travelMode = 'WALK') {
  if (!GOOGLE_MAPS_API_KEY) return null;

  const response = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': GOOGLE_MAPS_API_KEY,
      'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters'
    },
    body: JSON.stringify({
      origin: { location: { latLng: { latitude: Number(originLat), longitude: Number(originLng) } } },
      destination: { location: { latLng: { latitude: Number(destLat), longitude: Number(destLng) } } },
      travelMode
    }),
    signal: AbortSignal.timeout(MAPS_TIMEOUT_MS)
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Routes API HTTP ${response.status}: ${errText.slice(0, 120)}`);
  }

  const data = await response.json();
  const route = data?.routes?.[0];
  if (!route) return null;

  const seconds = parseInt(String(route.duration || '0').replace('s', ''), 10) || 0;
  const meters = Number(route.distanceMeters || 0);

  return {
    distanceKm: Number((meters / 1000).toFixed(2)),
    distanceMeters: meters,
    durationMin: Math.max(1, Math.round(seconds / 60)),
    source: 'google-routes-v2'
  };
}

async function searchNearbyTransit(lat, lng, radiusMeters = 700) {
  if (!GOOGLE_MAPS_API_KEY) return [];

  const response = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': GOOGLE_MAPS_API_KEY,
      'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.types,places.location'
    },
    body: JSON.stringify({
      includedTypes: ['transit_station', 'bus_station'],
      maxResultCount: 5,
      locationRestriction: {
        circle: {
          center: { latitude: Number(lat), longitude: Number(lng) },
          radius: radiusMeters
        }
      }
    }),
    signal: AbortSignal.timeout(MAPS_TIMEOUT_MS)
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Places API HTTP ${response.status}: ${errText.slice(0, 120)}`);
  }

  const data = await response.json();
  return (data.places || []).map((p) => ({
    name: p.displayName?.text || 'Nearby Transit Stop',
    address: p.formattedAddress || '',
    types: p.types || [],
    lat: p.location?.latitude ?? null,
    lng: p.location?.longitude ?? null,
    source: 'google-places-new'
  }));
}

async function searchPlaceByText(textQuery) {
  if (!GOOGLE_MAPS_API_KEY || !textQuery) return null;

  const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': GOOGLE_MAPS_API_KEY,
      'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.location'
    },
    body: JSON.stringify({
      textQuery: String(textQuery).trim(),
      maxResultCount: 1,
      locationBias: {
        circle: {
          center: { latitude: 18.5204, longitude: 73.8567 },
          radius: 35000.0
        }
      }
    }),
    signal: AbortSignal.timeout(MAPS_TIMEOUT_MS)
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Places Text API HTTP ${response.status}: ${errText.slice(0, 120)}`);
  }

  const data = await response.json();
  const place = data?.places?.[0];
  if (!place || !place.location) return null;

  return {
    name: place.displayName?.text || textQuery,
    address: place.formattedAddress || '',
    lat: place.location.latitude,
    lng: place.location.longitude,
    source: 'google-places-text'
  };
}

module.exports = {
  computeRoute,
  searchNearbyTransit,
  searchPlaceByText
};
