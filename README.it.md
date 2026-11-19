# Camilla Studio

[English](README.md) · **Italiano**

Interfaccia web moderna per [CamillaDSP](https://github.com/HEnquist/camilladsp) (v4.x),
pensata come un mixer digitale: EQ parametrico con nodi trascinabili direttamente sul
grafico di risposta, meter, fader, mixer/routing, gestione config e dispositivi.
Funziona anche da tablet/iPad.

> Progetto indipendente, non affiliato a CamillaDSP né al suo autore Henrik Enquist.

> **Sicurezza:** Camilla Studio è pensato per la rete locale di casa. Non esporlo mai su Internet
> (niente port forwarding sul router).

> Stato: **v0.9**, uso quotidiano: ascolto (meter e fader), canali, EQ, matrice, pipeline a blocchi,
> dispositivi, gestione config e sezione Sistema (CamillaDSP gestito, volume di sistema bidirezionale).

<p align="center">
  <img src="docs/screenshots/eq.png" alt="Camilla Studio: EQ parametrico con nodi trascinabili sul grafico di risposta" width="100%">
</p>

## Funzioni

- **EQ parametrico sul grafico**: trascini i nodi per cambiare frequenza e guadagno, la rotella per il
  Q; tutti i tipi di filtro di CamillaDSP (campane, shelf, crossover Linkwitz-Riley…), curve singole,
  fase, risposta dei FIR, annulla/ripeti. Le modifiche si sentono subito.
- **Ascolto**: meter di ingressi e uscite in tempo reale con indicatore di picco e contatore di clip, fader Main e Aux
  con mute.
- **Canali**: ogni ingresso e uscita come un canale di mixer, con EQ, ritardo, guadagno e fase a colpo d'occhio.
- **Pipeline a blocchi**: tutta la catena di elaborazione come un grafo, con mixer, filtri e cavi da
  spostare, collegare e modificare; zoom Adatta / Riempi / 1:1, pan e pinch col trackpad.
- **Matrice**: il routing ingressi/uscite come tabella di incroci o come cavi trascinabili.
- **Dispositivi**: frequenza di campionamento, chunksize, dispositivi di cattura e riproduzione scelti
  dall'elenco trovato da CamillaDSP.
- **Config**: salva, duplica, scarica e cambia config; copie di sicurezza automatiche prima di ogni
  sovrascrittura; caricamento dei file di coefficienti FIR.
- **Sistema**: Studio può avviare CamillaDSP nascosto e riavviarlo se si ferma; sincronizzazione nei due
  sensi con il volume di sistema (Windows, Linux con PipeWire/PulseAudio) con mute di sicurezza all'avvio;
  accesso da telefono e tablet con PIN, elenco di indirizzi ammessi e QR code; blocco modifiche; avvio automatico.
- **Layout per telefono e tablet**: non la pagina desktop rimpicciolita, ma viste pensate per il touch.
- Interfaccia in italiano e in inglese.

| Ascolto | Pipeline a blocchi |
|---|---|
| ![Vista Ascolto: meter e fader](docs/screenshots/listen.png) | ![Vista Pipeline: la catena di elaborazione come grafo](docs/screenshots/pipeline.png) |
| **Canali** | **Dispositivi** |
| ![Vista Canali](docs/screenshots/channels.png) | ![Vista Dispositivi](docs/screenshots/devices.png) |
| **Config** | **Sistema** |
| ![Vista Config: config salvate e copie](docs/screenshots/config.png) | ![Vista Sistema: stato](docs/screenshots/system.png) |

**Da telefono**

![Ascolto, EQ e Canali da telefono](docs/screenshots/phone.png)

<sub>Screenshot fatti con una configurazione dimostrativa (un 2.1 con crossover a 80 Hz e correzione ambientale), con l'interfaccia in inglese.</sub>

## Requisiti
- Windows, con [Node.js](https://nodejs.org) 22.18 o superiore (consigliato 24+); l'installer può installarlo con winget.
  Linux, Raspberry Pi e macOS: anteprima, vedi sotto
- CamillaDSP 4.x con websocket attivo (l'installer lo scarica e lo configura; oppure usa il tuo)
- Git

## Installazione rapida
Da una copia fresca del repository:
```bat
git clone https://github.com/gaamd95/Camilla-Studio.git
cd Camilla-Studio
powershell -ExecutionPolicy Bypass -File install.ps1
```
(oppure doppio clic su `install.bat`). L'installer, passo per passo e con conferme:
controlla Node.js; prepara la cartella di CamillaDSP (default `C:\camilladsp`; se esiste già
ne fa prima una copia in `C:\camilladsp_backup_<data>` e non sovrascrive mai config, coeffs
o statefile); scarica CamillaDSP 4.1.3 dalla release ufficiale GitHub (mostra URL e
dimensione, verifica lo SHA256 se disponibile); crea `configs\`, `coeffs\` e `statefile.yml`
(tutto in mute e -30 dB); ti fa scegliere i dispositivi audio (Wasapi/Asio) e genera una
config minima, validata con `camilladsp --check`; scrive `studio.yml` (CamillaDSP gestito da
Studio, sincronizzazione volume attiva); esegue `npm ci` e `npm run build`; propone avvio
automatico e avvio immediato. Si può rilanciare in sicurezza. Log in `data\install.log`.

Opzioni utili:
- `-DryRun` (o `-WhatIf`): mostra cosa farebbe senza modificare nulla
- `-Unattended`: nessuna domanda (con `-Yes` accetta il download); parametri:
  `-InstallDir -CamillaVersion -CaptureType -CaptureDevice -PlaybackType -PlaybackDevice
  -SampleRate -ChannelsIn -ChannelsOut -ChunkSize -Autostart -StartNow -InstallNode`
- `-Lang it|en`: lingua dei messaggi (default: lingua di Windows)
- `-CamillaZip <file.zip>`: installazione offline; `-SkipDownload`: `camilladsp.exe` è già presente
- `-NoDeviceScan`: non elencare i dispositivi (inserimento a mano)

**Passare da una configurazione manuale.** Se usi già `AvviaCamillaDSP.bat` + `volume_sync.py` + CamillaGUI:
chiudili (e togli il loro avvio automatico), **lascia la cartella com'è** e lancia `install.ps1` indicando
quella cartella (`-InstallDir C:\camilladsp`). L'installer ne fa una copia di sicurezza, riconosce config e
statefile esistenti (non crea config nuove) e configura Studio perché avvii lui CamillaDSP e sincronizzi il
volume di Windows al posto di `volume_sync.py`.

- **Quale config viene usata.** L'installer cerca le config nello statefile (`config_path`), nella
  cartella di CamillaDSP e in `configs\`: file `.yml`, `.yaml` e file senza estensione che contengono
  una sezione `devices:`. Se ne trova più di una le elenca e chiede quale usare, proponendo quella
  dello statefile (con `-Unattended` prende quella, altrimenti la prima dell'elenco). Poi controlla che
  i dispositivi di cattura e riproduzione della config esistano su questo PC: se uno manca (per esempio
  un driver ASIO di un altro PC) avvisa e propone di sceglierne un altro (cambia solo la riga
  `device:`, dopo una copia `.bak`) oppure di generare una nuova config minima. Sulla config scelta
  esegue anche `camilladsp --check`. La scelta viene salvata in `statefile.yml` (`config_path`); mute,
  volume e il resto dello statefile restano com'erano.
- **Cambiarla in seguito.** Scegli un'altra config in Studio > Config: CamillaDSP la carica e la salva
  nello statefile, quindi è anche quella usata al prossimo avvio.
- **File senza estensione.** CamillaGUI salva le config esattamente con il nome digitato (per esempio
  `myconfig` invece di `myconfig.yml`). L'installer le trova comunque e propone di aggiungere `.yml`
  (con `-Unattended` avvisa soltanto, non rinomina nulla).
- **Vecchi avvii automatici.** Se CamillaGUI, uno script di sincronizzazione del volume o un `.bat` che
  avvia CamillaDSP partono ancora all'accesso (cartella Esecuzione automatica o chiavi Run del
  registro), il riepilogo lo segnala: toglili a mano. L'installer non li modifica mai.

### Linux, Raspberry Pi e macOS (anteprima)
> Scritto e provato nella CI, **non ancora provato su hardware vero**: i riscontri sono benvenuti.

```sh
git clone https://github.com/gaamd95/Camilla-Studio.git
cd Camilla-Studio
./install.sh
```
Stessi passi e garanzie di `install.ps1` (copia di sicurezza, non sovrascrive mai le config, controllo
SHA256, si può rilanciare, log in `data/install.log`). La cartella di CamillaDSP è `~/camilladsp`;
scarica la build di CamillaDSP adatta alla macchina (linux-amd64, linux-aarch64 per un Raspberry Pi
a 64 bit, linux-armv7, macos-aarch64/amd64). Tipi di dispositivo: Alsa, Pulse (PipeWire) o Jack su
Linux, CoreAudio su macOS. Node.js 22.18+ va installato prima (i pacchetti delle distribuzioni sono
spesso vecchi: vedi [nodejs.org](https://nodejs.org/it/download), oppure `brew install node` su macOS).

Opzioni: `--dry-run`, `--unattended` (`--yes` accetta il download), `--dir`, `--camilla-version`,
`--camilla-archive <file.tar.gz>` (offline), `--skip-download`, `--capture-type/--capture-device`,
`--playback-type/--playback-device`, `--samplerate`, `--channels-in/--channels-out`, `--chunksize`,
`--no-device-scan`, `--autostart`, `--boot`, `--start-now`, `--lang it|en` (`--help` le elenca tutte).

- Avvio: `./start-studio.sh` (nel terminale) oppure `./start-studio.sh --background`
- Avvio automatico: `sh scripts/install-autostart.sh` (servizio utente systemd su Linux, LaunchAgent
  su macOS); con `--boot` su un Raspberry Pi senza schermo parte all'accensione anche senza accedere.
  Si toglie con `sh scripts/uninstall-autostart.sh`
- Sincronizzazione del volume di sistema: Linux con PipeWire o PulseAudio (`pactl`). Non ancora
  disponibile su macOS né su Linux senza server audio
- L'icona nell'area di notifica c'è solo su Windows

## Installazione manuale
```bat
git clone https://github.com/gaamd95/Camilla-Studio.git
cd Camilla-Studio
copy studio.example.yml studio.yml
rem modifica studio.yml con i tuoi percorsi
npm.cmd ci
npm.cmd run build
```
CamillaDSP deve essere avviato con il websocket attivo (es. `camilladsp.exe -p 1234 -a 127.0.0.1 ...`),
oppure imposta `camilladsp.manage: true` in `studio.yml` perché lo avvii Studio.

## Avvio
```bat
start-studio.bat
```
Si apre da solo http://localhost:5010 (la porta si cambia in `studio.yml`).

**Avvio automatico:** `powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1`
(opzione `-OpenBrowser`); si toglie con `scripts\uninstall-autostart.ps1`.

**Collegamento sul desktop:** `powershell -ExecutionPolicy Bypass -File scripts\install-desktop-shortcut.ps1`
(opzione `-StartMenu` per metterlo anche nel menu Start; `-Remove` lo toglie). Doppio clic per
riaprire Studio dopo averlo chiuso: se è spento lo avvia, poi apre il browser. L'installer lo
propone alla fine.

**Icona nell'area di notifica:** doppio clic apre Studio; il menu permette di sincronizzare il volume,
riavviare CamillaDSP o uscire.

## Aggiornare
```bat
git pull
npm.cmd ci
npm.cmd run build
```

## Disinstallazione
- Avvio automatico: `scripts\uninstall-autostart.ps1`; collegamento sul desktop: `scripts\install-desktop-shortcut.ps1 -Remove`; poi "Spegni Studio" dalla vista Sistema.
- Cancella la cartella del repository (contiene anche `studio.yml` e `data\`).
- La cartella di CamillaDSP (`C:\camilladsp`) e le sue copie `_backup_*` non vengono mai toccate
  dall'installer: cancellale a mano solo se non ti servono più.
- Node.js, se l'hai installato con winget: `winget uninstall OpenJS.NodeJS.LTS`.

## Guida all'uso

### Barra laterale
| Voce | A cosa serve |
|---|---|
| Ascolto | Meter e fader in tempo reale |
| Canali | Ingressi e uscite: nomi, guadagno, mute, fase |
| EQ | Equalizzatore parametrico sul grafico di risposta |
| Matrice | Routing ingressi/uscite: vista **Tabella** (incroci) o **Cavi** (collegamenti trascinabili) |
| Pipeline | La catena di elaborazione a blocchi |
| Dispositivi | Schede audio, frequenza di campionamento, buffer |
| Config | Salvataggio, backup e cambio di configurazione |
| Sistema | Stato, volume di Windows, accesso remoto, avvio, preferenze |

### Pipeline
- **Clic sinistro** su un blocco: se contiene un EQ si apre la finestra EQ; i filtri con un solo valore
  (guadagno, ritardo...) si modificano direttamente, anche con la rotella.
- **Tasto destro**: impostazioni del blocco.
- **Tieni premuto** e trascina: sposta il blocco.
- **+ Blocco** aggiunge un blocco; i **cavi** collegano i blocchi tra loro; sono possibili blocchi **multicanale**.
- **Snap** allinea i blocchi alla griglia. **Vista elenco**: la stessa catena come elenco.

### EQ
- Ogni **nodo** è un filtro: trascinalo sul grafico per frequenza e guadagno.
- **Rotella** sul nodo: cambia il Q. **Shift** + rotella o trascinamento: regolazione fine.
- **Doppio clic** sul grafico: aggiunge un nodo; doppio clic su un nodo: ne apre le impostazioni.
- **Main** agisce su tutte le uscite; le singole **uscite** hanno il proprio EQ.

### Config
- **Salva** scrive la configurazione attiva; prima di sovrascrivere si crea un **backup** (in `data/backups`).
- Il **menu config** nella barra di stato permette di cambiare configurazione e di ripristinare un backup.

### Dispositivi
Le modifiche sono una **bozza**: nulla cambia finché non premi **Applica** (CamillaDSP viene ricaricato).

### Sistema
La vista è divisa in cinque sotto-schede (si ricorda l'ultima aperta su ogni dispositivo):

| Scheda | Contenuto |
|---|---|
| Stato | Stato di Studio e CamillaDSP, log, avvio/arresto/riavvio di CamillaDSP gestito, **Togli mute**, **Spegni Studio** |
| Volume | Sincronizzazione del volume di Windows; le modifiche si confermano con **Applica** |
| Accesso remoto | Accesso da altri dispositivi della rete (vedi sotto) |
| Avvio | Opzioni di avvio di Studio |
| Preferenze | Preferenze di questa interfaccia, tra cui la **lingua** (italiano o inglese, di default quella del browser) e la **pagina iniziale** (per browser, predefinita Ascolto); si confermano con **Applica** |

- **Volume di Windows**: il volume master della scheda predefinita pilota il fader scelto in `studio.yml`
  (`target`). La scala è lineare: 0% = silenzio, subito sopra lo 0% = `db_min`, 100% = `db_max`
  (default -60 / 0 dB; limiti da -80 a +10).
- **Bidirezionale** (acceso di default): muovere il fader Main in Studio cambia anche il volume e il mute
  di Windows (mai sotto l'1%, perché 0 vale silenzio). Si spegne dall'interruttore o con
  `volume_sync.bidirectional: false` in `studio.yml`.
- **Mute all'avvio**: finché il volume di Windows non è stato letto e inviato, il suono resta muto.
  Se resta muto (volume non letto, timeout) usa **Togli mute**.
- **CamillaDSP gestito**: Studio avvia `camilladsp.exe` nascosto e lo riavvia se cade.
- **Aggiornamenti**: una volta al giorno Studio chiede a GitHub l'ultima release (richiesta anonima, nessun
  dato personale) e il pannello **Aggiornamenti** in Stato indica se c'è una nuova versione, con un pallino
  sulla voce Sistema del menu. Si spegne con l'interruttore **Controlla gli aggiornamenti** oppure avviando
  Studio con la variabile d'ambiente `STUDIO_NO_UPDATE_CHECK=1`.

### Accesso da altri dispositivi (telefono, tablet)
In **Sistema > Accesso remoto** scegli una modalità: «Solo questo PC» (predefinita), «Tutti i dispositivi
della rete» oppure «Solo indirizzi IP consentiti» (elenco di IP o reti, per esempio `192.168.1.50` o
`192.168.1.0/24`). Puoi aggiungere un PIN (4-12 cifre) che i dispositivi remoti inseriscono una volta; il PC
che ospita Studio non lo richiede mai. Il pannello mostra gli indirizzi da aprire (`http://<ip-del-pc>:5010`).
La scelta è salvata in `data/state.json`, ha la precedenza su `bind_address` di `studio.yml` e si applica
subito: Studio chiude e riapre solo il listener HTTP sulla stessa porta, senza riavviare CamillaDSP né il
volume sync. Le impostazioni si cambiano solo dal PC.

Se il telefono non si collega, consenti Node.js nel Firewall di Windows (reti private): «Consenti app
tramite Windows Defender Firewall» > «Modifica impostazioni» > «Consenti un'altra app…» > `node.exe` >
spunta «Privata». Studio non modifica il firewall. Ricorda: solo rete locale, mai Internet.

### Tablet e iPad
L'interfaccia è utilizzabile col tocco. Per un aspetto a schermo intero usa **Condividi > Aggiungi alla
schermata Home** (Safari). Gesti:
- **Pizzica** per lo zoom e **due dita** per spostare la vista (grafici, matrice a cavi, pipeline)
- **Doppio tocco**: adatta la vista all'area
- **Pressione lunga** = clic destro (impostazioni del blocco)
- **Cavi**: tocca una porta d'uscita, poi una porta d'ingresso per collegarle
- Campi numerici con pulsanti **-/+** per regolare i valori senza tastiera

### Blocco modifiche
Il lucchetto nella barra in alto (valido per tutte le pagine e dispositivi, salvato in `data/state.json`)
impedisce ogni modifica a config, file e processo CamillaDSP, sia dall'interfaccia sia sul server (comandi
rifiutati, route REST con 423). Restano consentiti ascolto, volume e mute.

### Risoluzione dei problemi
| Problema | Cosa fare |
|---|---|
| Dopo un aggiornamento l'interfaccia sembra vecchia | Ricarica con **Ctrl+F5** |
| "Porta occupata" / non parte | Studio è ad istanza unica: è già in esecuzione (icona nell'area di notifica); usa "Spegni Studio" o cambia `port` in `studio.yml` |
| CamillaDSP orfano (processo rimasto dopo la chiusura) | Termina `camilladsp.exe` da Gestione attività e riavvia Studio |
| Suono muto all'avvio | Vista Sistema: controlla il volume letto, poi **Togli mute** |
| Il telefono/tablet non si collega | Controlla la modalità in Accesso remoto e il Firewall di Windows (vedi sopra) |
| Qualcosa non va | Guarda i log in `data/` (`studio.log`, `camilladsp.log`) o dalla vista Sistema |
| `npm` non risponde in PowerShell | Usa `npm.cmd` |

## Sviluppo
```bat
npm.cmd run dev    rem backend (riavvio automatico) + Vite su http://localhost:5173
npm.cmd test       rem test con Vitest
npm.cmd run build  rem controllo dei tipi + build in dist/
npm.cmd start      rem avvia il server sulla build
```
- `server/`: backend Node + Fastify (TypeScript eseguito direttamente da Node): serve `dist/`,
  espone `/api/health` e `/api/settings`, e fa da ponte websocket `/ws` verso CamillaDSP
  (una connessione dedicata per ogni browser).
- `src/`: interfaccia React + TypeScript (Vite).
- `test/`: test Vitest.

Camilla Studio può convivere con la CamillaGUI ufficiale: non la modifica e non la sostituisce.

## Sostieni il progetto
Camilla Studio è gratuito e open source, fatto nel tempo libero. Se ti è utile e ti va, puoi
offrirmi un caffè su [PayPal](https://paypal.me/AGCREATIONSIT). Aiutano anche le segnalazioni di
bug, le idee e una stella su GitHub.

## Licenza
GPL-3.0, vedi [LICENSE](LICENSE).
