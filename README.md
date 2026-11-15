# Camilla Studio

Interfaccia web moderna per [CamillaDSP](https://github.com/HEnquist/camilladsp) (v4.x),
pensata come un mixer digitale: EQ parametrico con nodi trascinabili direttamente sul
grafico di risposta, meter, fader, mixer/routing, gestione config e dispositivi.

> Stato: in sviluppo — **v0.1 (M1)**: meter, fader (in sola lettura) e barra di stato.
> EQ grafico, mixer, pipeline, gestione delle config e dispositivi arrivano con le prossime tappe.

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
