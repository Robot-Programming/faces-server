# Questionario per Natale

[![Build and publish Docker image](https://github.com/Robot-Programming/faces-server/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/Robot-Programming/faces-server/actions/workflows/docker-publish.yml)
[![GHCR image](https://img.shields.io/badge/ghcr.io-faces--server-blue?logo=docker)](https://github.com/Robot-Programming/faces-server/pkgs/container/faces-server)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Progressive web app (Flask) per raccogliere, da più utenti, l'etichettatura
di bitmap 128x64 B/N raffiguranti una coppia di occhi (sopracciglia,
palpebra, pupilla) con l'espressione/emozione che rappresentano. Include
anche un'utilità per convertire immagini PNG/TIFF in bitmap 128x64 1-bit
da mostrare su un OLED 0.96" collegato a un ESP32-C3.

## Struttura

```
app/
  __init__.py       app Flask e route
  bitmap_gen.py      genera la libreria di bitmap occhi (static/bitmaps/)
  convert.py          conversione PNG/TIFF -> bitmap 1-bit per OLED SSD1306
design/
  reference/            mockup di riferimento per i 3 livelli (A/B/C)
templates/
  index.html           pagina principale (header, sidebar, faccia corrente)
static/
  css/style.css
  js/app.js            sessione, avanzamento, multi-selezione, coda offline
  js/service-worker.js cache per funzionamento offline
  data/expressions.json  dizionario espressioni (parola + descrizione)
  bitmaps/              bitmap generate + manifest.json
data/
  labels.csv            dataset etichettato (creato al primo salvataggio)
run.py                   entry point locale
Dockerfile, requirements.txt
```

## Avvio locale

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# genera la libreria di bitmap (una volta, o quando cambiano i parametri)
python -m app.bitmap_gen

python run.py
```

L'app è su `http://127.0.0.1:5000`. Se la porta 5000 è occupata (su macOS
spesso da AirPlay Receiver), avviare su un'altra porta, es.:

```bash
python -c "from app import create_app; create_app().run(host='127.0.0.1', port=5050)"
```

## Funzionamento

- Ogni browser/dispositivo genera un **session id** (UUID, in `localStorage`),
  mostrato nell'header; identifica l'utente nel dataset (`user_id`) e isola
  il suo avanzamento da quello di altri utenti sullo stesso dispositivo.
- Ad ogni sessione vengono proposte tutte le 45 facce, una alla volta, in
  grande formato nella finestra centrale, nello stesso ordine del
  manifest.
- Per la faccia mostrata, l'utente seleziona una o più voci dalla sidebar
  (click = toggle on/off; più voci possono restare selezionate insieme).
  Le espressioni **non si escludono mai** tra una faccia e l'altra: restano
  sempre tutte disponibili per ogni faccia.
- È sempre presente in fondo alla lista la voce speciale **"Nessuna
  espressione"**, esclusiva rispetto alle altre: selezionandola si sblocca
  "Prossimo" senza salvare alcuna etichetta per quella faccia.
- Il pulsante "Prossimo" resta disabilitato finché non è selezionata
  almeno una voce (reale o "Nessuna espressione"). Al click si passa alla
  faccia successiva; dopo la 45ª compare una schermata di fine sessione
  con il riepilogo del numero di associazioni salvate.
- Ogni selezione/deselezione di una voce genera subito un record
  (salvataggio o annullamento), accodato (`localStorage`) e inviato al
  server (`POST`/`DELETE /api/labels`) appena c'è connessione, o al click
  su "Sincronizza". Se per una faccia si scelgono 3 espressioni, vengono
  salvati 3 record con lo stesso `bitmap_id` e `expression` diverse.
- Il pulsante "Nuova sessione" genera un nuovo session id e riporta il
  questionario alla prima faccia, azzerando le selezioni.
- Le bitmap vengono conservate (vedi sotto) per il riuso futuro sulla
  trasposizione su OLED/ESP32-C3, anche se questo non è nello scopo
  attuale dell'app.

## Generazione delle bitmap occhi

`app/bitmap_gen.py` disegna ogni bitmap proceduralmente (PIL), secondo
misure esatte fornite su un canvas di riferimento 256×128pt, scalate di
un fattore 4 per la risoluzione di lavoro (1024×512px, nessun downscale
a 128×64 in questa fase):

| Elemento                              | Misura (pt, su BG 256×128) |
|----------------------------------------|------------------------------|
| Bbox sopracciglia (entrambe)            | 230 × 30                    |
| Diametro pupilla                        | 25                           |
| Diametro globo oculare                  | 85                           |
| Bbox dei due globi (entrambi)           | 201 × 85                    |
| Centro bbox sopracciglia vs centro BG   | Y = -45 (sopra il centro)   |
| Centro di ciascun globo vs centro BG    | X = ±55                      |
| Spostamento pupilla dal centro globo    | 20, nelle 4 direzioni cardinali |

- **A — apertura palpebra** (3 varianti: A1 35%, A2 70%, A3 100% del
  globo visibile): maschera a fascia orizzontale sul cerchio pieno del
  globo (diametro fisso 85pt).
- **B — sopracciglia** (3 varianti: B1 preoccupato, B2 arrabbiato,
  B3 neutro): arco morbido disegnato entro il bbox fisso dato,
  posizionato 45pt sopra il centro verticale: **non tocca mai il
  bulbo**, in nessuna delle 9 combinazioni con A.
- **C — posizione pupilla** (5 varianti: destra, sinistra, basso, alto,
  centro): cerchio pieno di diametro 25pt, spostato di 20pt dal centro
  del globo nella direzione data, clippato sulla maschera A: **non
  tocca mai il bordo del bulbo**.

Tutte le 3 × 3 × 5 = 45 combinazioni vengono generate come bitmap
accoppiate (occhio sinistro e destro), salvate in `static/bitmaps/`
insieme a `manifest.json`. La cartella `design/reference/` conserva i
mockup originali usati come riferimento iniziale, non più usati dal
generatore attuale.

## API

| Metodo | Percorso           | Descrizione                                   |
|--------|--------------------|------------------------------------------------|
| GET    | `/api/expressions` | Dizionario espressioni                          |
| GET    | `/api/bitmaps`      | Manifest delle bitmap disponibili               |
| POST   | `/api/labels`       | Salva un'etichetta `{bitmap_id, expression, user_id}` |
| DELETE | `/api/labels`       | Annulla un'etichetta `{bitmap_id, expression, user_id}` |
| POST   | `/api/convert`      | Converte un file immagine (`file`) in bitmap 128x64 per OLED |

`data/labels.csv` è un log append-only (`timestamp, user_id, bitmap_id,
expression, action`), con `action` pari a `saved` o `removed`: annullare
un'assegnazione aggiunge una riga di segno opposto invece di modificare
la cronologia.

## Conversione per OLED/ESP32-C3

`app/convert.py` ridimensiona l'immagine caricata a 128x64, la binarizza e
la impacchetta nel formato a pagine usato dai controller tipo SSD1306
(8 pagine da 128 byte), pronta per il framebuffer dell'OLED 0.96"
collegato a un ESP32-C3.

## Docker

L'immagine viene buildata e pubblicata automaticamente su **GitHub
Container Registry** (`ghcr.io/robot-programming/faces-server`) a ogni
push su `main` (vedi `.github/workflows/docker-publish.yml`).

### Installare sul server (senza clonare il codice)

Basta copiare `docker-compose.yml` sul server (non serve il resto del
repo):

```bash
docker compose up -d
```

Questo scarica l'immagine già pronta da ghcr.io, espone l'app sulla
porta **5050** e conserva `data/labels.csv` nella cartella `./data`
accanto al `docker-compose.yml` (bind mount), così il dataset sopravvive
a riavvii/aggiornamenti ed è facile da ispezionare/fare backup
direttamente sul server (es. `~/faces/data/labels.csv`).

Per aggiornare alla versione più recente pubblicata:

```bash
docker compose pull
docker compose up -d
```

> Se il package su ghcr.io è privato, sul server va fatto prima
> `docker login ghcr.io` con un Personal Access Token GitHub con
> permesso `read:packages`.

### Build locale (sviluppo)

```bash
docker compose -f docker-compose.build.yml up -d --build
```

oppure, senza compose:

```bash
docker build -t faces-server .
docker run -p 5050:5050 -v $(pwd)/data:/app/data faces-server
```

La cartella `data/` (bind mount) conserva il dataset etichettato fuori
dal container.

## Licenza

Distribuito con licenza [MIT](LICENSE).
