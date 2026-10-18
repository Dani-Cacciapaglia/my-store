function formatLocalDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function rangeHasUnavailableNight(checkin, checkout, unavailableDates) {
  const cursor = new Date(checkin);
  cursor.setHours(0, 0, 0, 0);
  const end = new Date(checkout);
  end.setHours(0, 0, 0, 0);

  while (cursor < end) {
    if (unavailableDates.has(formatLocalDate(cursor))) return true;
    cursor.setDate(cursor.getDate() + 1);
  }

  return false;
}