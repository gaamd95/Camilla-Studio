# Camilla Studio

Interfaccia web moderna per [CamillaDSP](https://github.com/HEnquist/camilladsp) (v4.x),
pensata come un mixer digitale: EQ parametrico con nodi trascinabili direttamente sul
grafico di risposta, meter, fader, mixer/routing, gestione config e dispositivi.

> Stato: in sviluppo (M0 – struttura del progetto).

## Requisiti
- CamillaDSP 4.x avviato con websocket attivo (es. `camilladsp.exe -p 1234 -a 127.0.0.1 ...`)
- [Node.js](https://nodejs.org) 22 o superiore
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
Poi apri http://localhost:5010

## Aggiornare
```bat
git pull
npm.cmd ci
npm.cmd run build
```

## Note
- Camilla Studio convive con la CamillaGUI ufficiale: non la modifica e non la sostituisce.
- Su alcuni PC in PowerShell `npm` non risponde: usa `npm.cmd`.

## Licenza
GPL-3.0 — vedi [LICENSE](LICENSE).
