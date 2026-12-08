# MTG Budget Planner — Specifica

App personale (un solo utente) per gestire la collezione di Magic: The Gathering,
pianificare gli acquisti con un budget mensile e supportare le vendite.
Usabile da PC e da telefono (PWA installabile). Costo di esercizio: **0 €**.

## Principi guida

1. **Finisci prima di iniziare.** Un mazzo al 70% non vale nulla in torneo: il piano
   privilegia il completamento dei mazzi a breve termine.
2. **Mai pagare due volte la stessa carta.** Non si suggerisce una stampa che andrà
   poi sostituita con quella preferita.
3. **Le carte condivise valgono di più.** Una carta usata da più mazzi (es. fetchland
   Modern/Legacy/Pioneer) pesa di più nella priorità e si conta una sola volta.
4. **I numeri li calcola il codice.** Logica deterministica e riproducibile.
5. **L'app è la fonte di verità** per collezione, acquisti, vendite e budget.
   Manabox è solo una destinazione di export (e una sorgente di import iniziale).

## Formati e regole di edizione

| Formato  | Regola di edizione                                 |
|----------|----------------------------------------------------|
| Standard | qualsiasi stampa (la più economica)                |
| Pioneer  | qualsiasi stampa (la più economica)                |
| Modern   | old frame (1993/1997) **oppure** full art, non foil |
| Legacy   | old frame (1993/1997) **oppure** full art, non foil |

- Nessun proxy: tutte le carte dei mazzi vanno possedute (o prese in prestito).
- **Le regole di edizione valgono solo per i nuovi acquisti** (decisione del 2026-12).
  Le copie già possedute coprono sempre il mazzo, qualunque stampa o finitura (foil
  comprese). Le sostituzioni estetiche finiscono in una lista separata, facoltativa e
  a bassa priorità, mai nel piano acquisti.
- **Eccezioni per carta**: una regola specifica su una singola carta prevale su quella
  di formato (es. "Polluted Delta: qualsiasi stampa").
- Identità della carta = `oracle_id` di Scryfall (carta funzionale), non la stampa.
- Le stampe ammesse si determinano dagli attributi Scryfall `frame`, `full_art`,
  `finishes`.

## Fase 1 — Cuore dell'app

### Collezione
- Voce di collezione: stampa (Scryfall ID), foil/non foil, condizione, lingua,
  quantità, prezzo pagato, data.
- Aggiunta manuale rapida da telefono: ricerca per nome con autocompletamento,
  scelta della stampa tramite immagine, condizione/lingua/foil/quantità.
- Rimozione e modifica.
- Ricerca e filtri, valore totale della collezione.
- Storico di ogni movimento (aggiunta, rimozione, acquisto, vendita, prestito).
- Stati di disponibilità di una copia: **disponibile**, **riservata** (venduta ma non
  ancora spedita), **prestata** (data in prestito ad altri).

### Manabox
- Import CSV iniziale completo (baseline).
- Import di lotti successivi (aggiunte).
- Riconciliazione: confronto tra un export completo di Manabox e la collezione
  dell'app, con elenco delle differenze (nessuna correzione automatica).
- Export verso Manabox: completo **e** solo modifiche dall'ultimo export
  (file aggiunte + file rimozioni). Include solo carte ricevute.
- Da verificare prima dell'implementazione dell'export: il comportamento dell'import
  di Manabox (sostituisce o somma?) con una prova su 2–3 carte.

### Prezzi di acquisto
- I "Purchase price" importati da Manabox **non** sono i prezzi pagati (Manabox li
  compila col prezzo di mercato): restano come riferimento, senza calcolo del guadagno
  sulle carte già possedute e sugli ordini importati.
- Da qui in avanti il prezzo reale nasce solo dagli acquisti registrati nell'app
  (ordini o aggiunta manuale col prezzo pagato).

### Ordini in arrivo
- Ordine: fonte/venditore, data, costo carte, spedizione, codice di tracciamento.
- Stati: ordinato → spedito → ricevuto; oppure problema (carta errata, mancante, rimborso).
- Righe: stampa, quantità, prezzo, condizione, lingua.
- Ricezione per riga (anche parziale): le carte ricevute entrano in collezione.
- Il budget registra la spesa **all'ordine**, non alla consegna.
- Le carte in arrivo contano come coperte nel calcolo delle mancanti
  (mazzo "completo, in attesa di consegna").

### Vendite in uscita
- Vendita registrata: carta riservata fino alla spedizione, poi rimossa dalla collezione.
- Il ricavato netto (tolte commissioni e spedizione) entra nella busta scelta.

### Prestiti
- In entrata: carta, persona, data, scadenza. Copre il mazzo ma appare
  "da restituire"; promemoria di restituzione (es. dopo la rotazione).
- In uscita: la copia resta in collezione ma non è disponibile.

### Prezzi
- Fonte: Scryfall (prezzo `eur` = trend Cardmarket; `eur_foil`, `usd` per completezza).
- Minimo Cardmarket dal listino pubblico giornaliero (`price_guide_1.json`, ~27 MB, senza CORS),
  collegato con `cardmarket_id`. Il minimo vale per qualsiasi condizione e lingua e non
  include la spedizione. Il piano usa il minimo (o il trend, a scelta); se manca, il trend.
  Il browser lo riceve tramite il Worker, che lo inoltra senza leggerlo.
- Aggiornamento giornaliero automatico per le carte possedute, in arrivo o necessarie.
- Storico prezzi salvato (medie 7/30 giorni, tendenza).

### Mazzi
- Import lista in formato testo (`4 Nome Carta`, sezione `Sideboard`).
- Attributi: formato, stato (attivo / futuro), priorità, data obiettivo (torneo).
- Terre base escluse dal calcolo.

### Carte mancanti
- Per mazzo: percentuale di completamento e costo per completarlo.
- Carte condivise contate una sola volta tra i mazzi (le copie si spostano tra mazzi
  di formati diversi).
- Qualsiasi copia posseduta copre il fabbisogno; la regola di edizione decide solo
  quale stampa suggerire per le copie mancanti.

### Rotazione Standard
- Calendario dei set in Standard con data di uscita (fonte automatica, es.
  whatisinstandard.com, oppure inserimento manuale).
- Legalità residua di una carta = la più lunga tra le sue stampe in set ancora in Standard
  (una ristampa allunga la vita).
- **Costo per mese di gioco** = prezzo / mesi di legalità residua.
- Consiglio (soglia "a breve" configurabile, default 4 mesi):
  - ruota a breve e non serve a nessun altro mazzo → **non comprare, fattela prestare**;
  - ruota a breve ma serve in Pioneer/Modern → **compra dopo la rotazione** (avviso prezzo);
  - non ruota a breve → acquisto normale, con costo per mese indicato.

### Budget (registro di movimenti)
- Budget mensile di partenza: 200 €, modificabile mese per mese.
- Entrate extra (vendite, regali, premi): assegnate a una busta, default "lungo termine".
- Uscite: acquisti (all'ordine).
- Il budget non speso passa al mese successivo, per busta.
- Buste: **breve termine** (mazzi attivi), **lungo termine** (mazzi futuri, es. Legacy),
  **occasioni**. Percentuali configurabili in base alla fase (default 60/30/10).

### Piano acquisti mensile
- Punteggio: urgenza × impatto sul completamento × numero di mazzi che usano la carta
  ÷ prezzo; penalità per rotazione imminente.
- Regola "finisci prima di iniziare": la busta lungo termine si sblocca solo se i
  mazzi a breve sono completi, salvo scelta esplicita.
- Ogni proposta mostra il motivo.

## Fase 2 — Vendite e mercato
- **Assistente prezzo di vendita**: trend e storico, sconto per condizione, inserimento
  manuale dei 3–5 prezzi più bassi visti su Cardmarket → prezzo competitivo suggerito e
  netto incassato (commissioni + spedizione assicurata); confronto con buylist negozio.
  Controllo che la carta non serva a un mazzo pianificato.
- **Scambio di stampa** (es. vendere Polluted Delta costose per prenderne di più
  economiche): vendita + acquisto come un'unica operazione, con netto e busta di
  destinazione; consiglio di acquistare le copie economiche prima o insieme alla vendita.
- **Carte da vendere**: non presenti in nessun mazzo attivo/futuro e sopra una soglia
  di valore (default 5 €).
- **Avviso pre-rotazione**: carte possedute che escono dallo Standard e non servono altrove.
- **Avvisi prezzo**: carte necessarie sotto la media, carte possedute in forte salita.
- **Wishlist** con prezzo obiettivo.

## Fuori scope
- Scanner fotocamera.
- Più utenti / account.
- Integrazione diretta con l'API Cardmarket (chiusa) o scraping (contro i termini d'uso).

## Architettura (gratuita)
- **Cloudflare Worker** con static assets: interfaccia PWA responsive + API (TypeScript).
- **Cloudflare D1**: database (SQLite).
- Il piano gratuito dei Worker concede **10 ms di CPU e 50 sottorichieste** per
  esecuzione (anche per i cron): il Worker si limita a leggere/scrivere su D1.
- **Scryfall dal browser** (CORS consentito): import e ricerche interrogano Scryfall
  dal client e mandano al Worker dati compatti, a blocchi da 75 carte.
- **GitHub Actions** (gratuito): aggiornamento prezzi giornaliero
  (`scripts/refresh-prices.ts`), scrive su D1 con wrangler.
- **Cloudflare Access**: login solo per il proprietario (codice via e-mail).
- Backup giornaliero del database.
- Da verificare all'avvio: limiti correnti del piano gratuito (D1, Workers, Cron, Access).
- Scryfall: rispettare le linee guida (User-Agent, ~10 richieste/s, endpoint
  `/cards/collection` a blocchi di 75).

## Dati iniziali da fornire
- Export CSV completo da Manabox.
- Liste dei mazzi (attivi e futuri), con formato e priorità.
- Polluted Delta: stampa, condizione, lingua.
