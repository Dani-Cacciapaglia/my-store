// Tariffe e promozioni: lette da /data/tariffe.json e /data/promozioni.json,
// oppure da un Foglio Google pubblicato come CSV se il JSON indica "googleSheetCsv".
// Tutto ciò che arriva da questi file va mostrato con textContent, mai con innerHTML.

const TARIFFE_URL = '/data/tariffe.json';
const PROMOZIONI_URL = '/data/promozioni.json';

/** Minimal RFC 4180 CSV parser (quoted fields, commas/newlines in quotes). */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const input = String(text).replace(/^﻿/, '');

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') { field += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(field); field = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[i + 1] === '\n') i += 1;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += char;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows
    .map(cells => cells.map(cell => cell.trim()))
    .filter(cells => cells.some(cell => cell !== ''));
}

function parsePrice(value) {
  const cleaned = String(value ?? '').replace(/[€\s]/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.');
  if (cleaned === '') return null;
  const number = Number(cleaned);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

/** "GG/MM" → numero MMDD (es. "23/12" → 1223), oppure null. */
export function dayMonthKey(value) {
  const match = String(value ?? '').trim().match(/^(\d{1,2})[/.-](\d{1,2})/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  if (day < 1 || day > 31 || month < 1 || month > 12) return null;
  return month * 100 + day;
}

/** "GG/MM/AAAA" → Date locale (mezzanotte), oppure null. */
export function parseFullDate(value) {
  const match = String(value ?? '').trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (!match) return null;
  const date = new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Foglio tariffe: prima riga = intestazioni "Periodo, Dal, Al, <alloggio 1>, <alloggio 2>, ...".
 * Le righe successive sono i periodi. Le colonne alloggio devono restare nell'ordine del JSON
 * (la stima prezzi usa la prima colonna per Ulivo e l'ultima per Saline intero).
 */
export function tariffsFromCsv(text, base = {}) {
  const [header, ...rows] = parseCsv(text);
  if (!header || header.length < 4) throw new Error('Foglio tariffe: servono almeno le colonne Periodo, Dal, Al e un alloggio.');
  return {
    ...base,
    alloggi: header.slice(3),
    periodi: rows
      .filter(cells => cells[0] && dayMonthKey(cells[1]) && dayMonthKey(cells[2]))
      .map(cells => ({
        nome: cells[0],
        dal: cells[1],
        al: cells[2],
        prezzi: header.slice(3).map((_, index) => parsePrice(cells[3 + index])),
      })),
  };
}

/** Foglio promozioni: intestazioni "Titolo, Testo, Dal, Al" (Dal/Al facoltativi). */
export function promotionsFromCsv(text) {
  const [, ...rows] = parseCsv(text);
  return rows
    .filter(cells => cells[0])
    .map(([titolo, testo = '', dal = '', al = '']) => ({ titolo, testo, dal, al }));
}

function inRange(key, fromKey, toKey) {
  return fromKey <= toKey ? key >= fromKey && key <= toKey : key >= fromKey || key <= toKey;
}

/** Periodo valido per una data (periodi ricorrenti ogni anno; "23/12–10/01" scavalca l'anno). */
export function findPeriod(date, tariffs) {
  const key = (date.getMonth() + 1) * 100 + date.getDate();
  return (tariffs?.periodi || []).find(period => {
    const from = dayMonthKey(period.dal);
    const to = dayMonthKey(period.al);
    return from && to && inRange(key, from, to);
  }) || null;
}

/** Promozioni da mostrare oggi: con titolo, e dentro le eventuali date dal/al. */
export function activePromotions(promotions, today = new Date()) {
  const day = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return (promotions || []).filter(promo => {
    if (!promo || !String(promo.titolo || '').trim()) return false;
    const from = parseFullDate(promo.dal);
    const to = parseFullDate(promo.al);
    return (!from || day >= from) && (!to || day <= to);
  });
}

async function fetchJson(url) {
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

async function fetchSheet(url) {
  if (!/^https:\/\/docs\.google\.com\//.test(url)) throw new Error('Link del Foglio Google non valido.');
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`Foglio Google: HTTP ${response.status}`);
  return response.text();
}

export async function loadTariffs() {
  const data = await fetchJson(TARIFFE_URL);
  if (data.googleSheetCsv) {
    try {
      return tariffsFromCsv(await fetchSheet(data.googleSheetCsv), data);
    } catch (error) {
      console.warn('Tariffe: uso il file del sito, il Foglio Google non è leggibile.', error);
    }
  }
  return data;
}

export async function loadPromotions() {
  const data = await fetchJson(PROMOZIONI_URL);
  if (data.googleSheetCsv) {
    try {
      return promotionsFromCsv(await fetchSheet(data.googleSheetCsv));
    } catch (error) {
      console.warn('Promozioni: uso il file del sito, il Foglio Google non è leggibile.', error);
    }
  }
  return data.promozioni || [];
}
