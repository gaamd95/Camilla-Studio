# Come si fa una release

## Numero di versione (SemVer: `MAGGIORE.MINORE.CORREZIONE`)
- **CORREZIONE** (0.7.0 → 0.7.1): solo bug corretti, nessuna novità
- **MINORE** (0.7.1 → 0.8.0): funzioni nuove, chi aggiorna non deve cambiare nulla
- **MAGGIORE** (0.x → 1.0.0): la prima versione "stabile", poi cambi che rompono qualcosa
  (es. formato di `studio.yml` diverso)

Finché si è a 0.x è normale che le cose cambino. La **1.0.0** può essere la versione pubblica con il
nuovo branding e il supporto multipiattaforma.

Versioni di prova: `0.8.0-beta.1`, `0.8.0-rc.1` → su GitHub compaiono come "pre-release" e
non come ultima versione.

## Durante il lavoro
Ogni modifica che interessa a chi usa l'app va annotata in `CHANGELOG.md` sotto `## [Non rilasciato]`
(sezioni: Aggiunto, Modificato, Corretto, Rimosso).

## Pubblicare una release
1. CI verde su `main` (scheda **Actions** su GitHub).
2. In `CHANGELOG.md`: rinominare `## [Non rilasciato]` in `## [0.8.0] - AAAA-MM-GG`, aggiungere
   sopra una nuova sezione `## [Non rilasciato]` vuota, aggiornare i link in fondo.
3. Aggiornare la versione e creare il tag:
   ```bat
   npm.cmd version 0.8.0 --no-git-tag-version
   git commit -am "Release 0.8.0"
   git tag v0.8.0
   git push origin main v0.8.0
   ```
4. Il workflow **Release** controlla che tag e `package.json` coincidano, esegue typecheck, test e
   build, e pubblica la release con le note prese dal CHANGELOG. Si vede nella scheda **Releases**.

Se qualcosa va storto prima della pubblicazione basta correggere, cancellare il tag
(`git tag -d v0.8.0` e `git push origin :v0.8.0`) e ricrearlo. Una release già pubblicata e
scaricata non si riusa: si esce con la versione successiva (0.8.1).
