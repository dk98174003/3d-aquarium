# 🐠 3D Aquarium

Et 3D-aquarium med stimfisk, der kører direkte i browseren — bygget med [Three.js](https://threejs.org) (r169, via CDN). Ingen build-trin, ingen assets: alt er proceduralt genereret.

**🌊 Live:** https://dk98174003.github.io/3d-aquarium/

## Features

- **8 fiskarter** bygget procedurelt (neontetra, klovnfisk, gul tang, blå tang, engelfisk, guppy, koi, cory) med:
  - Boids-stimming for stimfisk og wander-steering for de store
  - Hale- og finner-animation, blød kvaternion-orientering
  - Rigere look: lyse maver/mørke rygge, metallic-glans, detaljerede øjne og tynde translucente finner; slørhaler på engelfisk/guppy
  - **Finere detaljer:** glattere kroppe, gællebuer, sidelinjer, små mundpartier, finstråler og diskret skælmønster
  - **Bundliv:** én lille krabbe med kloser og ben samt to søde små rejer med haler, følehorn og naturlig bevægelse
  - **Naturlige fisk:** ingen hatte eller kostumer — fokus på fiskens naturlige former, farver og bevægelse
  - **Fodring:** tryk `Fodr` eller klik direct i vandet — foderet synker, fiskene jager og spiser
- **Akvarie-miljø:** sandbund med caustics, glasvægge med ramme og skab, rock, driftwood, halvbegravet amphora og tæt, lagdelt plantage: græs, sværdplanter, røde buske, moskugler plus vallisneria, amazon-sverd, anubias på rock og mos på sten
- **Atmosfære:** dag/nat-tilstand med glat crossfade, bløde godstråler, flere bobler, marine snow og animeret overflade — bølgende vandlinje med glint, menisk og vandflade-mappe mod glasset
- **Mobilvenligt UI:** glaspanelet kan klappes sammen på telefonen, så akvariet får mest plads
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
js/bottom-life.js # krabbe og små rejer på sandet
js/environment.js # sand, glas, planter, udsmykning
js/effects.js     # lys, tåge, caustics, bobler, dag/nat
js/ui.js          # dansk overlay-UI
bundle.py         # bygger aquarium.html fra modularerne
```

## Bygget med

Fire parallelle AI-subagenter (Hermes Agent) skrev hver sin modul mod en fælles API-kontrakt; integration, browser-verifikation og single-file bundling hos orchestratoren.
