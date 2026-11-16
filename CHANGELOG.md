# Changelog

Tutte le modifiche importanti a Camilla Studio sono elencate qui.
Formato: [Keep a Changelog](https://keepachangelog.com/it/1.1.0/); versioni: [SemVer](https://semver.org/lang/it/).

<!--
Come si usa: man mano che si lavora, aggiungere le voci sotto "Non rilasciato".
Al momento della release, rinominare quella sezione con il numero di versione e la data,
e aprirne una nuova vuota sopra. Il testo della sezione diventa la nota della release su GitHub.
-->

## [Non rilasciato]

## [0.7.0] - 2026-11-16

Prima versione pubblicata. Uso quotidiano su Windows con CamillaDSP 4.x.

### Funzioni
- **Ascolto**: meter da -100 dB, fader, contatore dei clip
- **Canali**: strip in stile mixer con nomi, guadagno, mute, fase e ritardo
- **EQ** parametrico con nodi trascinabili sul grafico di risposta, curve FIR, fase,
  annulla/ripristina, vista Main per tutte le uscite
- **Matrice**: vista Tabella e vista Cavi
- **Pipeline** a nodi con cavi, blocchi multicanale, snap e lucchetto, più la vista elenco;
  catalogo completo dei filtri e processori di CamillaDSP 4
- **Dispositivi**: modifiche in bozza, campi per tipo, validazione, Applica esplicito
- **Config**: salvataggio con backup automatico, cambio config e ripristino dalla barra di stato
- **Sistema**: CamillaDSP gestito (avvio nascosto, riavvio se cade), volume di Windows
  sincronizzato in entrambe le direzioni, mute all'avvio fino alla sincronizzazione, log
- **Accesso remoto** da telefono e tablet con PIN e lista di indirizzi consentiti
- Blocco modifiche globale, pagina iniziale a scelta, pulsante Scarta
- Interfaccia ottimizzata per tablet e iPad (gesti touch)
- Italiano e inglese
- Installer per Windows (`install.ps1`) che scarica e configura CamillaDSP, icona nell'area
  di notifica, avvio automatico

[Non rilasciato]: https://github.com/gaamd95/Camilla-Studio/compare/v0.7.0...HEAD
[0.7.0]: https://github.com/gaamd95/Camilla-Studio/releases/tag/v0.7.0
