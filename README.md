# Marine Protected Areas map: prototype

An interactive map of the UK's Marine Protected Areas (MPAs), with a demo of the staff tools behind it. It reads JNCC's public map service live, so the layers, keys and site details are JNCC's own.

**[Open the map](https://passportpowell.github.io/mpa-map-prototype/)** · **[Open the staff tools demo](https://passportpowell.github.io/mpa-map-prototype/staff.html)**

This is an independent prototype by Otis Powell. It is not an official JNCC website. For decisions, use the [official MPA Mapper](https://jncc.gov.uk/mpa-mapper).

## What the map does

- Shows 48 layers in 7 groups, with keys, layer order, strength and filters
- Finds areas by name, protected habitat or species, or goes to coordinates
- Lists every protected area at a clicked spot, including where they overlap
- Turns on every layer that holds records for a chosen area, in one click
- Plots up to 50 pasted locations and says which protected areas each is inside
- Measures distances, copies a link to the exact view, and prints a page with a key and scale
- Works by keyboard and on phones

## What the staff tools do

- Rename, describe, group, reorder, add and remove layers, and edit filters, links and guidance
- Change the map service address without touching code
- Preview the whole public map with the draft changes
- Block publishing until every layer in the draft is live and has the details its filters need
- Keep each published version, and restore an earlier one as a draft

The demo has no sign-in and saves changes only in your browser.

## How it works

```mermaid
flowchart LR
  S[Staff tools] -->|draft, check, approve| C[config.json]
  C --> M[Public map]
  W[JNCC public WMS] -->|map images, keys, site details| M
  W -->|list of live layers| S
```

`config.json` holds everything the map shows. The website code holds none of it. `sites.json` is a search index built from the same service.

| Path | Purpose |
|---|---|
| `src/wms.ts` | Requests to the map service |
| `src/map.ts` | The map itself, using OpenLayers |
| `src/main.ts` | The public page |
| `src/staff.ts`, `src/publish.ts` | Staff tools and the checks before publishing |
| `scripts/build-config.mjs` | Rebuilds the two data files from public sources |

## Run it

You need Node.js 24.

```sh
npm ci
npm run dev
```

```sh
npm test                 # unit tests
npm run build            # type check and production build
npm run preview          # serve the build on port 4179
npm run test:browser     # browser and accessibility checks, using Microsoft Edge
npm run data             # refresh config.json and sites.json
```

The browser tests use the live map service, so they need an internet connection.

## Limits

- The accessibility checks are automated. They do not replace testing with disabled users.
- Habitat, species and geology maps cover offshore sites only, as in the source data.
- The search index is a snapshot. Run `npm run data` to refresh it.

## Credits

Map layers and site details: [JNCC](https://jncc.gov.uk/). Sea depth: [EMODnet Bathymetry](https://emodnet.ec.europa.eu/en/bathymetry). Streets: [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Each layer links to its source and conditions of use.

The code is under the MIT licence.
