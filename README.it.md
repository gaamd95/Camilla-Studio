# Camilla Studio

[English](README.md) · **Italiano**

[![Ultima versione](https://img.shields.io/github/v/release/gaamd95/Camilla-Studio?label=versione)](https://github.com/gaamd95/Camilla-Studio/releases/latest)
[![Licenza: GPL-3.0](https://img.shields.io/badge/licenza-GPL--3.0-blue)](LICENSE)
[![Aiutami a pagare l'AI su PayPal](https://img.shields.io/badge/%F0%9F%A4%96%20Aiutami%20a%20pagare%20l%27AI-PayPal-ffb000?logo=paypal&logoColor=white)](https://paypal.me/AGCREATIONSIT)

Interfaccia web moderna per [CamillaDSP](https://github.com/HEnquist/camilladsp) (v4.x),
pensata come un mixer digitale: EQ parametrico con nodi trascinabili direttamente sul
grafico di risposta, meter, fader, strisce d'ingresso e d'uscita, mixer/routing, tutta la pipeline
come grafo, gestione config e dispositivi. Funziona anche da telefono, tablet e iPad.

> Progetto indipendente, non affiliato a CamillaDSP né al suo autore Henrik Enquist.

> **Sicurezza:** Camilla Studio è pensato per la rete locale di casa. Non esporlo mai su Internet
> (niente port forwarding sul router).

> **Ti piace?** Camilla Studio è gratuito e fatto nel tempo libero. Se ti è utile, puoi
> [aiutarmi a pagare l'AI su PayPal](https://paypal.me/AGCREATIONSIT) 🤖. Grazie!

<p align="center">
  <img src="docs/screenshots/eq.png" alt="Camilla Studio: EQ parametrico con nodi trascinabili sul grafico di risposta" width="100%">
</p>

## Novità della 0.12

- **Strisce d'ingresso**: mute, guadagno e polarità per ogni ingresso, prima del mixer. Muti L per
  ascoltare o misurare solo R, senza toccare il mixer.
- **Collegamento stereo**: due ingressi o due uscite collegati in coppia come su una console: mute,
  fader e incroci della matrice si muovono insieme.
- **Un solo mute per uscita**: i pulsanti M di Canali, Matrice e Pipeline mostrano sempre lo stesso stato.
- **Bypass nativo**: mettere in bypass un filtro dentro un'entità lo spegne al suo posto; il blocco
  tiene i suoi cavi.

Tutte le modifiche sono nel [changelog](CHANGELOG.md) (in inglese).

## Funzioni

- **EQ parametrico sul grafico**: trascini i nodi per cambiare frequenza e guadagno, la rotella per il
  Q; tutti i tipi di filtro di CamillaDSP (campane, shelf, crossover Linkwitz-Riley…), curve singole,
  fase, risposta dei FIR, annulla/ripeti. Le modifiche si sentono subito.
- **Ascolto**: meter di ingressi e uscite in tempo reale con indicatore di picco e contatore di clip,
  fader Main e Aux con mute, e il brano che il PC sta suonando.
- **Canali**: ogni ingresso e uscita come un canale di mixer, con EQ, ritardo, guadagno e fase a colpo
  d'occhio; strisce d'ingresso prima del mixer; collegamento stereo di due canali qualsiasi; un solo
  stato di mute in tutte le pagine.
- **Pipeline**: tutta la catena di elaborazione come un grafo, con mixer, filtri e cavi da spostare,
  collegare e modificare; entità con nome disegnate come cornici, filtri raggruppati per tipo, bypass
  sul posto, disposizione automatica e una vista elenco della stessa catena.
- **Filtri**: tutti i filtri della config in una pagina, con ricerca e azioni su più filtri (crea
  un'entità, copia su altri canali, duplica, elimina).
- **Matrice**: il routing ingressi/uscite come tabella di incroci o come cavi trascinabili, con mute
  di ingressi e uscite.
- **Dispositivi**: frequenza di campionamento, chunksize, dispositivi di cattura e riproduzione scelti
  dall'elenco trovato da CamillaDSP.
- **Config**: salva, duplica, scarica e cambia config; copie di sicurezza automatiche prima di ogni
  sovrascrittura; caricamento dei file di coefficienti FIR.
- **Sistema**: Studio può avviare CamillaDSP nascosto e riavviarlo se si ferma; sincronizzazione nei due
  sensi con il volume di sistema (Windows, macOS, Linux con PipeWire/PulseAudio) con mute di sicurezza all'avvio;
  accesso da telefono e tablet con PIN, elenco di indirizzi ammessi e QR code; blocco modifiche; avvio
  automatico; controllo aggiornamenti.
- **Layout per telefono e tablet**: non la pagina desktop rimpicciolita, ma viste pensate per il touch.
- Interfaccia in italiano e in inglese.

| Canali | Pipeline |
|---|---|
| ![Canali: strisce d'ingresso e d'uscita, collegamento stereo](docs/screenshots/channels.png) | ![Pipeline: la catena di elaborazione come grafo](docs/screenshots/pipeline.png) |
| **Ascolto** | **Matrice** |
| ![Ascolto: meter, fader e brano in riproduzione](docs/screenshots/listen.png) | ![Matrice: tabella del routing con mute di ingressi e uscite](docs/screenshots/matrix.png) |
| **Filtri** | **Pipeline, vista elenco** |
| ![Filtri: tutti i filtri della config](docs/screenshots/filters.png) | ![Pipeline, vista elenco](docs/screenshots/pipeline-list.png) |
| **Dispositivi** | **Sistema** |
| ![Dispositivi](docs/screenshots/devices.png) | ![Sistema: stato](docs/screenshots/system.png) |

**Da telefono**

<p>
  <img src="docs/screenshots/phone-listen.png" alt="Ascolto da telefono" width="32%">
  <img src="docs/screenshots/phone-eq.png" alt="EQ da telefono" width="32%">
  <img src="docs/screenshots/phone-channels.png" alt="Canali da telefono" width="32%">
</p>

<sub>Screenshot fatti con una configurazione dimostrativa (un 2.1 più un'uscita aux, con crossover a
80 Hz e correzione ambientale) e un CamillaDSP finto, con l'interfaccia in inglese. Si rifanno con
`node scripts/screenshots.mjs`.</sub>

**Guida completa a tutte le pagine: [docs/guide.it.md](docs/guide.it.md).**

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

**Passare da una configurazione manuale.** Se avvii già CamillaDSP a mano (uno script di avvio, uno script per il volume, CamillaGUI):
chiudili (e togli il loro avvio automatico), **lascia la cartella com'è** e lancia `install.ps1` indicando
quella cartella (`-InstallDir C:\camilladsp`). L'installer ne fa una copia di sicurezza, riconosce config e
statefile esistenti (non crea config nuove) e configura Studio perché avvii lui CamillaDSP e sincronizzi il
volume di Windows al posto del tuo vecchio script per il volume.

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
- macOS: CamillaDSP ha bisogno del permesso Microfono anche per catturare da un dispositivo virtuale
  come BlackHole. Con l'avvio automatico, consentilo quando macOS lo chiede per "Camilla Studio"
  (servono gli strumenti da riga di comando: `xcode-select --install`)
- Sincronizzazione del volume di sistema: Linux con PipeWire o PulseAudio (`pactl`), macOS con gli
  strumenti da riga di comando. Su macOS è spenta finché non la attivi in Sistema: BlackHole abbassa già
  l'audio che lo attraversa con il volume del Mac, e i due effetti si sommerebbero. Non disponibile su
  Linux senza server audio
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
Dalla versione 0.13: **Sistema > Stato > Aggiorna ora**. Studio installa la nuova versione e si
riavvia da solo, senza fermare CamillaDSP (vedi la [guida](docs/guide.it.md#sistema)).

A mano, o da una versione precedente:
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

La guida, con uno screenshot di ogni pagina, è in [docs/guide.it.md](docs/guide.it.md): Ascolto,
Canali (strisce d'ingresso, mute, collegamento stereo), EQ, Matrice, Pipeline (entità, bypass, vista
elenco), Filtri, Dispositivi, Config, Sistema, telefono e tablet, accesso remoto, blocco modifiche e
risoluzione dei problemi.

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
aiutarmi a pagare l'AI:

[![Aiutami a pagare l'AI su PayPal](https://img.shields.io/badge/%F0%9F%A4%96%20Aiutami%20a%20pagare%20l%27AI-PayPal-ffb000?logo=paypal&logoColor=white)](https://paypal.me/AGCREATIONSIT)

Aiutano anche le segnalazioni di bug, le idee e una stella su GitHub.

## Licenza
GPL-3.0, vedi [LICENSE](LICENSE).
