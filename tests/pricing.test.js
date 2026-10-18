import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateEstimate } from '../public/js/pricing.js';
import { rangeHasUnavailableNight } from '../public/js/availability-rules.js';

function stay(checkin, checkout, roomId = 'standard', adults = 2, children = 0) {
  return calculateEstimate({
    checkin: new Date(`${checkin}T12:00:00`),
    checkout: new Date(`${checkout}T12:00:00`),
    roomId,
    adults,
    children,
  });
}

test('six-night package prices additional Ulivo nights at the existing nightly rate', () => {
  assert.equal(stay('2026-01-01', '2026-01-07').total, 650);
  assert.equal(stay('2026-01-01', '2026-01-15').total, 1530);
  assert.equal(stay('2026-01-01', '2026-01-06').total, 550);
});

test('six-night package prices additional Saline nights at its guest-band nightly rate', () => {
  assert.equal(stay('2026-01-01', '2026-01-07', 'premium').total, 650);
  assert.equal(stay('2026-01-01', '2026-01-15', 'premium').total, 1602);
  assert.equal(stay('2026-01-01', '2026-01-15', 'premium', 4).total, 3032);
});

test('seasonal pricing applies only to nights in June through August', () => {
  const estimate = stay('2026-05-31', '2026-06-03');
  assert.equal(estimate.highSeasonNights, 2);
  assert.equal(estimate.total, 385);
});

test('extra-guest supplements follow high-season pricing for nightly stays and packages', () => {
  const nightly = stay('2026-07-01', '2026-07-04', 'standard', 3);
  const packageStay = stay('2026-07-01', '2026-07-07', 'standard', 3);

  assert.equal(nightly.total, 3 * (110 * 1.25 + 70 * 1.25));
  assert.equal(packageStay.total, 6 * ((650 / 6) * 1.25 + (350 / 6) * 1.25));
});

test('fifth-person surcharge applies to every Saline night including package extensions', () => {
  const estimate = stay('2026-01-01', '2026-01-08', 'premium', 5);
  assert.equal(estimate.total, 1849);
  assert.equal(estimate.surcharge, '+60 €/nt quinta persona');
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