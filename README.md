# Camilla Studio

Interfaccia web moderna per [CamillaDSP](https://github.com/HEnquist/camilladsp) (v4.x),
pensata come un mixer digitale: EQ parametrico con nodi trascinabili direttamente sul
grafico di risposta, meter, fader, mixer/routing, gestione config e dispositivi.

> Stato: **v0.7** - uso quotidiano: ascolto (meter e fader), canali, EQ, matrice, pipeline a blocchi,
> dispositivi, gestione config e sezione Sistema (CamillaDSP gestito, volume di Windows bidirezionale).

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
| Sistema | Volume di Windows, CamillaDSP gestito, log, spegnimento |

### Pipeline
- **Clic sinistro** su un blocco: se contiene un EQ si apre la finestra EQ; i filtri con un solo valore
  (guadagno, ritardo...) si modificano direttamente, anche con la rotella.
- **Tasto destro**: impostazioni del blocco.
- **Tieni premuto** e trascina: sposta il blocco.
- **+ Blocco**: aggiunge un blocco; i **cavi** collegano i blocchi tra loro; sono possibili blocchi **multicanale**.
- **Lucchetto** (barra in alto, globale): blocca le modifiche; qui resta solo lo Snap.
- **Snap**: allinea i blocchi alla griglia. **Vista elenco**: la stessa catena come elenco.

### EQ
- Ogni **nodo** e' un filtro: trascinalo sul grafico per frequenza e guadagno.
- **Rotella** sul nodo: cambia il Q. **Shift** + rotella o trascinamento: regolazione fine.
- **Doppio clic** sul grafico: aggiunge un nodo; doppio clic su un nodo: ne apre le impostazioni.
- **Main** agisce su tutte le uscite; le singole **uscite** hanno il proprio EQ.

### Config
- **Salva** scrive la configurazione attiva; prima di sovrascrivere si crea un **backup** (in `data/backups`).
- Il **menu config** nella barra di stato permette di cambiare configurazione e di ripristinare un backup.

### Dispositivi
Le modifiche sono una **bozza**: nulla cambia finche' non premi **Applica** (CamillaDSP viene ricaricato).

### Sistema
- **Volume di Windows**: il volume master della scheda predefinita pilota il fader scelto in `studio.yml`
  (`target`). La scala e' lineare: 0% = silenzio, subito sopra lo 0% = `db_min`, 100% = `db_max`
  (default -60 / 0 dB; limiti da -80 a +10).
- **Bidirezionale** (acceso di default): muovere il fader Main in Studio cambia anche il volume e il mute
  di Windows (mai sotto l'1%, perche' 0 vale silenzio). Si spegne dall'interruttore o con
  `volume_sync.bidirectional: false` in `studio.yml`.
- **Mute all'avvio**: finche' il volume di Windows non e' stato letto e inviato, il suono resta muto.
  Se resta muto (volume non letto, timeout) usa **Togli mute** nella vista Sistema.
- **CamillaDSP gestito**: Studio avvia camilladsp.exe nascosto e lo riavvia se cade; da qui puoi
  avviarlo, fermarlo, riavviarlo e leggere i log.
- **Spegni Studio**: chiude il server (e, a scelta, anche CamillaDSP).

### Icona nell'area di notifica
Vicino all'orologio: doppio clic apre Studio; il menu permette di sincronizzare il volume, riavviare
CamillaDSP o uscire. Scompare quando Studio viene spento.

### Avvio automatico
`powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1` (opzione `-OpenBrowser`);
si toglie con `scripts\uninstall-autostart.ps1`.

### Risoluzione dei problemi
| Problema | Cosa fare |
|---|---|
| Dopo un aggiornamento l'interfaccia sembra vecchia | Ricarica con **Ctrl+F5** |
| "Porta occupata" / non parte | Studio e' ad istanza unica: e' gia' in esecuzione (icona nell'area di notifica); usa "Spegni Studio" o cambia `port` in `studio.yml` |
| CamillaDSP orfano (processo rimasto dopo la chiusura) | Termina `camilladsp.exe` da Gestione attivita' e riavvia Studio |
| Suono muto all'avvio | Vista Sistema: controlla il volume letto, poi **Togli mute** |
| Qualcosa non va | Guarda i log in `data/` (`studio.log`, `camilladsp.log`) o dalla vista Sistema |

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
Per usarlo da telefono o tablet nella stessa rete vai in **Sistema > Accesso da altri dispositivi** e scegli
una modalità: «Solo questo PC» (predefinita), «Tutti i dispositivi della rete» oppure «Solo indirizzi IP
consentiti» (elenco di IP o reti, per esempio `192.168.1.50` o `192.168.1.0/24`). Puoi aggiungere un PIN
(4-12 cifre) che i dispositivi remoti inseriscono una volta; questo PC non lo richiede mai. Il pannello mostra
gli indirizzi da aprire (`http://<ip-del-pc>:5010`). La scelta è salvata in `data/state.json`, ha la
precedenza su `bind_address` di `studio.yml` e si applica subito: Studio chiude e riapre solo il listener
HTTP sulla stessa porta, senza riavviare CamillaDSP né il volume sync. Le impostazioni si cambiano solo dal PC.
Se il telefono non si collega, consenti Node.js nel Firewall di Windows (reti private): «Consenti app tramite
Windows Defender Firewall» > «Modifica impostazioni» > «Consenti un'altra app…» > `node.exe` > spunta
«Privata». Studio non modifica il firewall.

**Blocco modifiche**: il lucchetto nella barra in alto (valido per tutte le pagine e dispositivi, salvato in
`data/state.json`) impedisce ogni modifica a config, file e processo CamillaDSP, sia dall'interfaccia sia sul
server (comandi rifiutati, route REST con 423). Restano consentiti ascolto, volume e mute.

**Pagina iniziale**: in Sistema > Preferenze di questa interfaccia si sceglie la pagina che si apre all'avvio
(per browser, predefinita Canali).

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
