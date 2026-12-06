# Tariffe e promozioni

Il sito non contiene più prezzi fissi nel codice. Tabella prezzi, stima del preventivo
(pagina Disponibilità) e promozioni leggono due file:

- `public/data/tariffe.json` → pagina **Tariffe** (`/tariffe.html`, voce "Tariffe" nel menu) e stima prezzi
- `public/data/promozioni.json` → riquadro "Promozioni in corso" in home e nella pagina Tariffe

## Opzione A – modificare i file (serve chi gestisce il sito)

- **Prezzi**: cambia i numeri in `prezzi` (stesso ordine della lista `alloggi`). Le date `dal`/`al`
  sono `GG/MM` e valgono ogni anno; un periodo può scavalcare l'anno (es. 23/12 → 10/01).
  I periodi non devono sovrapporsi né lasciare giorni scoperti (lo controllano i test).
  `puliziaFinale` è il contributo fisso per soggiorno aggiunto alla stima.
- **Promozioni**: aggiungi un oggetto `{ "titolo", "testo", "dal", "al" }` alla lista `promozioni`
  (date `GG/MM/AAAA`, facoltative). Dopo la data `al` la promozione sparisce da sola.

Dopo il commit su `main` la GitHub Action `Deploy site to Cloudflare Pages` ripubblica il sito
(richiede i secret `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID`; in alternativa `npm run pages:deploy`).
La build "Workers Builds" pubblica solo il Worker delle API, non le pagine.

## Opzione B – Foglio Google (la proprietaria aggiorna da sola, anche da telefono)

1. Crea un Foglio Google con un foglio "Tariffe" e uno "Promozioni".
   - Tariffe, riga 1: `Periodo | Dal | Al | Bilocale – Appartamento Ulivo | Camera King – … | Camera con bagno en suite – … | Appartamento Saline (intero)`
     (la stima usa la **prima** colonna prezzi per Ulivo e l'**ultima** per Saline intero).
   - Promozioni, riga 1: `Titolo | Testo | Dal | Al`.
2. File → Condividi → **Pubblica sul web** → scegli il foglio → formato **CSV** → copia il link.
3. Incolla il link in `googleSheetCsv` del JSON corrispondente (una volta sola).

Da quel momento il sito legge il foglio a ogni visita: le modifiche compaiono in un paio di minuti
(cache di Google). Se il foglio non è raggiungibile, il sito usa i dati del file JSON.
Condividi il foglio in modifica solo con la proprietaria: tutto ciò che scrive diventa pubblico.
