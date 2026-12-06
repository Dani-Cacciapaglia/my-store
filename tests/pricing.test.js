import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { calculateEstimate } from '../public/js/pricing.js';
import { rangeHasUnavailableNight } from '../public/js/availability-rules.js';
import {
  activePromotions,
  findPeriod,
  parseCsv,
  promotionsFromCsv,
  tariffsFromCsv,
} from '../public/js/tariffe-data.js';

const tariffs = JSON.parse(fs.readFileSync(new URL('../public/data/tariffe.json', import.meta.url), 'utf8'));
const promotionsFile = JSON.parse(fs.readFileSync(new URL('../public/data/promozioni.json', import.meta.url), 'utf8'));

function stay(checkin, checkout, roomId = 'standard', adults = 2, children = 0, table = tariffs) {
  return calculateEstimate({
    checkin: new Date(`${checkin}T12:00:00`),
    checkout: new Date(`${checkout}T12:00:00`),
    roomId,
    adults,
    children,
    tariffs: table,
  });
}

const at = value => new Date(`${value}T12:00:00`);

test('price table file covers every day of the year with one period and complete prices', () => {
  assert.equal(tariffs.puliziaFinale, 60);
  for (let day = at('2028-01-01'); day < at('2029-01-01'); day.setDate(day.getDate() + 1)) {
    const matches = tariffs.periodi.filter(period => findPeriod(day, { periodi: [period] }));
    assert.equal(matches.length, 1, `${day.toDateString()} should match exactly one period`);
  }
  for (const period of tariffs.periodi) {
    assert.equal(period.prezzi.length, tariffs.alloggi.length, `${period.nome} needs one price per alloggio`);
  }
});

test('periods follow the owner price table, including the Christmas period across the new year', () => {
  assert.equal(findPeriod(at('2027-01-05'), tariffs).nome, 'Natale – Capodanno');
  assert.equal(findPeriod(at('2026-12-23'), tariffs).nome, 'Natale – Capodanno');
  assert.equal(findPeriod(at('2027-01-11'), tariffs).nome, 'Gennaio – Febbraio');
  assert.equal(findPeriod(at('2028-02-29'), tariffs).nome, 'Gennaio – Febbraio');
  assert.equal(findPeriod(at('2027-09-15'), tariffs).prezzi[3], 259);
});

test('estimate sums the nightly price of each period plus the final cleaning fee', () => {
  // Ulivo: 30/04 (89) + 01/05 (89) + 02/05 (89) + cleaning 60
  assert.equal(stay('2027-04-30', '2027-05-03').total, 89 * 3 + 60);
  // Saline across Dicembre (169) and Natale (189)
  const saline = stay('2026-12-21', '2026-12-25', 'premium', 4);
  assert.equal(saline.total, 169 * 2 + 189 * 2 + 60);
  assert.equal(saline.cleaningFee, 60);
  assert.equal(saline.dailyPrice, (169 * 2 + 189 * 2) / 4);
  // Saline in August with 4 guests
  assert.equal(stay('2027-08-01', '2027-08-04', 'premium', 4).total, 279 * 3 + 60);
});

test('estimate is withheld when the price table has no rate for a night', () => {
  const partial = { ...tariffs, periodi: tariffs.periodi.filter(period => period.nome !== 'Marzo') };
  assert.equal(stay('2027-02-27', '2027-03-02', 'standard', 2, 0, partial).unavailable, true);
  assert.equal(stay('2027-02-27', '2027-03-02', 'standard', 2, 0, null).unavailable, true);
});

test('a published Google Sheet CSV replaces the table and promotions', () => {
  const csv = 'Periodo,Dal,Al,Ulivo,Saline\n"Estate, alta",01/06,31/08,"129","1.299"\nResto,01/09,31/05,80,170\n';
  assert.deepEqual(parseCsv('a,"b ""c""",d\r\n1,2,3'), [['a', 'b "c"', 'd'], ['1', '2', '3']]);
  const sheet = tariffsFromCsv(csv, { puliziaFinale: 60 });
  assert.deepEqual(sheet.alloggi, ['Ulivo', 'Saline']);
  assert.equal(sheet.periodi[0].nome, 'Estate, alta');
  assert.deepEqual(sheet.periodi[0].prezzi, [129, 1299]);
  assert.equal(stay('2027-07-01', '2027-07-04', 'premium', 4, 0, sheet).total, 1299 * 3 + 60);
  assert.equal(stay('2027-01-01', '2027-01-03', 'standard', 2, 0, sheet).total, 80 * 2 + 60);

  const promos = promotionsFromCsv('Titolo,Testo,Dal,Al\nPonte,Sconto 10%,01/04/2027,30/04/2027\n,vuota,,\n');
  assert.equal(promos.length, 1);
  assert.equal(promos[0].testo, 'Sconto 10%');
});

test('only promotions inside their dates are shown', () => {
  const promos = [
    { titolo: 'Sempre valida', testo: '' },
    { titolo: 'Aprile', dal: '01/04/2027', al: '30/04/2027' },
    { titolo: 'Scaduta', al: '31/12/2026' },
    { titolo: '' },
  ];
  assert.deepEqual(activePromotions(promos, at('2027-04-30')).map(p => p.titolo), ['Sempre valida', 'Aprile']);
  assert.deepEqual(activePromotions(promos, at('2027-05-01')).map(p => p.titolo), ['Sempre valida']);
  assert.ok(Array.isArray(promotionsFile.promozioni));
});

test('pricing rejects invalid stays and enforces existing seasonal/capacity rules', () => {
  assert.equal(stay('2026-01-02', '2026-01-01'), null);
  assert.equal(stay('2026-07-01', '2026-07-03').unavailable, true);
  assert.equal(stay('2026-07-01', '2026-07-04', 'premium', 2).unavailable, true);
  assert.equal(stay('2026-01-01', '2026-01-04', 'standard', 5).unavailable, true);
});

test('checkout on another guest check-in day is allowed but that day cannot be an overnight stay', () => {
  const busyDates = new Set(['2026-08-10']);
  const checkin = new Date('2026-08-09T12:00:00');
  const nextGuestCheckin = new Date('2026-08-10T12:00:00');
  const laterCheckout = new Date('2026-08-11T12:00:00');

  assert.equal(rangeHasUnavailableNight(checkin, nextGuestCheckin, busyDates), false);
  assert.equal(rangeHasUnavailableNight(checkin, laterCheckout, busyDates), true);
});