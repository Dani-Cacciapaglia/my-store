# Stato attuale e attività residue

Questo documento separa ciò che il repository implementa da ciò che richiede accesso agli account Google, Cloudflare e Web3Forms o una decisione del gestore. Non inserire credenziali, token o ID sensibili in Git.

## Implementato nel codice

- Prezzi estratti in `public/js/pricing.js`, con test su pacchetto 6 notti, notti aggiuntive, stagionalità per singola notte, quinta persona e capienza.
- Disponibilità interrogata su una finestra canonica di 13 mesi Europe/Rome calcolata dal Worker; i parametri data inviati dal browser non controllano né frammentano più la cache.
- Cache API/RSS con header preservati correttamente.
- Checkout selezionabile nel giorno in cui inizia il soggiorno successivo, se l'intervallo richiesto è libero.
- Stime disponibili anche senza API live, marcate come indicative e da confermare.
- Contatto protetto da Origin allowlist, honeypot, limiti di dimensione/traffico e validazione email, date, appartamento e ospiti.
- Route OAuth `/auth/google` chiusa senza `GOOGLE_AUTH_SETUP_TOKEN`; la risposta pubblica non rivela nomi di variabili mancanti.
- Link RSS limitati a HTTPS, attributi escaped nel markup eventi e cache header mantenuti.
- Security headers e cache assets in `public/_headers`; asset della 404 root-relative.
- Rimossi il vecchio Express server, lo script calendario legacy, il JSON catalogo dimostrativo, i dati disponibilità 2025 e il fallback API duplicato.
- `.wrangler/` ignorato e rimosso dall'indice Git senza cancellare i dati locali.
- Banner consenso cookie rimosso perché non risultano attive categorie opzionali; resta il link all'informativa. La pagina eventi non viene indicizzata.
- Landmark `main`, skip link, H1 disponibilità, header mobile e target touch verificati.

## Da fare manualmente prima/dopo il deploy

### 1. Proteggere e completare OAuth

1. Nel Worker `my-store` production crea il secret `GOOGLE_AUTH_SETUP_TOKEN` con un valore casuale lungo. Non riusare password o token Cloudflare.
2. Se la sessione Google è da inizializzare o riautorizzare, invoca `https://lapapessavacanze.com/auth/google` con header `Authorization: Bearer <token>` da uno strumento amministrativo fidato. Non mettere il token in URL, HTML, screenshot, ticket o repository.
3. Dopo il callback verificare che `TOKENS` contenga access token, refresh token, `expiry_date` e `tokens_set_at` usando solo nomi/metadati, mai stampando i valori.
4. Una volta autorizzato, eliminare `GOOGLE_AUTH_SETUP_TOKEN` dal Worker production per chiudere nuovamente il setup. Per una futura riautorizzazione, impostarlo temporaneamente, usarlo e rimuoverlo di nuovo.
5. In Google Cloud verificare **Google Auth Platform > Audience**. Se l'app è `External` e `Testing`, Google può far scadere i refresh token dopo 7 giorni per questi scope. Scegliere una delle strade:
   - passare l'app OAuth a `In production` e completare eventuali verifiche/brand assessment richiesti da Google;
   - migrare a service account, condividendo entrambi i calendari con l'email del service account e implementando firma JWT/chiave come secret. Quest'ultima è una modifica infrastrutturale/codice separata, non attivabile senza creare e proteggere l'identità Google.
6. Non mantenere `/auth/google` aperto senza `GOOGLE_AUTH_SETUP_TOKEN` configurato: in assenza il Worker risponde fail-closed.

### 2. Verificare account e segreti Cloudflare

- Controllare che `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URL`, `GOOGLE_CALENDAR_ID_ULIVO`, `GOOGLE_CALENDAR_ID_SALINE`, `WEB3FORMS_ACCESS_KEY` siano configurati nel Worker `my-store/production`, non solo in Pages o in `.env`.
- Confermare che i due ID calendario siano distinti e che l'account OAuth possa leggerli entrambi.
- Confermare la secret Web3Forms ruotata; la chiave storica va revocata dal dashboard del provider se non è già stato fatto.
- Considerare ruotati eventuali token OAuth/Wrangler già committati o condivisi. Ignorare `.wrangler/` ora non revoca credenziali eventualmente esposte in passato.
- I namespace KV configurati in `wrangler.toml` risultano già valorizzati nel repository, ma il proprietario deve verificare da dashboard che ID, binding e ambiente coincidano e che `TOKENS` production sia il namespace corretto.

### 3. Verificare Pages e Workers dopo la pubblicazione

1. Confermare che Pages pubblica `public/`, incluse `public/_headers`, `/images`, `/css`, `/js` e pagine aggiornate.
2. Confermare che il Worker `my-store` production è associato ai percorsi `/api/*` e `/auth/*` sia sul dominio apex sia su `www`.
3. Verificare redirect HTTPS e host canonico (`www` o apex) nel pannello Cloudflare; il codice assume `https://lapapessavacanze.com`.
4. Eseguire un test reale del calendario e un invio del form con un messaggio di prova concordato, poi verificare la ricezione senza esporre contenuti o segreti nei log.
5. Verificare il feed eventi sul dominio e confermare che la policy CSP Pages consente le funzioni inline della pagina legacy `rss-events.html`. La CSP in `_headers` consente temporaneamente script/style inline per compatibilità; spostare gli inline in file dedicati è la strada per restringerla.
6. Inviare `https://lapapessavacanze.com/sitemap.xml` a Search Console e controllare Pages/Worker headers con browser devtools o scanner dopo il deploy.

### 4. Decisioni commerciali/legali da confermare

- **Tariffe:** il codice assume che il prezzo pacchetto copra le prime 6 notti e le successive siano conteggiate alla tariffa giornaliera esistente, applicando l'alta stagione alle singole notti. Confermare per iscritto questa regola, la fascia bambini, gli extra e se il supplemento quinto ospite è cumulabile col prezzo pacchetto. Il preventivo resta indicativo finché non approvato dal gestore.
- **Soggiorno minimo:** resta il minimo di 3 notti per soggiorni che includono giugno-agosto; confermare che valga anche per le tariffe miste.
- **ID CIN e dati del titolare:** inserire CIN, denominazione legale, eventuale partita IVA e tempi di conservazione approvati da consulente/gestore. Non sono stati inventati o pubblicati valori mancanti.
- **Geografia e schede:** confermare distanze reali, contenuti e orari dei ristoranti, profilo Google Business Profile e diritti/consensi per recensioni e foto prima di aggiungerli.
- **Accesso admin OAuth:** il secret `GOOGLE_AUTH_SETUP_TOKEN` va distribuito fuori banda e rimosso quando non serve; per protezione più forte applicare Cloudflare Access a una route/admin workflow o adottare service account.

## Note operative

- Il feed “oggi” del Comune risponde sia al vecchio path `/it/it/` sia a quello canonico `/it/`; il codice ora usa `/it/`.
- `calendar.css` è ancora usato da `availability.html` e non è codice morto.
- La pagina eventi resta disponibile ma `noindex, follow` e non è più inclusa in sitemap.
- Le immagini diverse dalla hero non sono state convertite in blocco: prima va controllata la resa visiva di ciascun asset.
- Le implementazioni di service-account/JWT, Turnstile, pulizia completa di `style.css`, static rendering delle schede appartamento, WebP di tutta la libreria e traduzioni sono fuori da questa modifica. Le nuove lingue sono state escluse come richiesto.

## Comandi di verifica

```bash
npm test
npm audit --audit-level=high
npx wrangler whoami
npx wrangler secret list --env production
```

`npm test` verifica il codice in locale. I comandi Wrangler e le verifiche Google/Cloudflare richiedono autenticazione e devono essere eseguiti/approvati dal proprietario dell'account.