# Créditos

La carpeta `kit/` y la app `apps/jorge_dragtimer` parten del proyecto
[idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) de cauliflowermossgrape
(commit 7752449), con licencia MIT. Su licencia original está en `kit/LICENSE.idrive7-apps`.

Este repositorio no contiene archivos de BMW: el carro arma cada app con su propio SDK al instalarla.

Las herramientas `tools/idrive7-renderd` (GPU renderer, mgu-render de Robert Nisipeanu e IterioDev) y
`tools/mgu-inputgate` (Controller gate) son copias sin cambios de `kit/renderd/prebuilt` y
`kit/renderd/inputgate/tool` del mismo proyecto, con sus licencias incluidas en cada carpeta.

## Logo de Perea Performance

`apps/jorge_flexfuel/logo.js` y su `icon.png` vienen del logo de Perea Performance que entregó el dueño del proyecto. No están cubiertos por la licencia MIT del kit.

## perea_mhd_flex (Alex Perea)

`apps/jorge_flexfuel/protocol.js` and `apps/jorge_flexfuel/poller.js` are copied unchanged from
[alexpereap/pereaperformance-idrive7-apps](https://github.com/alexpereap/pereaperformance-idrive7-apps),
`apps/perea_mhd_flex`, under the MIT License, Copyright (c) 2026 Alex Perea. FLEX FUEL reads the ethanol
content the same way that app does.

## OBDb BMW signal sets (jorge_suite/channels.js)

Some engine-unit identifiers and their scaling in `apps/jorge_suite/channels.js` (oil pressure, exhaust gas
calculated temperature, per-cylinder ignition timing, manifold pressure, lambda target, charge air temperature,
crank torque and others) were taken from the OBDb project's BMW signal sets, https://github.com/OBDb
(BMW-3-Series, BMW-X5, BMW-M3), licensed CC BY-SA 4.0. Only the facts (identifier, byte position, factor) are
used; no code or files were copied.

## Virtual Dyno (jorge_suite/dyno.js)

The DYNO tab's sums in `apps/jorge_suite/dyno.js` (power from a full-throttle pull: m·a·v plus air drag and
rolling resistance, divided by the drivetrain loss; automatic pull detection) are ported from the Virtual Dyno
app, `apps/dyno` of [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) by cauliflowermossgrape,
under the MIT License (see `kit/LICENSE.idrive7-apps`). The screen is new.
