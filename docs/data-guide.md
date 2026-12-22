# Which data you need

AirBrief reads everything from a data pack on your own machine: one area of at most 2° × 2°,
built once from free sources with `python -m seed.datapack`, then used offline. A pack doesn't
have to hold everything. Build what your work needs and leave the rest out with `--skip`.

## The layers

Sizes are for the Bengaluru pack (0.75° × 0.7°, a dense city); they grow with the area and with
how much is mapped there.

| Layer (`--skip` name) | What it is | Needed by | Source and licence | Size |
|---|---|---|---|---|
| Terrain (`dem`) | Copernicus GLO-30 surface model, 30 m (`--lite`: GLO-90, 90 m, about a ninth of the size) | Line of sight and eVTOL siting need it; every other module uses it for heights above the ground | Copernicus DEM, free with credit | 16 MB |
| Geoid (`geoid`) | EGM2008 grid | Heights given above the ellipsoid (what a GNSS receiver reports) | NGA, public domain | under 0.1 MB |
| Population (`population`, needs `--iso3`) | WorldPop 2020, 1 km cells | Ground risk and eVTOL need it; the flight audit counts the people overflown | WorldPop, CC BY 4.0 | under 0.1 MB |
| Obstacles (`obstacles`) | Towers, masts, chimneys, tall buildings; in the US also the FAA Digital Obstacle File | Airspace clearance, line of sight, environment, eVTOL | OpenStreetMap (ODbL); FAA (public domain) | 3 MB |
| Water (`water`) | Lakes, reservoirs, rivers, sea | Landing candidates in ground risk, eVTOL siting | OpenStreetMap (ODbL) | 3 MB |
| Land cover (`landcover`) | Built-up, farmland, forest, grass and open ground | Landing candidates in ground risk | OpenStreetMap (ODbL) | 18 MB |
| Assemblies (`assemblies`) | Stadiums, sports centres with a capacity, theme parks, markets | Ground risk (SORA step 8) | OpenStreetMap (ODbL) | small |
| Power lines (`power`) | Lines, cables, substations | Environment (interference near lines) | OpenStreetMap (ODbL) | 1 MB |
| Stations (`pois`) | Rail, metro and bus stations | eVTOL siting | OpenStreetMap (ODbL) | small |
| Offline map (`basemap`) | Vector map tiles to zoom 14 | The map with no internet (Settings, Basemap: Offline) | Protomaps, from OpenStreetMap (ODbL) | 20 MB |
| Place names | Fonts and icons, once for all packs (`--label-assets`) | Names on the offline map | Noto Sans (OFL), tangrams/icons (MIT) | 19 MB, once |
| Airports | OurAirports aerodromes and runways, mapped boundaries | Airspace rings around airports; always included | OurAirports (public domain), OpenStreetMap | small |
| Zones | A national ED-269 / ED-318 file (`--zones`); in the US the FAA UAS Facility Map, in the UK the NATS UAS restrictions (not passable), in Switzerland, Luxembourg, Ireland and Spain the national files (the Irish and Spanish ones not passable) | Airspace, flight audit, eVTOL | Each publisher's terms (`docs/features/zones.md`) | varies |

`DATA_LICENSES.md` has the exact credit for each source.

## By what you do

| You want to | Keep | Leave out with `--skip` |
|---|---|---|
| Check the airspace of a site | terrain, obstacles, zones (airports are always in) | `population,water,landcover,assemblies,power,pois` |
| Assess SORA ground risk | population, terrain, water, land cover, assemblies | `power,pois` |
| Check line of sight and the radio path | terrain, obstacles | `population,water,landcover,assemblies,power,pois` |
| Check wind, sun and interference (Environment) | terrain, power lines, obstacles | `population,water,landcover,assemblies,pois` |
| Estimate survey effort | terrain | `population,obstacles,water,landcover,assemblies,power,pois` |
| Validate a drone show | no pack needed | — |
| Audit a flight | terrain, zones, population | `water,landcover,assemblies,power,pois` |
| Site eVTOL vertiports and corridors | population, terrain, water, stations, obstacles | `landcover,assemblies,power` |
| Work in the field without internet | add the offline map, and the place names once | — |

For example, an airspace-only pack around a site, without the offline map:

```bash
python -m seed.datapack --bbox=77.45,12.85,77.65,13.05 --name site --iso3 IND \
    --skip population,water,landcover,assemblies,power,pois,basemap
```

A module that needs a layer the pack doesn't have says so instead of running; build the pack
again, or `--refetch` the OpenStreetMap layers later (below).

## Size

Everything scales with the area. The Bengaluru pack is 61 MB in all; a full 2° × 2° as densely
mapped would be about 450 MB, most of it the offline map and land cover. A San Francisco pack
(0.16° × 0.22°) is 9 MB. To make one smaller:

- `--basemap-zoom 12` makes the map about a quarter of its zoom-14 size (enough for planning; the
  tiles are drawn larger beyond that);
- `--lite` takes the 90 m terrain, about a ninth of the 30 m one;
- `--skip` what your work doesn't use (above).

## Ready-made packs

Each release has packs attached that are ready to use: Bengaluru, Zurich (with Switzerland's
FOCA zones) and San Francisco (with the FAA facility map). Install one with

```bash
python -m seed.datapack --install https://github.com/Praddyx15/AirBrief/releases/latest/download/airbrief-pack-bengaluru.zip
```

It checks the zip against the `.sha256` published beside it and every file against the pack's
manifest before the pack appears. To share a pack of your own, `python -m seed.datapack --export
<pack>` writes the same kind of zip; it refuses a layer whose licence doesn't allow passing it on
(`DATA_LICENSES.md`, "Passing a pack on").

## From the app

With the API running on your own machine, the web app can build a pack too: **Layers → Context
layers → Build a data pack**, or `Ctrl K` → *Build a data pack*. It takes the map view, or the
area you drew, plus a name and a country, and offers the rows of the table above as presets
(*Data for: Airspace*, *Ground risk*, …) with a switch per layer. The API runs the same
`python -m seed.datapack` in the background, one build at a time, and the dialog shows each layer
as it arrives; close it and the Layers panel keeps the progress. The map and the checks use the
new pack as soon as it is written.

This is on in development and off when `APP_ENV=production`; `ALLOW_PACK_BUILDS=true` turns it on
for a server only your team can reach.

## When OpenStreetMap doesn't answer

The OpenStreetMap layers come from the public Overpass servers, which are often busy and
sometimes down. The builder:

- asks for the whole area once, waiting longer the larger it is (2 minutes for a small pack, 4
  for a 2° × 2° city), then in four quarters when that times out (dense cities);
- once a layer got no answer, gives the next ones a single quick try, and stops asking after two
  layers in a row got none, so an outage costs a build about ten minutes, not an hour;
- takes water and land cover from the pack's own offline map when Overpass fails (the same
  OpenStreetMap data, without names), and records that in the pack.

Missing layers can be fetched later with `python -m seed.datapack --refetch <pack>`; add
`--layers water,landcover --from-basemap` to read those two from the offline map without
asking Overpass at all. Obstacles, power lines, stations and assemblies need Overpass.

When the public servers are down for hours, ask another one first: `--overpass <URL>` on a
`--bbox`, `--region` or `--refetch` run, or `OVERPASS_URL` in the environment (the API passes it
to the builds it starts). It can be an instance of your own, over http when it runs on the same
machine (`http://localhost:12345/api/interpreter`), or a paid one from the
[OpenStreetMap wiki's list](https://wiki.openstreetmap.org/wiki/Overpass_API#Public_Overpass_API_instances)
with its key in the path. The public servers stay behind it. The pack and the build log name it
by its host only, so a key never ends up in a pack you pass on.
