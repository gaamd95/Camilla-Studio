# Roadmap

Obiettivo: rendere Camilla Studio un'interfaccia per CamillaDSP **universale** (Windows, Linux, macOS,
Raspberry Pi), con un'**identità visiva propria**, e pubblicarla su GitHub per chiunque ne abbia bisogno.

Stato attuale: v0.7, uso quotidiano su Windows. Typecheck e 520 test verdi.

---

## Fase 0 — Fondamenta
- [x] CI su GitHub Actions (typecheck, test, build) su Windows, Linux e macOS
- [x] Versione allineata a 0.7.0
- [x] `CHANGELOG.md` e pubblicazione automatica delle release (vedi `RELEASING.md`)
- [x] Primo tag `v0.7.0` → prima release
- [x] Pulizia: worktree `feature/sistema`, `PlaceholderView`, testo "in arrivo" superato, due test instabili

## Fase 1 — Multipiattaforma (Linux, macOS, Raspberry Pi)
Già portabile: server Node/Fastify, interfaccia web, proxy websocket, gestione del processo CamillaDSP,
editor dei dispositivi (Alsa, Pulse, CoreAudio, Jack, File… sono già nel modello).

Da fare:
- [ ] **Volume di sistema**: estrarre un'interfaccia `VolumeBackend` da `volumeSync.ts`
  - Windows: lettore PowerShell attuale (`volumeReader.ps1`)
  - Linux: PipeWire / PulseAudio (`pactl subscribe` + `pactl get-sink-volume`, oppure `wpctl`), fallback ALSA (`amixer`)
  - macOS: CoreAudio (piccolo helper Swift o `osascript` in polling)
  - Se nessun backend è disponibile: la funzione si nasconde, il resto dell'app funziona
- [ ] **Avvio automatico**: servizio `systemd --user` (Linux), LaunchAgent `launchd` (macOS);
  la vista Sistema > Avvio deve mostrare l'opzione giusta per l'OS
- [ ] **Installer** `install.sh` per Linux/macOS, con le stesse garanzie di `install.ps1`
  (backup, mai sovrascrivere config, verifica SHA256, `--dry-run`, non interattivo).
  Scarica la build giusta di CamillaDSP: linux-amd64, linux-aarch64 (Raspberry Pi), macos-aarch64/amd64
- [ ] **Script di avvio** `start-studio.sh` (equivalente di `.bat`/`.vbs`)
- [ ] **Icona di notifica**: solo Windows; su Linux/macOS è facoltativa. L'app web installabile (PWA,
  il manifest c'è già) può coprire il caso "apri Studio con un clic"
- [ ] **Raspberry Pi senza schermo** come caso principale: Studio sul Pi, controllo da tablet/telefono.
  Rivedere i default di Accesso remoto per questo scenario
- [ ] Percorsi e messaggi: niente `C:\camilladsp` o testi "Windows" fissi sugli altri OS
- [ ] Testare davvero su hardware: un PC Linux, un Mac, un Raspberry Pi 4/5
- [ ] Decidere la distribuzione: Node.js richiesto (come ora) oppure eseguibile singolo (Node SEA) per OS

## Fase 2 — Branding e design
L'obiettivo è un aspetto con carattere, che sembri curato da una persona, non la solita dashboard generica.

- [ ] **Nome**: "Camilla" richiama CamillaDSP. Prima di pubblicare: tenere il nome (magari chiedendo
  un parere all'autore di CamillaDSP) oppure sceglierne uno proprio. Va deciso prima del logo
- [ ] **Direzione visiva**: moodboard di riferimento (mixer analogici, rack outboard, strumenti di misura,
  hardware audio vintage o moderno…), poi 2–3 direzioni a confronto e una scelta
- [ ] **Identità**: logo e icona dell'app, palette, tipografia (font con personalità, numeri tabellari per i
  valori), iconografia coerente, tono dei testi
- [ ] **Componenti con carattere**: meter, fader, manopole e nodi EQ disegnati su misura
  (sono il cuore visivo dell'app), non controlli di serie
- [ ] **Design token** (colori, spaziature, raggi, ombre, movimento) in un unico posto, tema chiaro/scuro
- [ ] Applicazione vista per vista: Ascolto → EQ → Pipeline → Matrice → il resto
- [ ] Materiale per il README: screenshot, una GIF dell'EQ, immagine di anteprima per i social di GitHub

## Fase 3 — Pubblicazione
- [ ] README in inglese rivisto con screenshot, requisiti per OS e installazione per OS (l'italiano resta)
- [ ] `CONTRIBUTING.md`, modelli per issue e bug report, `SECURITY.md` (uso solo in rete locale)
- [ ] Licenza: GPL-3.0 c'è già, compatibile con CamillaDSP
- [ ] Storia git controllata: email `noreply`, nessun dato personale o segreto (verificato)
- [ ] GitHub Releases con note di versione per ogni tag
- [ ] Rendere pubblico il repository (ora è privato), con descrizione e topic
- [ ] **Donazioni**: `.github/FUNDING.yml` (Buy Me a Coffee, Ko-fi o GitHub Sponsors) → pulsante "Sponsor" su
  GitHub; link nel README e in Sistema > Informazioni
- [ ] Annuncio dove si trovano gli utenti di CamillaDSP (thread su diyAudio, Audio Science Review)

## Idee per dopo
- Preset e scene richiamabili al volo
- Import dei filtri da REW / AutoEQ
- Misure e RTA
