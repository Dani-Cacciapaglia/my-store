import { findPeriod } from './tariffe-data.js';

// Prices are NOT stored here: they come from /data/tariffe.json (or the linked Google Sheet).
// `tariffColumn` picks the column of the price table used for each bookable apartment.
export const PRICING_CONFIG = {
  rooms: {
    standard: {
      id: 'standard',
      name: 'Appartamento Ulivo',
      description: 'Bilocale',
      maxGuests: 4,
      tariffColumn: 'first',
    },
    premium: {
      id: 'premium',
      name: 'Appartamento Saline',
      description: 'Trilocale',
      maxGuests: 5,
      tariffColumn: 'last',
    },
  },
};

function isHighSeason(date) {
  const month = date.getMonth() + 1;
  return month >= 6 && month <= 8;
}

function nightlyRate(date, room, tariffs) {
  const period = findPeriod(date, tariffs);
  if (!period || !Array.isArray(period.prezzi) || period.prezzi.length === 0) return null;
  const index = room.tariffColumn === 'last' ? period.prezzi.length - 1 : 0;
  const rate = Number(period.prezzi[index]);
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

export function calculateEstimate({ checkin, checkout, roomId, adults, children, tariffs }) {
  if (!(checkin instanceof Date) || !(checkout instanceof Date) || adults < 1 || children < 0) {
    return null;
  }

  const room = PRICING_CONFIG.rooms[roomId];
  if (!room) return null;

  const cursor = new Date(checkin);
  cursor.setHours(0, 0, 0, 0);
  const end = new Date(checkout);
  end.setHours(0, 0, 0, 0);

  let nights = 0;
  let highSeasonNights = 0;
  let nightsTotal = 0;
  let missingRate = false;
  while (cursor < end) {
    nights += 1;
    if (isHighSeason(cursor)) highSeasonNights += 1;
    const rate = nightlyRate(cursor, room, tariffs);
    if (rate === null) missingRate = true;
    else nightsTotal += rate;
    cursor.setDate(cursor.getDate() + 1);
  }
  if (nights <= 0) return null;

  const totalGuests = adults + children;
  if (totalGuests > room.maxGuests) {
    return {
      unavailable: true,
      unavailableMessage: `Capienza massima di ${room.maxGuests} ospiti per ${room.name}.`,
    };
  }

  if (highSeasonNights > 0 && nights < 3) {
    return {
      unavailable: true,
      unavailableMessage: `Minimo 3 notti in alta stagione per ${room.name.toLowerCase()}.`,
    };
  }

  if (roomId === 'premium' && highSeasonNights > 0 && totalGuests <= 2) {
    return {
      unavailable: true,
      unavailableMessage: 'Il trilocale non è disponibile per massimo due ospiti in alta stagione.',
    };
  }

  if (missingRate) {
    return {
      unavailable: true,
      unavailableMessage: 'Tariffa non disponibile online per queste date: contattaci per un preventivo.',
    };
  }

  const cleaningFee = Number(tariffs?.puliziaFinale) > 0 ? Number(tariffs.puliziaFinale) : 0;

  return {
    room,
    nights,
    highSeasonNights,
    totalGuests,
    dailyPrice: nightsTotal / nights,
    cleaningFee,
    total: nightsTotal + cleaningFee,
  };
}
