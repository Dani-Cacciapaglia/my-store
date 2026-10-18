export const PRICING_CONFIG = {
  rooms: {
    standard: {
      id: 'standard',
      name: 'Appartamento Ulivo',
      description: 'Bilocale',
      maxGuests: 4,
      packageTotal: 650,
      packageExtraGuestTotal: 350,
      nightlyRate: 110,
      nightlyExtraGuestRate: 70,
      highSeasonMultiplier: 1.25,
    },
    premium: {
      id: 'premium',
      name: 'Appartamento Saline',
      description: 'Trilocale',
      maxGuests: 5,
      packageTotal: 650,
      packageGroupTotal: 1200,
      nightlyRate: 119,
      nightlyGroupRate: 229,
      fifthGuestNightlyRate: 60,
      highSeasonMultiplier: 1.1,
    },
  },
};

const PACKAGE_NIGHTS = 6;

function isHighSeason(date) {
  const month = date.getMonth() + 1;
  return month >= 6 && month <= 8;
}

function getNightCount(checkin, checkout) {
  const cursor = new Date(checkin);
  cursor.setHours(0, 0, 0, 0);
  const end = new Date(checkout);
  end.setHours(0, 0, 0, 0);

  let nights = 0;
  let highSeasonNights = 0;
  while (cursor < end) {
    nights += 1;
    if (isHighSeason(cursor)) highSeasonNights += 1;
    cursor.setDate(cursor.getDate() + 1);
  }

  return { nights, highSeasonNights };
}

function seasonalRate(rate, highSeason, multiplier) {
  return highSeason ? rate * multiplier : rate;
}

export function calculateEstimate({ checkin, checkout, roomId, adults, children }) {
  if (!(checkin instanceof Date) || !(checkout instanceof Date) || adults < 1 || children < 0) {
    return null;
  }

  const room = PRICING_CONFIG.rooms[roomId];
  if (!room) return null;

  const { nights, highSeasonNights } = getNightCount(checkin, checkout);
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

  const extraGuests = Math.max(0, totalGuests - 2);
  const usesPackage = nights >= PACKAGE_NIGHTS;
  const packageNights = usesPackage ? PACKAGE_NIGHTS : 0;
  const extraNights = usesPackage ? nights - PACKAGE_NIGHTS : nights;
  const discount = nights >= PACKAGE_NIGHTS ? 'Pacchetto 6 notti' : '';
  let total = 0;
  let surcharge = '';
  let cursor = new Date(checkin);
  cursor.setHours(0, 0, 0, 0);

  if (roomId === 'standard') {
    const packageBasePerNight = room.packageTotal / PACKAGE_NIGHTS;
    const packageExtraGuestPerNight = room.packageExtraGuestTotal / PACKAGE_NIGHTS;

    for (let index = 0; index < packageNights; index += 1) {
      const highSeason = isHighSeason(cursor);
      total += seasonalRate(packageBasePerNight, highSeason, room.highSeasonMultiplier);
      total += extraGuests * seasonalRate(packageExtraGuestPerNight, highSeason, room.highSeasonMultiplier);
      cursor.setDate(cursor.getDate() + 1);
    }

    for (let index = 0; index < extraNights; index += 1) {
      const highSeason = isHighSeason(cursor);
      total += seasonalRate(room.nightlyRate, highSeason, room.highSeasonMultiplier);
      total += extraGuests * seasonalRate(room.nightlyExtraGuestRate, highSeason, room.highSeasonMultiplier);
      cursor.setDate(cursor.getDate() + 1);
    }
  } else {
    const packageTotal = totalGuests <= 2 ? room.packageTotal : room.packageGroupTotal;
    const packageBasePerNight = packageTotal / PACKAGE_NIGHTS;
    const nightlyBase = totalGuests <= 2 ? room.nightlyRate : room.nightlyGroupRate;
    const hasFifthGuest = totalGuests === room.maxGuests;

    for (let index = 0; index < packageNights; index += 1) {
      const highSeason = isHighSeason(cursor);
      total += seasonalRate(packageBasePerNight, highSeason, room.highSeasonMultiplier);
      if (hasFifthGuest) total += seasonalRate(room.fifthGuestNightlyRate, highSeason, room.highSeasonMultiplier);
      cursor.setDate(cursor.getDate() + 1);
    }

    for (let index = 0; index < extraNights; index += 1) {
      const highSeason = isHighSeason(cursor);
      total += seasonalRate(nightlyBase, highSeason, room.highSeasonMultiplier);
      if (hasFifthGuest) total += seasonalRate(room.fifthGuestNightlyRate, highSeason, room.highSeasonMultiplier);
      cursor.setDate(cursor.getDate() + 1);
    }

    if (hasFifthGuest) surcharge = `+${room.fifthGuestNightlyRate} €/nt quinta persona`;
  }

  return {
    room,
    nights,
    highSeasonNights,
    dailyPrice: total / nights,
    total,
    discount,
    surcharge,
    totalGuests,
  };
}