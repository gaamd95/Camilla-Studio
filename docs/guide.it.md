# Guida di Camilla Studio

[English](guide.md) · **Italiano** · [Torna al README](../README.it.md)

Questa guida passa in rassegna tutte le pagine di Camilla Studio. Gli screenshot vengono dalla
configurazione demo in `scripts/demo/` (un 2.1 più un'uscita aux, con un CamillaDSP finto), quindi
i nomi che vedi (Front L, Front R, Sub, Aux) sono solo esempi. L'interfaccia negli screenshot è in
inglese; in italiano le voci sono: Ascolto, Canali, EQ, Matrice, Pipeline, Filtri, Dispositivi,
Config, Sistema.

- [Le basi](#le-basi)
- [Ascolto](#ascolto)
- [Canali](#canali): strisce, ingressi, mute, collegamento stereo
- [EQ](#eq)
- [Matrice](#matrice)
- [Pipeline](#pipeline): grafo, entità, bypass, vista elenco
- [Filtri](#filtri)
- [Dispositivi](#dispositivi)
- [Config](#config)
- [Sistema](#sistema)
- [Telefono e tablet](#telefono-e-tablet)
- [Accesso da altri dispositivi](#accesso-da-altri-dispositivi)
- [Blocco modifiche](#blocco-modifiche)
- [Risoluzione dei problemi](#risoluzione-dei-problemi)

## Le basi

- **Le modifiche sono immediate.** Spostare un nodo, un fader o un valore arriva subito a
  CamillaDSP. Resta in memoria finché non premi **Salva** nella pagina Config (la barra di stato
  mostra quando ci sono modifiche non salvate).
- **Annulla / Ripeti** (i pulsanti ↶ ↷, oppure Ctrl+Z / Ctrl+Y) ci sono in ogni pagina che modifica
  la config. Una modifica fatta di più passi (per esempio mutare un canale che non aveva ancora un
  Gain) si annulla sempre con un solo Annulla.
- **Studio scrive solo config standard di CamillaDSP.** Quando deve ricordare qualcosa per cui
  CamillaDSP non ha un campo (coppie stereo, filtri divisi da un bypass), aggiunge alla descrizione
  della config una riga che inizia con `studio-`. I campi descrizione di Studio nascondono queste
  righe. CamillaDSP le ignora, quindi lo stesso file funziona anche in CamillaGUI o da solo.
- **La barra laterale** elenca le pagine; il pulsante ☰ la riduce alle sole icone.

## Ascolto

![Pagina Ascolto](screenshots/listen.png)

- **Meter di ingressi e uscite** in tempo reale, con la linea del picco e il contatore dei campioni
  in clip (**Azzera** lo riporta a zero).
- **Volume**: il fader Main e i quattro fader Aux di CamillaDSP, ognuno con il suo mute.
- **Brano in riproduzione** (Windows e Linux): titolo, artista e copertina di quello che il PC sta
  suonando, con play/pausa, precedente, successivo e la barra di avanzamento.

## Canali

![Pagina Canali](screenshots/channels.png)

Ogni ingresso e ogni uscita è una striscia da mixer: meter, fader, **M** (mute) e, per le uscite,
la catena di elaborazione che appartiene a quell'uscita (EQ, ritardo, guadagno). Clic su un blocco
della striscia per aprirlo.

### Strisce d'ingresso

Le prime strisce (L, R, …) sono gli ingressi, *prima del mixer*. La prima volta che premi **M** o
muovi il fader di un ingresso, Studio crea un filtro Gain per quell'ingresso (`in_gain_1`,
`in_gain_2`, …) in uno step "Camilla Studio input" all'inizio della pipeline.

- Mutare un ingresso lo spegne ovunque arrivi, senza toccare il mixer: le uscite che sommano L+R
  continuano a suonare l'altro lato. Togliendo il mute il mixer è identico a prima. Utile in
  calibrazione, per ascoltare o misurare un lato solo.
- La stessa striscia dà guadagno e polarità (Ø) dell'ingresso.

### Un solo mute per uscita

Un'uscita si può mutare in due punti: sulla sua riga del mixer o sul suo filtro Gain. I pulsanti
**M** di Canali, Matrice e Pipeline mostrano sempre lo stesso stato: accesi se l'uscita è muta in
uno dei due punti, e il suggerimento dice dove. **Mute** scrive sul Gain del canale (creato se
manca, così il pulsante c'è sempre); togliere il mute li libera tutti e due. I mute sui singoli
incroci del mixer restano mute del cavo, non del canale.

### Collegamento stereo

Due ingressi qualsiasi, o due uscite qualsiasi, si possono collegare in coppia come su una console.
Usa il menu **Stereo…** sotto il nome del canale e scegli l'altro canale: l'altro prende guadagno,
polarità e mute di questo.

Con la coppia collegata (il chip mostra ⛓ e il nome dell'altro canale):

- **M**, il fader della striscia e il guadagno valgono per tutti e due;
- nella Matrice un incrocio della coppia sposta il suo gemello della stessa quantità, come le mandate
  di due canali collegati su una console: L→L con R→R se sono collegate anche le uscite, altrimenti
  L→Uscita con R→Uscita. Una differenza tra i due (per esempio un crossfeed di R a −20 dB) resta;
- EQ e ritardo restano separati per ogni canale.

Clic sul chip ⛓ per scollegare. Le coppie stanno nella descrizione della config
(`studio-stereo: in 1+2; out 1+2`), quindi viaggiano con il file. Una coppia che indica un canale
che il dispositivo attuale non ha viene ignorata.

## EQ

![Pagina EQ](screenshots/eq.png)

- Scegli **Main** (tutte le uscite) o una singola uscita nelle schede in alto.
- Ogni **nodo** è un filtro: trascinalo per frequenza e guadagno, usa la **rotella** sopra il nodo
  per il Q (**Maiusc** per passi fini). **Doppio clic** sul grafico aggiunge un nodo; doppio clic su
  un nodo ne apre le impostazioni.
- **Curve singole** mostra la curva di ogni filtro, **Fase** la risposta in fase, **FIR** la
  risposta dei filtri FIR (dal file dei coefficienti).
- I chip sotto il grafico sono tutta la catena che attraversa quell'uscita, in ordine (guadagno
  d'ingresso, mixer, filtri…): clic su uno per aprirlo.
- La tabella **Filtri** elenca i filtri dell'uscita con tipo, frequenza, guadagno e Q. Da lì puoi
  mettere in bypass un filtro, collegarlo ad altre uscite (il menu 🔗, anche con il tasto destro),
  scollegarlo, eliminarlo, trascinarlo per riordinare o rinominarlo cliccando sul nome. I filtri
  senza un nodo sul grafico (tilt, EQ grafico, Linkwitz transform, …) sono in **Altri filtri**.

## Matrice

![Pagina Matrice](screenshots/matrix.png)

Il mixer: quale ingresso va a quale uscita, e a che livello.

- Vista **Tabella**: una cella per ogni incrocio. Clic su una cella per accenderla o spegnerla,
  rotella o clic sul numero per scrivere il guadagno. **MUTE** in fondo a una riga muta quell'uscita;
  i pulsanti **M** sopra le colonne degli ingressi mutano un ingresso (la stessa striscia d'ingresso
  della pagina Canali).
- Vista **Cavi**: lo stesso instradamento come cavi da trascinare tra ingressi e uscite.
- Con più mixer nella pipeline, scegli in alto quale modificare.

## Pipeline

![Pagina Pipeline: grafo](screenshots/pipeline.png)

Tutta la catena di elaborazione come grafo, dagli ingressi a sinistra alle uscite a destra.

- I **blocchi** sono filtri, mixer e processori; i **cavi** sono i canali. Trascina da una porta per
  collegare, trascina l'estremità di un cavo per spostarlo, lascia un cavo su un blocco libero per
  inserirlo.
- **Clic** su un blocco: un EQ apre la finestra EQ, un valore singolo (guadagno, ritardo) si cambia
  direttamente, rotella compresa. **Tasto destro** (o pressione lunga) apre le impostazioni del
  blocco.
- **+ Blocco** aggiunge un blocco; **Disposizione automatica** riordina il grafo; **Adatta /
  Riempi / 1:1** regolano lo zoom; **Snap** allinea i blocchi alla griglia; **Raggruppa** mostra come un solo
  blocco i filtri dello stesso tipo in fila (crossover + EQ, ritardo e guadagno…).
- Il grafo si controlla mentre lo modifichi: finché è incompleto (manca un cavo) le modifiche non
  vengono inviate, e la barra dice cosa manca.

### Entità

Un'*entità* è uno step Filter di CamillaDSP con un nome, di solito uno per canale ("Front L",
"Sub"): è disegnata come una cornice tratteggiata con il nome su una linguetta. Clic sul nome per
rinominarla, trascina la linguetta per spostare tutta l'entità. Le config vecchie con un filtro per
step si possono unire con **Unisci in un'entità**.

### Bypass

**Bypass** su un blocco lo spegne senza toglierlo dalla pipeline. CamillaDSP può mettere in bypass
solo step interi, quindi per spegnere un filtro dentro un'entità Studio divide lo step in
`[prima] [filtro, in bypass] [dopo]`, con gli stessi canali e lo stesso nome. Il blocco tiene i suoi
cavi e il suo posto nella cornice, ed è disegnato tratteggiato (R_PEQ_1 nello screenshot).
Riattivandolo i pezzi tornano lo step originale. I tagli si ricordano nella descrizione della
config (`studio-split:`), quindi gli step che hai scritto separati non vengono mai uniti.

### Vista elenco

![Pagina Pipeline: vista elenco](screenshots/pipeline-list.png)

La **vista elenco** mostra la stessa catena come schede, dall'alto in basso: una scheda per step,
con i canali, i filtri (raggruppati per tipo, con una mini curva di risposta), **Bypass** ed
elimina. Puoi trascinare le schede per riordinarle, spostare filtri tra entità, copiare e
incollare filtri. Un pezzo in bypass ha il bordo tratteggiato.

## Filtri

![Pagina Filtri](screenshots/filters.png)

Tutti i filtri definiti nella config, usati o no, con il tipo, i valori principali e l'entità a cui
appartengono.

- **Cerca** per nome o tipo; le schede filtrano per genere (EQ, crossover, ritardo e guadagno, FIR,
  non usati).
- Clic su un nome per modificarne i parametri, rinominarlo o metterlo in un'entità.
- Seleziona più filtri con le caselle (Maiusc+clic per un intervallo), poi **Crea entità**,
  **Aggiungi a entità**, copiali su altri canali, duplicali o eliminali. Ogni azione è un solo
  Annulla.
- **+ Nuovo filtro** crea un filtro di qualunque tipo di CamillaDSP.

## Dispositivi

![Pagina Dispositivi](screenshots/devices.png)

Frequenza di campionamento, chunk size, dispositivi di cattura e riproduzione scelti dall'elenco che
trova CamillaDSP (o scritti a mano), più le opzioni avanzate con i valori predefiniti di
CamillaDSP. Le modifiche sono una **bozza**: non succede nulla finché non premi **Applica
dispositivi**, che ricarica CamillaDSP. Con CamillaDSP fermo la pagina permette comunque di
sistemare una config che non parte (per esempio un dispositivo che non c'è più).

## Config

![Pagina Config](screenshots/config.png)

- **Config di lavoro**: quella che CamillaDSP sta usando, con titolo e descrizione. **Salva** la
  scrive sul suo file, **Salva con nome…** su uno nuovo.
- **Config salvate**: carica, duplica, rinomina, scarica o elimina i file della cartella delle
  config. Quella attiva è segnata.
- **Backup**: prima di ogni sovrascrittura, rinomina o eliminazione Studio tiene una copia (le
  ultime 20 per file), che puoi ripristinare dal menu config nella barra di stato.
- **Coefficienti**: carica file di coefficienti FIR (WAV o raw).

## Sistema

![Pagina Sistema](screenshots/system.png)

La pagina ha cinque schede (l'ultima aperta viene ricordata su ogni dispositivo):

| Scheda | Contenuto |
|---|---|
| Stato | Stato di Studio e CamillaDSP, log, avvio/arresto/riavvio di CamillaDSP gestito, **Togli mute**, **Spegni Studio**, controllo aggiornamenti |
| Volume | Sincronizzazione del volume di sistema; conferma con **Applica** |
| Accesso remoto | Accesso da altri dispositivi in rete (vedi sotto) |
| Avvio | Opzioni di avvio di Studio (avvio automatico, CamillaDSP gestito) |
| Preferenze | Lingua (inglese o italiano, di base quella del browser) e pagina iniziale, per questo browser |

- **Volume di sistema** (Windows, macOS, Linux con PipeWire/PulseAudio): il volume generale della scheda
  audio predefinita comanda il fader scelto in `studio.yml` (`target`). La scala è lineare: 0% =
  silenzio, appena sopra 0% = `db_min`, 100% = `db_max` (predefiniti −60 / 0 dB; limiti da −80 a +10).
- **Bidirezionale** (acceso di base): muovere il fader Main in Studio cambia anche volume e mute del
  sistema (mai sotto l'1%, perché 0 è silenzio). Si spegne con l'interruttore o con
  `volume_sync.bidirectional: false` in `studio.yml`.
- **Mute all'avvio**: finché il volume di sistema non è stato letto e inviato, l'audio resta muto. Se
  resta muto (volume non letto, timeout) usa **Togli mute**.
- **CamillaDSP gestito**: Studio avvia CamillaDSP nascosto e lo riavvia se si ferma. Resta acceso
  quando Studio viene chiuso o aggiornato.
- **Aggiornamenti**: una volta al giorno Studio chiede a GitHub l'ultima versione (una richiesta
  anonima, nessun dato personale) e mostra se ne è uscita una nuova, con un pallino sulla voce
  Sistema. Si spegne con l'interruttore **Controlla gli aggiornamenti**, o avviando Studio con
  `STUDIO_NO_UPDATE_CHECK=1`.
- **Aggiorna ora**: quando esce una versione nuova, un clic la installa. Studio la scarica da GitHub,
  reinstalla le dipendenze solo se sono cambiate, prepara la nuova interfaccia accanto a quella in
  uso, poi si riavvia da solo e la pagina si ricarica. CamillaDSP resta acceso, quindi la musica non
  si ferma. Se un passo non riesce, resta la versione di prima e vengono mostrati i dettagli. Il
  pulsante non c'è (con il motivo e i passi a mano) se Studio non è una copia git o se qualche suo
  file è stato modificato a mano. Come le altre modifiche, è bloccato dal blocco modifiche.

## Telefono e tablet

<p>
  <img src="screenshots/phone-listen.png" alt="Ascolto su un telefono" width="32%">
  <img src="screenshots/phone-eq.png" alt="EQ su un telefono" width="32%">
  <img src="screenshots/phone-channels.png" alt="Canali su un telefono" width="32%">
</p>

Sul telefono le pagine sono pensate per il tocco: schede in alto, meter verticali che scorrono di
lato, slider Main a tutta larghezza e player a schermo intero. Su iPhone e iPad, **Condividi >
Aggiungi alla schermata Home** in Safari apre Studio a schermo intero come un'app.

Gesti:

- **pizzico** per lo zoom e **due dita** per spostare la vista (grafici, matrice a cavi, pipeline);
- **doppio tocco** adatta la vista;
- **pressione lunga** = tasto destro (impostazioni del blocco);
- **cavi**: tocca una porta d'uscita, poi una porta d'ingresso;
- i campi numerici hanno i pulsanti **−/+** per cambiare i valori senza tastiera.

## Accesso da altri dispositivi

In **Sistema > Accesso remoto** scegli una modalità: "Solo questo PC" (predefinita), "Tutti i
dispositivi della rete" o "Solo indirizzi IP consentiti" (un elenco di IP o reti, per esempio
`192.168.1.50` o `192.168.1.0/24`). Puoi aggiungere un PIN (4–12 cifre) che i dispositivi remoti
inseriscono una volta; il PC dove gira Studio non lo chiede mai. Il pannello mostra gli indirizzi da
aprire (`http://<ip-del-pc>:5010`) e un codice QR. La scelta è salvata in `data/state.json`, ha la
precedenza su `bind_address` di `studio.yml` e vale subito: Studio riapre solo il suo server web,
senza riavviare CamillaDSP. Queste impostazioni si cambiano solo dal PC stesso.

Se il telefono non si collega su Windows, consenti Node.js nel Firewall di Windows (reti private):
"Consenti app attraverso Windows Defender Firewall" > "Modifica impostazioni" > "Consenti un'altra
app…" > `node.exe` > spunta "Privata". Studio non modifica il firewall.

> Solo rete locale: non esporre mai Studio su Internet (niente port forwarding sul router).

## Blocco modifiche

Il lucchetto nella barra in alto (unico per tutte le pagine e i dispositivi, salvato in
`data/state.json`) blocca ogni modifica a config, file e processo di CamillaDSP, sia
nell'interfaccia sia sul server. Ascolto, volume e mute restano permessi. Comodo su un telefono
lasciato in salotto.

## Risoluzione dei problemi

| Problema | Cosa fare |
|---|---|
| Dopo un aggiornamento l'interfaccia sembra vecchia | Ricarica con **Ctrl+F5** |
| "Porta già in uso" / Studio non parte | Studio gira una volta per PC: è già avviato (icona nell'area di notifica). Usa **Spegni Studio**, o cambia `port` in `studio.yml` |
| CamillaDSP resta acceso dopo aver chiuso tutto | Termina `camilladsp` da Gestione attività (o `pkill camilladsp`) e riavvia Studio |
| Audio muto all'avvio | Sistema > Stato: controlla il volume letto, poi **Togli mute** |
| Telefono o tablet non si collegano | Controlla la modalità in Accesso remoto e il firewall (vedi sopra) |
| Qualcos'altro non va | Guarda i log in `data/` (`studio.log`, `camilladsp.log`) o in Sistema > Stato |
| `npm` non risponde in PowerShell | Usa `npm.cmd` |
