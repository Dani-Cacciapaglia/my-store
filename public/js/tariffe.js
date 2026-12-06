// Mostra la tabella prezzi (tariffe.html) e le promozioni attive (tariffe.html e home).
// I dati arrivano da file modificabili dalla proprietaria: solo textContent, mai innerHTML.
import { activePromotions, loadPromotions, loadTariffs } from './tariffe-data.js';

const euro = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', minimumFractionDigits: 0, maximumFractionDigits: 2 });

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function formatRange(from, to) {
  return from && to ? `dal ${from} al ${to}` : from ? `dal ${from}` : to ? `fino al ${to}` : '';
}

async function renderPromotions() {
  const section = document.getElementById('promozioni');
  const list = document.getElementById('promo-list');
  if (!section || !list) return;

  try {
    const promos = activePromotions(await loadPromotions());
    list.replaceChildren(...promos.map(promo => {
      const item = el('li', undefined, 'promo-card');
      item.append(el('h3', promo.titolo));
      if (promo.testo) item.append(el('p', promo.testo));
      const range = formatRange(promo.dal, promo.al);
      if (range) item.append(el('p', `Valida ${range}`, 'promo-dates'));
      return item;
    }));
    section.hidden = promos.length === 0;
  } catch (error) {
    console.warn('Promozioni non disponibili.', error);
    section.hidden = true;
  }
}

async function renderTariffs() {
  const table = document.getElementById('tariffe-table');
  const status = document.getElementById('tariffe-status');
  if (!table || !status) return;

  try {
    const tariffs = await loadTariffs();
    const units = tariffs.alloggi || [];
    const periods = tariffs.periodi || [];
    if (!units.length || !periods.length) throw new Error('Tabella vuota');

    document.getElementById('tariffe-head').replaceChildren(
      el('th', 'Periodo'),
      ...units.map(unit => el('th', unit)),
    );
    document.getElementById('tariffe-body').replaceChildren(...periods.map(period => {
      const row = el('tr');
      const head = el('th', undefined);
      head.scope = 'row';
      head.append(el('span', period.nome, 'tariffe-period'), el('span', `${period.dal} – ${period.al}`, 'tariffe-dates'));
      row.append(head);
      units.forEach((unit, index) => {
        const price = Number(period.prezzi?.[index]);
        const cell = el('td', Number.isFinite(price) && price > 0 ? euro.format(price) : 'Su richiesta');
        cell.dataset.label = unit;
        row.append(cell);
      });
      return row;
    }));

    document.getElementById('tariffe-note')?.replaceChildren(...(tariffs.note || []).map(note => el('li', note)));
    status.textContent = tariffs.aggiornato ? `Tariffe aggiornate al ${tariffs.aggiornato}.` : '';
    table.hidden = false;
  } catch (error) {
    console.warn('Tariffe non disponibili.', error);
    status.textContent = 'Tariffe momentaneamente non disponibili: contattaci al +39 348 032 7708 per un preventivo.';
  }
}

renderPromotions();
renderTariffs();
