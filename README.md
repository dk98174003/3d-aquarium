# 🐠 3D Aquarium

Et 3D-aquarium med stimfisk, der kører direkte i browseren — bygget med [Three.js](https://threejs.org) (r169, via CDN). Ingen build-trin, ingen assets: alt er proceduralt genereret.

**🌊 Live:** https://dk98174003.github.io/3d-aquarium/

## Features

- **8 fiskarter** bygget procedurelt (neontetra, klovnfisk, gul tang, blå tang, engelfisk, guppy, koi, cory) med:
  - Boids-stimming for stimfisk og wander-steering for de store
  - Hale- og finner-animation, blød kvaternion-orientering
  - **Fodring:** tryk `Fodr` eller klik direct i vandet — foderet synker, fiskene jager og spiser
- **Akvarie-miljø:** sandbund med caustics, glasvægge med ramme og skab, rock, driftwood, svajende planter (græs, sværdplanter, røde buske, moskugler) og en halvbegravet amphora
- **Atmosfære:** dag/nat-tilstand med glat crossfade, gudstråler, bobesøjler, marine snow og animeret overflade
- **Dansk UI:** glassmorphism-panel med fisketæller (8–80), nat/dag-toggle og FPS-tæller — mobil-venligt

## Kørsel

Åbn `aquarium.html` direkt i en browser (self-contained single fil), eller server projektet:

```bash
python3 -m http.server 8080
# åbn http://localhost:8080/
```

Tre.js hentes fra jsDelivr CDN — ellers kører alt offline.

## Struktur

```
index.html        # development-version (loader js/*.js som ES-modules)
aquarium.html     # single-file bundle — alt inlinet, klar til at dele
js/main.js        # scene, renderer, kamera, loop
js/fish.js        # fiskarter, adfærd, fodersystem
js/environment.js # sand, glas, planter, udsmykning
js/effects.js     # lys, tåge, caustics, bobler, dag/nat
js/ui.js          # dansk overlay-UI
bundle.py         # bygger aquarium.html fra modularerne
```

## Bygget med

Fire parallelle AI-subagenter (Hermes Agent) skrev hver sin modul mod en fælles API-kontrakt; integration, browser-verifikation og single-file bundling hos orchestratoren.
