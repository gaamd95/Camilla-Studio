# Camilla Studio

Interfaccia web moderna per [CamillaDSP](https://github.com/HEnquist/camilladsp) (v4.x),
pensata come un mixer digitale: EQ parametrico con nodi trascinabili direttamente sul
grafico di risposta, meter, fader, mixer/routing, gestione config e dispositivi.

> Stato: in sviluppo — **v0.1 (M1)**: meter, fader (in sola lettura) e barra di stato.
> EQ grafico, mixer, pipeline, gestione delle config e dispositivi arrivano con le prossime tappe.

## Installazione rapida
Su Windows, da una copia fresca del repository (serve solo Node.js 22.18+, l'installer
puo' installarlo con winget dopo la tua conferma):
```bat
git clone https://github.com/gaamd95/Camilla-Studio.git
cd Camilla-Studio
powershell -ExecutionPolicy Bypass -File install.ps1
```
(oppure doppio clic su `install.bat`). L'installer, passo per passo e con conferme:
controlla Node.js; prepara la cartella di CamillaDSP (default `C:\camilladsp`; se esiste gia'
ne fa prima una copia in `C:\camilladsp_backup_<data>` e non sovrascrive mai config, coeffs
o statefile); scarica CamillaDSP 4.1.3 dalla release ufficiale GitHub (mostra URL e
dimensione, verifica lo SHA256 se disponibile); crea `configs\`, `coeffs\` e `statefile.yml`
(tutto in mute e -30 dB); ti fa scegliere i dispositivi audio (Wasapi/Asio) e genera una
config minima, validata con `camilladsp --check`; scrive `studio.yml` (CamillaDSP gestito da
Studio, sincronizzazione volume attiva); esegue `npm ci` e `npm run build`; propone avvio
automatico e avvio immediato. Si puo' rilanciare in sicurezza. Log in `data\install.log`.

Opzioni utili:
- `-DryRun` (o `-WhatIf`): mostra cosa farebbe senza modificare nulla
- `-Unattended`: nessuna domanda (con `-Yes` accetta il download); parametri:
  `-InstallDir -CamillaVersion -CaptureType -CaptureDevice -PlaybackType -PlaybackDevice
  -SampleRate -ChannelsIn -ChannelsOut -ChunkSize -Autostart -StartNow -InstallNode`
- `-CamillaZip <file.zip>`: installazione offline; `-SkipDownload`: camilladsp.exe e' gia' presente
- `-NoDeviceScan`: non elencare i dispositivi (inserimento a mano)

### Passare da una configurazione manuale
Se usi gia' `AvviaCamillaDSP.bat` + `volume_sync.py` + CamillaGUI: chiudili (e togli l'avvio
automatico di quei programmi), **lascia la cartella com'e'** e lancia `install.ps1` indicando
quella cartella (`-InstallDir C:\camilladsp`). L'installer ne fa una copia di sicurezza,
riconosce config e statefile esistenti (non crea config nuove) e configura Studio perche'
avvii lui CamillaDSP e sincronizzi il volume di Windows al posto di `volume_sync.py`.

### Disinstallazione
- Avvio automatico: `scripts\uninstall-autostart.ps1`; poi "Spegni Studio" dalla vista "Sistema".
- Cancella la cartella del repository (contiene anche `studio.yml` e `data\`).
- La cartella di CamillaDSP (`C:\camilladsp`) e le sue copie `_backup_*` non vengono mai
  toccate dall'installer: cancellale a mano solo se non ti servono piu'.
- Node.js, se l'hai installato con winget: `winget uninstall OpenJS.NodeJS.LTS`.

## Requisiti
- CamillaDSP 4.x avviato con websocket attivo (es. `camilladsp.exe -p 1234 -a 127.0.0.1 ...`)
- [Node.js](https://nodejs.org) 22.18 o superiore (consigliato 24+)
- Git

## Installazione
```bat
git clone https://github.com/gaamd95/Camilla-Studio.git
cd Camilla-Studio
copy studio.example.yml studio.yml
rem modifica studio.yml con i tuoi percorsi
npm.cmd ci
npm.cmd run build
```

## Avvio
```bat
start-studio.bat
```
Si apre da solo http://localhost:5010 (la porta si cambia in `studio.yml`).
Per usarlo da telefono o tablet nella stessa rete, metti `bind_address: "0.0.0.0"` in `studio.yml`
e apri `http://<indirizzo-del-pc>:5010`.

## Aggiornare
```bat
git pull
npm.cmd ci
npm.cmd run build
```

## Sviluppo
```bat
npm.cmd run dev    rem backend (riavvio automatico) + Vite su http://localhost:5173
npm.cmd test       rem test con Vitest
npm.cmd run build  rem controllo dei tipi + build in dist/
npm.cmd start      rem avvia il server sulla build
```
- `server/` — backend Node + Fastify (TypeScript eseguito direttamente da Node): serve `dist/`,
  espone `/api/health` e `/api/settings`, e fa da ponte websocket `/ws` verso CamillaDSP
  (una connessione dedicata per ogni browser).
- `src/` — interfaccia React + TypeScript (Vite).
- `test/` — test Vitest.

## Note
- Camilla Studio convive con la CamillaGUI ufficiale: non la modifica e non la sostituisce.
- Su alcuni PC in PowerShell `npm` non risponde: usa `npm.cmd`.

## Licenza
GPL-3.0 — vedi [LICENSE](LICENSE).
