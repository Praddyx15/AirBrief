"""Registry of free, keyless data sources and predefined seed regions.

Every URL below was checked against the provider's public documentation (2026-10-08, again 2026-10-30):

* OurAirports open data mirror (public domain):
  ``https://davidmegginson.github.io/ourairports-data/airports.csv`` and ``…/runways.csv``
* Copernicus DEM on the AWS Open Data registry (anonymous HTTPS). Tiles are 1°x1° Cloud-Optimised
  GeoTIFFs named ``Copernicus_DSM_COG_<arcsec>_<N|S><lat>_00_<E|W><lon>_00_DEM`` inside a folder
  of the same name; ``<arcsec>`` is ``10`` for GLO-30 (bucket ``copernicus-dem-30m``) and ``30``
  for GLO-90 (bucket ``copernicus-dem-90m``). Ocean-only tiles do not exist (HTTP 404/403).
* WorldPop "Global 2000-2020 1km UN-adjusted" 2020, people per pixel (CC BY 4.0), one file per
  country: ``…/Global_2000_2020_1km_UNadj/2020/{ISO3}/{iso3}_ppp_2020_1km_Aggregated_UNadj.tif``
  (checked for IND and NPL, 2026-10-19). The India page is hub.worldpop.org id 36811.
* Overpass API public instances without keys (OSM data, ODbL), from the OSM wiki list:
  ``overpass-api.de`` (main, FOSSGIS), ``overpass.private.coffee`` and ``maps.mail.ru``. The main
  one often answers 502 "at capacity"; the next mirror is then tried. ``OVERPASS_URL`` puts a
  server of your own (a local instance, or a paid one) before them.
* EGM2008 geoid heights on the PROJ data CDN (public domain, NGA; PROJ-data ``us_nga_README.txt``):
  ``https://cdn.proj.org/us_nga_egm08_25.tif``, a tiled float32 GeoTIFF (256 × 256 blocks,
  deflate), 2.5′ grid of 8,640 × 4,321 nodes, 80.6 MB, read windowed (checked 2026-11-13).
* Protomaps basemap daily builds (OpenStreetMap, ODbL; a Produced Work that needs "©
  OpenStreetMap"): ``https://build.protomaps.com/<YYYYMMDD>.pmtiles`` (PMTiles v3, zoom 0–15,
  about 139 GB), listed with their sizes in ``https://build-metadata.protomaps.dev/builds.json``.
  Only the last week of builds is kept (docs.protomaps.com/basemaps/downloads, checked 2026-11-13).

US packs (checked 2026-11-13; US Government works, see DATA_LICENSES.md for the FAA's terms):

* FAA UAS Facility Map: the layer the FAA's UAS Data Delivery System (udds-faa.opendata.arcgis.com,
  item 4254d2f81e5241cc8ba5883b63ae397c) lists as its GeoServices endpoint, queried by envelope
  as GeoJSON, at most 2,000 cells a page. Grid cells of 30 × 30 arc-seconds with ``CEILING`` in
  ``UNIT`` "Feet" (0 to 400 in steps of 50), ``MAP_EFF`` (the 56-day effective date, M/D/YYYY),
  ``APT1_FAAID``/``APT1_ICAO``/``APT1_NAME`` to ``APT5_*`` and ``AIRSPACE_1`` to ``AIRSPACE_5``
  (class B, C, D or E). 380,999 cells nationwide on 2026-11-13.
* FAA Daily Digital Obstacle File, CSV: one zip with ``DOF.CSV`` (about 20 MB zipped, 661,000
  obstacles, US with some of Canada, Mexico and the Caribbean), columns ``OAS``, ``VERIFIED STATUS``
  (O verified, U unverified), ``LATDEC``/``LONDEC`` (WGS 84), ``TYPE``, ``QUANTITY``, ``AGL`` and
  ``AMSL`` (feet), ``LIGHTING``, ``ACCURACY`` (horizontal digit, vertical letter), ``MARKING``,
  ``FAA STUDY``, ``ACTION`` and ``JDATE`` (DDOF read-me of 21 May 2026).
"""

from __future__ import annotations

import math
import os
import re
import urllib.parse
from dataclasses import dataclass, field

from .. import __version__
from ..models.common import BBox

USER_AGENT = f"AirBrief-seed/{__version__} (+https://github.com/Praddyx15/AirBrief; open-source pre-flight evidence)"
"""User-Agent sent with every download, as requested by the OSM/Overpass usage policies."""


@dataclass(frozen=True)
class DataSource:
    """One upstream dataset with its licence and attribution text."""

    key: str
    title: str
    url: str
    licence: str
    attribution: str
    homepage: str
    notes: str = ""


@dataclass(frozen=True)
class Region:
    """A predefined region for ``python -m seed.datapack --region <name>``."""

    name: str
    title: str
    bbox: tuple[float, float, float, float]  # min_lon, min_lat, max_lon, max_lat
    aerodrome_margin_deg: float = 0.3
    description: str = ""
    tags: tuple[str, ...] = field(default_factory=tuple)
    iso3: str | None = None  # country of the WorldPop file; None: no population layer

    def as_bbox(self) -> BBox:
        return BBox.from_bounds(self.bbox)


OURAIRPORTS_URL = "https://davidmegginson.github.io/ourairports-data/airports.csv"
OURAIRPORTS_RUNWAYS_URL = "https://davidmegginson.github.io/ourairports-data/runways.csv"
COPERNICUS_GLO30_BASE = "https://copernicus-dem-30m.s3.amazonaws.com"
COPERNICUS_GLO90_BASE = "https://copernicus-dem-90m.s3.amazonaws.com"
WORLDPOP_2020_1KM_TEMPLATE = (
    "https://data.worldpop.org/GIS/Population/Global_2000_2020_1km_UNadj/2020/{ISO3}/"
    "{iso3}_ppp_2020_1km_Aggregated_UNadj.tif"
)
WORLDPOP_IND_2020_1KM_URL = WORLDPOP_2020_1KM_TEMPLATE.format(ISO3="IND", iso3="ind")
EGM2008_URL = "https://cdn.proj.org/us_nga_egm08_25.tif"
PROTOMAPS_BUILDS_URL = "https://build-metadata.protomaps.dev/builds.json"
PROTOMAPS_ASSETS_URL = "https://protomaps.github.io/basemaps-assets"
# the fontstacks @protomaps/basemaps' label layers ask for; Devanagari names come pre-shaped
LABEL_FONTS = ("Noto Sans Regular", "Noto Sans Medium", "Noto Sans Italic", "Noto Sans Devanagari Regular v1")
LABEL_ASSETS_DIR = ".basemap-assets"
"""Beside the data packs (a dot folder, so not a pack): the fonts and sprites of the offline map's labels."""
PROTOMAPS_BUILD_TEMPLATE = "https://build.protomaps.com/{key}"
OVERPASS_ENDPOINTS: tuple[str, ...] = (
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
)
LOCAL_HOSTS = ("localhost", "127.0.0.1", "::1")
"""Hosts a download may reach over plain http: an Overpass instance of your own on this machine."""


# @relation(LLR-BLD-003, scope=function)
def check_overpass_url(url: str) -> str:
    """An Overpass server of your own (``OVERPASS_URL``, ``--overpass``): https, or http on this
    machine. The key of a paid instance may sit in the path; a user name or password may not."""
    url = url.strip()
    parts = urllib.parse.urlsplit(url)
    local = parts.scheme == "http" and parts.hostname in LOCAL_HOSTS
    if not parts.hostname or not (parts.scheme == "https" or local):
        raise ValueError("an Overpass URL must be https://…, or http:// on this machine")
    if parts.username is not None or parts.password is not None or parts.fragment:
        raise ValueError("an Overpass URL takes no user name, password or #fragment")
    return url


def overpass_endpoints() -> tuple[str, ...]:
    """The Overpass servers to ask, in order: ``OVERPASS_URL`` when it is set, then the public
    ones."""
    own = os.environ.get("OVERPASS_URL", "").strip()
    if not own:
        return OVERPASS_ENDPOINTS
    return (check_overpass_url(own), *(e for e in OVERPASS_ENDPOINTS if e != own))


def overpass_label(url: str) -> str:
    """A server as a pack, a log or a brief names it: a public one in full, any other by its
    scheme and host, so a paid instance's key never leaves this machine."""
    if url in OVERPASS_ENDPOINTS:
        return url
    parts = urllib.parse.urlsplit(url)
    return f"{parts.scheme}://{parts.netloc}"

FAA_UASFM_LAYER_URL = (
    "https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services/FAA_UAS_FacilityMap_Data/FeatureServer/0"
)
FAA_UASFM_PAGE_SIZE = 2000
"""The layer's ``maxRecordCount``: cells per query page."""
FAA_DOF_CSV_URL = "https://aeronav.faa.gov/Obst_Data/DAILY_DOF_CSV.ZIP"
# NATS publishes the UK AIP ENR 5.1 UAS restrictions each AIRAC cycle on this page, as
# UAS_AREA_1/EG_UAS_FR_DS_AREA1_FULL_<yyyymmdd>_XML.zip (AIXM 5.1)
NATS_DATASETS_URL = "https://nats-uk.ead-it.com/cms-nats/opencms/en/Publications/digital-datasets/"
FAA_ISO3: frozenset[str] = frozenset({"USA", "PRI", "GUM", "VIR", "ASM", "MNP"})
"""Countries under FAA rules (the US and its territories): their ``--bbox`` packs get the FAA layers."""
FOCA_ZONES_URL = (
    "https://data.geo.admin.ch/ch.bazl.einschraenkungen-drohnen/einschraenkungen-drohnen/"
    "einschraenkungen-drohnen_4326.json"
)
DAC_LU_ZONES_URL = "https://drones.geoportail.lu/zones"
# each issue has its own file name; the page links the current one
IAA_ZONES_PAGE = "https://www.iaa.ie/general-aviation/drones/uas-geographic-zones"
ENAIRE_ZGUAS_URL = "https://aip.enaire.es/recursos/descargas/ZGUAS/"
NATIONAL_ZONE_FILES: dict[str, tuple[str, ...]] = {
    "CHE": ("foca_uas",),
    "LUX": ("dac_lu_uas",),
    "IRL": ("iaa_uas",),
    "ESP": ("enaire_aero", "enaire_urbano", "enaire_infra"),
}
"""Countries whose authority publishes all its UAS zones as files: a ``--bbox`` pack there reads
them into its zones layer (the values are keys in ``SOURCES``)."""
PASSABLE_ZONE_FILES = frozenset({"foca_uas", "dac_lu_uas"})
"""The national zone files whose terms let a pack carry them on (open use with the source named, CC0)."""

COPERNICUS_ATTRIBUTION = (
    "Copernicus DEM © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided "
    "under COPERNICUS by the European Union and ESA; all rights reserved"
)

SOURCES: dict[str, DataSource] = {
    "ourairports": DataSource(
        key="ourairports",
        title="OurAirports airports.csv",
        url=OURAIRPORTS_URL,
        licence="Public Domain",
        attribution="Aerodromes: OurAirports (public domain)",
        homepage="https://ourairports.com/data/",
    ),
    "ourairports_runways": DataSource(
        key="ourairports_runways",
        title="OurAirports runways.csv",
        url=OURAIRPORTS_RUNWAYS_URL,
        licence="Public Domain",
        attribution="Runways: OurAirports (public domain)",
        homepage="https://ourairports.com/data/",
        notes="Runway ends and widths: the fallback aerodrome outline when OSM has no boundary.",
    ),
    "copernicus_glo30": DataSource(
        key="copernicus_glo30",
        title="Copernicus DEM GLO-30 (1 arc-second, ~30 m)",
        url=COPERNICUS_GLO30_BASE,
        licence="Copernicus DEM licence (free use with attribution)",
        attribution=COPERNICUS_ATTRIBUTION,
        homepage="https://registry.opendata.aws/copernicus-dem/",
        notes="Cloud-Optimised GeoTIFF tiles, read windowed over HTTPS.",
    ),
    "copernicus_glo90": DataSource(
        key="copernicus_glo90",
        title="Copernicus DEM GLO-90 (3 arc-second, ~90 m)",
        url=COPERNICUS_GLO90_BASE,
        licence="Copernicus DEM licence (free use with attribution)",
        attribution=COPERNICUS_ATTRIBUTION,
        homepage="https://registry.opendata.aws/copernicus-dem/",
        notes="Used by --lite packs.",
    ),
    "worldpop_ind_2020_1km": DataSource(
        key="worldpop_ind_2020_1km",
        title="WorldPop India 2020, 1 km, UN-adjusted, people per pixel",
        url=WORLDPOP_IND_2020_1KM_URL,
        licence="CC BY 4.0",
        attribution=(
            "Population: WorldPop (www.worldpop.org), Global High Resolution Population Denominators "
            "Project (2018), doi:10.5258/SOTON/WP00671, CC BY 4.0"
        ),
        homepage="https://hub.worldpop.org/geodata/summary?id=36811",
    ),
    "osm_overpass": DataSource(
        key="osm_overpass",
        title="OpenStreetMap via the Overpass API",
        url=OVERPASS_ENDPOINTS[0],
        licence="ODbL 1.0",
        attribution="© OpenStreetMap contributors (ODbL)",
        homepage="https://www.openstreetmap.org/copyright",
        notes="Mirrors tried in order: " + ", ".join(OVERPASS_ENDPOINTS),
    ),
    "faa_uasfm": DataSource(
        key="faa_uasfm",
        title="FAA UAS Facility Map grid",
        url=FAA_UASFM_LAYER_URL,
        licence="Public domain (US Government work); FAA terms of use",
        attribution="Zones: FAA UAS Facility Maps (public domain; not updated in real time, no authorisation)",
        homepage="https://udds-faa.opendata.arcgis.com/datasets/faa::faa-uas-facilitymap-data",
        notes="Each cell's ceiling is the most the FAA may authorise there under 14 CFR 107.41; the maps authorise nothing.",
    ),
    "nats_uas": DataSource(
        key="nats_uas",
        title="UK UAS restrictions (UK AIP ENR 5.1, NATS AIXM 5.1 dataset)",
        url=NATS_DATASETS_URL,
        licence="NATS AIS terms: not to be redistributed in its original form; may be incorporated into a value-added product",
        attribution="Zones: UK AIP ENR 5.1 UAS restrictions, © NATS Ltd (Flight Restriction Zones, restricted, danger and prohibited areas)",
        homepage="https://nats-uk.ead-it.com/cms-nats/opencms/en/uas-restriction-zones/",
        notes="Fetched on the user's machine each build; a pack holding it is not to be passed on.",
    ),
    # opendata.swiss "terms_by" and data.public.lu "cc-zero", both checked 2026-11-18
    "foca_uas": DataSource(
        key="foca_uas",
        title="Geographical UAS zones of Switzerland (FOCA, ED-269)",
        url=FOCA_ZONES_URL,
        licence="Open use; the source must be named (opendata.swiss terms_by)",
        attribution="Zones: Federal Office of Civil Aviation FOCA, geographical UAS zones (open use, source named)",
        homepage="https://opendata.swiss/en/dataset/geografische-uas-gebiete-der-schweiz",
    ),
    "dac_lu_uas": DataSource(
        key="dac_lu_uas",
        title="UAS geographical zones of Luxembourg (DAC, ED-269)",
        url=DAC_LU_ZONES_URL,
        licence="CC0 1.0",
        attribution="Zones: Direction de l'Aviation Civile Luxembourg, UAS geographical zones (CC0)",
        homepage="https://data.public.lu/fr/datasets/uas-geographical-zones-grand-duchy-of-luxembourg-zones-geographiques-uas-grand-duche-de-luxembourg/",
    ),
    "iaa_uas": DataSource(
        key="iaa_uas",
        title="UAS geographical zones of Ireland (IAA, ED-318)",
        url=IAA_ZONES_PAGE,
        licence="No licence stated; published for reference only",
        attribution="Zones: Irish Aviation Authority, UAS geographical zones (reference only; not to be passed on)",
        homepage=IAA_ZONES_PAGE,
        notes="The build takes the GeoJSON the page links; a pack holding it is not to be passed on.",
    ),
    "enaire_aero": DataSource(
        key="enaire_aero",
        title="UAS geographical zones of Spain: aeronautical (ENAIRE ZGUAS, ED-318)",
        url=ENAIRE_ZGUAS_URL + "ZGUAS_Aero.zip",
        licence="ENAIRE: all rights reserved; credit required",
        attribution="Zones: ENAIRE, UAS geographical zones of Spain (ZGUAS); all rights reserved",
        homepage=ENAIRE_ZGUAS_URL + "ZGUAS_Aero.zip",
    ),
    "enaire_urbano": DataSource(
        key="enaire_urbano",
        title="UAS geographical zones of Spain: urban (ENAIRE ZGUAS, ED-318)",
        url=ENAIRE_ZGUAS_URL + "ZGUAS_Urbano.zip",
        licence="ENAIRE: all rights reserved; credit required",
        attribution="Zones: ENAIRE, UAS geographical zones of Spain (ZGUAS); all rights reserved",
        homepage=ENAIRE_ZGUAS_URL + "ZGUAS_Urbano.zip",
    ),
    "enaire_infra": DataSource(
        key="enaire_infra",
        title="UAS geographical zones of Spain: infrastructure (ENAIRE ZGUAS, ED-318)",
        url=ENAIRE_ZGUAS_URL + "ZGUAS_Infra.zip",
        licence="ENAIRE: all rights reserved; credit required",
        attribution="Zones: ENAIRE, UAS geographical zones of Spain (ZGUAS); all rights reserved",
        homepage=ENAIRE_ZGUAS_URL + "ZGUAS_Infra.zip",
        notes="98 MB unzipped, 14,000 zones: reading it takes about 700 MB of memory.",
    ),
    "faa_dof": DataSource(
        key="faa_dof",
        title="FAA Daily Digital Obstacle File (CSV)",
        url=FAA_DOF_CSV_URL,
        licence="Public domain (US Government work)",
        attribution="Obstacles: FAA Digital Obstacle File (public domain)",
        homepage="https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/dailydof/",
        notes="Obstacles that affect aeronautical charts only; unverified ones (status U) are kept and marked.",
    ),
    "egm2008": DataSource(
        key="egm2008",
        title="EGM2008 geoid heights, 2.5′ grid (NGA, via the PROJ data CDN)",
        url=EGM2008_URL,
        licence="Public Domain",
        attribution="Geoid: EGM2008, US National Geospatial-Intelligence Agency (public domain), PROJ-data grid",
        homepage="https://github.com/OSGeo/PROJ-data/tree/master/us_nga",
        notes="Read windowed over HTTPS; nodes are copied, not resampled.",
    ),
    "protomaps": DataSource(
        key="protomaps",
        title="Protomaps basemap (OpenStreetMap vector tiles, PMTiles)",
        url=PROTOMAPS_BUILDS_URL,
        licence="ODbL 1.0 (Produced Work)",
        attribution="Basemap: © OpenStreetMap contributors (ODbL), Protomaps",
        homepage="https://docs.protomaps.com/basemaps/downloads",
        notes="A regional extract of a daily world build, read with HTTP range requests.",
    ),
    "protomaps_assets": DataSource(
        key="protomaps_assets",
        title="Protomaps basemap fonts and sprites (place names on the offline map)",
        url=PROTOMAPS_ASSETS_URL,
        licence="Fonts: SIL Open Font License 1.1 (Noto Sans); sprites: MIT (tangrams/icons)",
        attribution="Map labels: Noto Sans (SIL OFL 1.1); icons: tangrams/icons (MIT), via Protomaps",
        homepage="https://github.com/protomaps/basemaps-assets",
        notes="Glyph ranges and sprite sheets, fetched once beside the data packs.",
    ),
    "synthetic": DataSource(
        key="synthetic",
        title="AirBrief synthetic demo data",
        url="",
        licence="MIT (generated)",
        attribution="Synthetic demo data generated by AirBrief — not real-world information",
        homepage="",
    ),
}

REGIONS: dict[str, Region] = {
    "bengaluru": Region(
        name="bengaluru",
        title="Bengaluru metropolitan area",
        bbox=(77.25, 12.65, 78.00, 13.35),
        aerodrome_margin_deg=0.3,
        description="About 80 km x 78 km around Bengaluru, Karnataka, India.",
        tags=("india", "karnataka"),
        iso3="IND",
    ),
}

MAX_REGION_SPAN_DEG = 2.0
"""Largest pack built from a ``--bbox`` (degrees of longitude and of latitude): bigger areas
time out on the public Overpass servers and pull many DEM tiles. Split them into several packs."""

SKIPPABLE = ("dem", "geoid", "population", "obstacles", "pois", "water", "assemblies", "power", "landcover", "basemap")
"""Layers ``--skip`` can leave out of a new pack (see docs/data-guide.md for what each one is for)."""

_ISO3 = re.compile(r"^[A-Za-z]{3}$")


def worldpop_url(iso3: str) -> str:
    """The WorldPop 2020 1 km UN-adjusted file of one country (ISO 3166-1 alpha-3 code)."""
    if not _ISO3.match(iso3):
        raise ValueError(f"'{iso3}' is not an ISO 3166-1 alpha-3 country code (three letters, e.g. IND)")
    return WORLDPOP_2020_1KM_TEMPLATE.format(ISO3=iso3.upper(), iso3=iso3.lower())


def worldpop_source(iso3: str) -> DataSource:
    """The ``worldpop_<iso3>_2020_1km`` data source (``worldpop_ind_2020_1km`` for India)."""
    code = iso3.upper()
    india = SOURCES["worldpop_ind_2020_1km"]
    if code == "IND":
        return india
    return DataSource(
        key=f"worldpop_{code.lower()}_2020_1km",
        title=f"WorldPop {code} 2020, 1 km, UN-adjusted, people per pixel",
        url=worldpop_url(code),
        licence=india.licence,
        attribution=india.attribution,
        homepage="https://hub.worldpop.org/geodata/listing?id=75",
    )


def check_region_bbox(bbox: tuple[float, float, float, float] | list[float]) -> tuple[float, float, float, float]:
    """``(min_lon, min_lat, max_lon, max_lat)`` checked: finite WGS84 degrees, min < max, at most
    :data:`MAX_REGION_SPAN_DEG` on each side. Raises ``ValueError`` with a message for people."""
    values = [float(v) for v in bbox]
    if len(values) != 4 or not all(math.isfinite(v) for v in values):
        raise ValueError("the bbox needs four numbers: min_lon,min_lat,max_lon,max_lat")
    min_lon, min_lat, max_lon, max_lat = values
    if not (-180 <= min_lon < max_lon <= 180 and -90 <= min_lat < max_lat <= 90):
        raise ValueError("the bbox must be min_lon,min_lat,max_lon,max_lat in degrees, with min < max")
    width, height = max_lon - min_lon, max_lat - min_lat
    if width > MAX_REGION_SPAN_DEG + 1e-9 or height > MAX_REGION_SPAN_DEG + 1e-9:
        raise ValueError(
            # plain ASCII: argparse prints this to a Windows console too
            f"the bbox is {width:.2f} x {height:.2f} degrees; one pack covers at most {MAX_REGION_SPAN_DEG:g} x "
            f"{MAX_REGION_SPAN_DEG:g} degrees (Overpass time limits and DEM size). Split the area into several packs."
        )
    return min_lon, min_lat, max_lon, max_lat


def facility_map_query_url(bbox: tuple[float, float, float, float] | list[float], offset: int = 0) -> str:
    """One page of the FAA UAS Facility Map cells meeting ``bbox``, as GeoJSON in WGS84."""
    min_lon, min_lat, max_lon, max_lat = (float(v) for v in bbox)
    query = urllib.parse.urlencode({
        "where": "1=1",
        "geometry": f"{min_lon},{min_lat},{max_lon},{max_lat}",
        "geometryType": "esriGeometryEnvelope",
        "inSR": "4326",
        "spatialRel": "esriSpatialRelIntersects",
        "outFields": "*",
        "outSR": "4326",
        "orderByFields": "OBJECTID",
        "resultOffset": str(offset),
        "resultRecordCount": str(FAA_UASFM_PAGE_SIZE),
        "f": "geojson",
    })
    return f"{FAA_UASFM_LAYER_URL}/query?{query}"


def _tile_label(lat_floor: int, lon_floor: int) -> str:
    ns = "N" if lat_floor >= 0 else "S"
    ew = "E" if lon_floor >= 0 else "W"
    return f"{ns}{abs(lat_floor):02d}_00_{ew}{abs(lon_floor):03d}_00"


def copernicus_tile_url(lat_floor: int, lon_floor: int, *, lite: bool = False) -> str:
    """HTTPS URL of the Copernicus COG tile whose south-west corner is ``(lon_floor, lat_floor)``."""
    arcsec = 30 if lite else 10
    base = COPERNICUS_GLO90_BASE if lite else COPERNICUS_GLO30_BASE
    name = f"Copernicus_DSM_COG_{arcsec}_{_tile_label(lat_floor, lon_floor)}_DEM"
    return f"{base}/{name}/{name}.tif"


def copernicus_tiles_for_bbox(
    bbox: tuple[float, float, float, float] | list[float], *, lite: bool = False
) -> list[str]:
    """All Copernicus tile URLs intersecting ``(min_lon, min_lat, max_lon, max_lat)``."""
    min_lon, min_lat, max_lon, max_lat = (float(v) for v in bbox)
    if max_lon <= min_lon or max_lat <= min_lat:
        raise ValueError("bbox must have max > min on both axes")
    eps = 1e-9
    urls: list[str] = []
    for lat in range(math.floor(min_lat), math.floor(max_lat - eps) + 1):
        for lon in range(math.floor(min_lon), math.floor(max_lon - eps) + 1):
            urls.append(copernicus_tile_url(lat, lon, lite=lite))
    return urls


__all__ = [
    "COPERNICUS_ATTRIBUTION",
    "COPERNICUS_GLO30_BASE",
    "COPERNICUS_GLO90_BASE",
    "FAA_DOF_CSV_URL",
    "FAA_ISO3",
    "FAA_UASFM_LAYER_URL",
    "FAA_UASFM_PAGE_SIZE",
    "MAX_REGION_SPAN_DEG",
    "OURAIRPORTS_RUNWAYS_URL",
    "OURAIRPORTS_URL",
    "LOCAL_HOSTS",
    "OVERPASS_ENDPOINTS",
    "REGIONS",
    "SOURCES",
    "USER_AGENT",
    "WORLDPOP_2020_1KM_TEMPLATE",
    "WORLDPOP_IND_2020_1KM_URL",
    "DataSource",
    "Region",
    "check_overpass_url",
    "check_region_bbox",
    "copernicus_tile_url",
    "copernicus_tiles_for_bbox",
    "facility_map_query_url",
    "overpass_endpoints",
    "overpass_label",
    "worldpop_source",
    "worldpop_url",
]
