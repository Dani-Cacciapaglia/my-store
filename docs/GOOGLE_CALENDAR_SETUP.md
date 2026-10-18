# Google Calendar: configurazione e attività residue

Questa guida descrive il codice attuale. Il sito usa Cloudflare Pages per i file statici e il Worker `my-store` per `/api/*` e `/auth/*`. La disponibilità usa una sola chiamata Google Calendar FreeBusy per due calendari e restituisce solo le date occupate.

## Stato implementato

- La API calcola lato Worker una finestra di 13 mesi Europe/Rome. I parametri data eventualmente aggiunti alla URL dal client sono ignorati.
- La cache è condivisa per finestra mensile canonica, non per date controllate dal client.
- Un cache hit conserva gli header e ricalcola CORS per l'origine della richiesta.
- Il checkout può coincidere col giorno in cui inizia la prenotazione successiva.
- Se Google non è raggiungibile, il calendario permette comunque una stima marcata come non verificata e da confermare.
- Il setup OAuth è chiuso per impostazione predefinita: `/auth/google` richiede `Authorization: Bearer <GOOGLE_AUTH_SETUP_TOKEN>`.
- I token OAuth sono conservati nel KV privato `TOKENS`; i refresh token aggiornati e l'expiry vengono salvati in KV.
- I due ID calendario devono essere distinti, salvo l'eccezione temporanea esplicitamente configurata.
- Il Worker non restituisce titoli o descrizioni degli eventi.

## Prima configurazione locale

1. Usa Node.js 22 o superiore e installa le dipendenze:

   ```bash
   npm install
   ```

2. Avvia `./quick-setup.sh` e completa il file `.env` locale. Non committarlo. Configura Client ID, Client secret, redirect URI locale, i due ID calendario e la chiave Web3Forms di test.
3. Il redirect locale registrato in Google Cloud deve essere esattamente:

   ```text
   http://localhost:8787/auth/google/callback
   ```

4. Avvia il Worker e Pages Preview con i comandi descritti in [QUICK_START.md](QUICK_START.md). Il Worker deve ricevere le variabili Wrangler locali; `.env` viene caricato da Wrangler, non dal codice applicativo.

## Google Cloud: controlli manuali

Questi passaggi richiedono accesso al progetto Google del proprietario.

1. In Google Cloud Console seleziona il progetto OAuth corretto e verifica che **Google Calendar API** sia abilitata.
2. In **Google Auth Platform > Clients** verifica il client OAuth di tipo Web e che il suo Client ID/secret siano la coppia configurata nel Worker.
3. In **Authorized redirect URIs** registra il redirect production esatto:

   ```text
   https://lapapessavacanze.com/auth/google/callback
   ```

   Registra anche il redirect localhost solo se serve lo sviluppo locale. Nessun redirect URI deve contenere un token di setup.
4. In **Audience** verifica lo stato dell'app OAuth. Se l'app è `External` e `Testing`, Google può far scadere i refresh token dopo 7 giorni quando si usano scope sensibili come Calendar. Scegli e completa una sola strategia:
   - **App in Production:** adatta se il gestore vuole continuare con OAuth utente. Passare a Production e completare le verifiche/brand assessment richieste da Google; Google può chiedere dominio verificato, schermata consenso completa e documentazione.
   - **Service account:** adatto se l'integrazione deve essere indipendente dall'accesso OAuth di una persona. Creare l'identità, condividere entrambi i calendari con il suo indirizzo e implementare firma JWT/secret nel Worker. Questa migrazione non è automatica e richiede accesso al progetto Google e una distinta modifica architetturale.

Il codice conserva il refresh token e aggiorna access token/expiry in KV, ma nessun codice può impedire a Google di revocare o far scadere un refresh token in stato Testing. Il proprietario deve quindi confermare la modalità dell'app.

## Calendari

Per ogni alloggio:

1. Apri Google Calendar e vai su **Impostazioni e condivisione > Integra calendario**.
2. Copia l'ID del calendario di Ulivo e quello di Saline.
3. Condividi entrambi in sola lettura con l'identità OAuth/service account realmente usata dal Worker.
4. Verifica che le prenotazioni siano inserite nel calendario corretto e che l'account possa leggere entrambi.
5. Non mettere eventi di test con dati personali nei calendari production.

Gli ID sono identificatori privati: non inserirli in file pubblici o screenshot.

## Configurazione Worker Cloudflare

Controlla prima di tutto che il Worker si chiami **`my-store`** e che l'ambiente sia **production**. Nel dashboard il servizio atteso è `Workers & Pages > Workers > my-store > production`, non un servizio dal nome simile come `my-store-production`.

In **Settings > Variables and Secrets**, verifica o imposta:

| Nome | Tipo | Nota |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` | Variable | Client ID del client Web Google |
| `GOOGLE_CLIENT_SECRET` | Secret | Non esporlo in output o chat |
| `GOOGLE_REDIRECT_URL` | Variable | `https://lapapessavacanze.com/auth/google/callback` |
| `GOOGLE_CALENDAR_ID_ULIVO` | Variable | ID calendario Ulivo |
| `GOOGLE_CALENDAR_ID_SALINE` | Variable | ID calendario Saline, diverso da Ulivo |
| `WEB3FORMS_ACCESS_KEY` | Secret | Chiave ruotata dal dashboard Web3Forms |
| `GOOGLE_AUTH_SETUP_TOKEN` | Secret temporaneo | Da creare solo durante setup/reauthorization e rimuovere appena terminato |

I KV binding `TOKENS`, `RSS_CACHE` e `STATIC_FILES` sono definiti in `wrangler.toml`. Verifica manualmente che gli ID del file coincidano con i namespace esistenti dell'account Cloudflare autenticato; non sostituirli con namespace appena creati senza aggiornare anche la configurazione.

Per i secret permanenti, dalla cartella del progetto:

```bash
npx wrangler secret put GOOGLE_CLIENT_SECRET --env production
npx wrangler secret put WEB3FORMS_ACCESS_KEY --env production
```

La CLI chiede il valore senza inserirlo nella command line. Le variabili non segrete vanno impostate nel dashboard Worker o con il comando Wrangler appropriato. Non eseguire comandi `wrangler secret put` con valori sensibili nella command history.

## Avviare o riautorizzare OAuth in sicurezza

Il token di setup non va mai inserito in URL, query string, markup, repository, screenshot o log condivisi.

1. Crea temporaneamente `GOOGLE_AUTH_SETUP_TOKEN` come Worker secret production con valore casuale lungo, distribuito fuori banda.
2. Da uno strumento amministrativo fidato invia una richiesta autenticata:

   ```bash
    read -rsp 'OAuth setup token: ' SETUP_TOKEN; printf '\n'
    curl -sS -D - -o /dev/null \
       -H "Authorization: Bearer ${SETUP_TOKEN}" \
     https://lapapessavacanze.com/auth/google
    unset SETUP_TOKEN
   ```

   Non committare il placeholder sostituito e non copiare l'output `Location` se contiene dati di sessione. Apri il redirect Google in un browser già autenticato con l'account che può leggere i calendari.
3. Accetta lo scope Calendar in sola lettura e attendi il callback su `https://lapapessavacanze.com/auth/google/callback`.
4. Verifica `/api/availability` e il calendario pubblico.
5. **Rimuovi subito il secret temporaneo**:

   ```bash
   npx wrangler secret delete GOOGLE_AUTH_SETUP_TOKEN --env production
   ```

   Senza il secret il setup risponde fail-closed. Se il comando di eliminazione non è disponibile o fallisce, rimuovi il secret da Cloudflare Dashboard e controlla la modifica.

## Test della disponibilità

La API usa la finestra corrente calcolata sul server; non richiede query `startDate`/`endDate`:

```bash
curl -sS https://lapapessavacanze.com/api/availability
```

Con calendari e token validi la risposta deve includere `availabilityByApartment.ulivo`, `availabilityByApartment.saline` e `source: "google-calendar"`. Non deve contenere titoli o descrizioni degli eventi.

Se il provider non è disponibile, il sito può mostrare una stima offline chiaramente da confermare. Questa stima **non** dimostra la disponibilità.

## Deploy e controlli dopo deploy

Controlla l'identità CLI prima di pubblicare:

```bash
npx wrangler whoami
npx wrangler deploy --env production --dry-run
```

Il nome Worker deriva da `name = "my-store"` in `wrangler.toml`; l'ambiente usa `[env.production]`. Per pubblicare i file Pages e il Worker:

```bash
npm run deploy:all
```

Il comando pubblica Pages e poi esegue `wrangler deploy --env production`. Verifica nel dashboard l'account, nome del Worker, ambiente e route effettivi; il successo della CLI non prova che dominio e zone siano quelli attesi.

Dopo il deploy verifica manualmente:

- `https://lapapessavacanze.com/` e `https://www.lapapessavacanze.com/` raggiungono host canonico previsto e HTTPS.
- `/api/availability` restituisce i due calendari.
- `/availability.html` permette selezione e stima; offline la stima è dichiarata non verificata.
- invio di prova del contact form e ricezione via Web3Forms, usando dati di test concordati.
- `public/_headers` produce security/cache headers nel pannello Network. La CSP Pages consente solo script e stili same-origin; controlla la console browser dopo il deploy per eventuali risorse bloccate.
- `https://lapapessavacanze.com/sitemap.xml` è raggiungibile e inviato a Google Search Console.
- i log Worker non stampano token, chiavi o dati completi dei messaggi.

## Attività manuali che restano

- Scegliere e completare la modalità Google OAuth `Production` oppure approvare e finanziare la migrazione a service account.
- Configurare/confermare tutti i segreti e binding nel dashboard dell'account Cloudflare reale, inclusa la rimozione di `GOOGLE_AUTH_SETUP_TOKEN` dopo ogni uso.
- Verificare/rinnovare token OAuth production e confermare che entrambi i calendari siano condivisi correttamente.
- Revocare chiavi Web3Forms o credenziali che siano state esposte in precedenza; la rimozione dal repository non revoca una credenziale.
- Verificare che le informazioni del titolare, i tempi di conservazione della privacy e il CIN siano completi e approvati. Non ho inventato dati legali o CIN.
- Confermare con il gestore la regola prezzi: pacchetto sulle prime 6 notti, notti ulteriori a tariffa giornaliera, alta stagione per singola notte, supplementi bambini/quinto ospite e minimo 3 notti.
- Configurare e verificare redirect HTTPS/canonico, dominio Pages, route Worker, Search Console, quote/budget Google e limiti Web3Forms nei rispettivi account.

## Cosa non è stato implementato in questa modifica

- **Service account/JWT:** richiede creazione e condivisione dell'identità in Google Cloud e una modifica architetturale separata; non è attivabile senza il proprietario.
- **Cloudflare Access/Turnstile:** la route OAuth è chiusa con secret e il contact API ha origin check, honeypot e rate limit; una policy Access/Turnstile richiede dashboard e site key/secret assegnate dal proprietario.
- **Cron availability ogni 5 minuti:** non aggiunta; l'endpoint è già cacheato e l'upstream limitato. Il prewarm richiede valutazione del budget API e gestione del dato stale.
- **Conversione di tutte le immagini, refactor integrale CSS, server-rendered apartment cards e redesign eventi:** non necessari per correggere i rischi prioritari, da affrontare in attività dedicate.
- **Nuove lingue:** escluse come richiesto.

## Verifiche locali

```bash
npm test
npm audit --audit-level=high
```

I test locali non provano la configurazione reale di Google, Cloudflare, DNS, Web3Forms o lo stato OAuth `Testing/Production`; questi controlli richiedono gli account del proprietario.