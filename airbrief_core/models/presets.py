"""Reference presets: cameras, aircraft classes, illustrative airspace rules and the SORA-style table.

Everything here is *illustrative* and configurable. None of it is an official airspace map or an
official safety assessment. The README and every API response carry the matching disclaimers.
"""

from __future__ import annotations

from typing import Literal

from pydantic import Field

from .common import AerodromeZoneRule, ApproachSectors, InputModel, ZoneRing, ZoneRules
from .ground_risk_volume import VolumeDefaults

DIGITAL_SKY_URL = "https://digitalsky.dgca.gov.in"
"""DGCA Digital Sky: the authoritative Indian drone airspace map and permission portal."""

FAA_FACILITY_MAPS_URL = "https://www.faa.gov/uas/commercial_operators/uas_facility_maps"
"""The FAA UAS Facility Maps: the altitudes the FAA may authorise around US airports."""
B4UFLY_URL = "https://www.faa.gov/uas/getting_started/b4ufly"
"""B4UFLY: the FAA's list of approved apps that show where drones may fly in the US."""


class CameraSpec(InputModel):
    """A frame camera. Sensor dimensions in millimetres, focal length in millimetres.

    ``kind`` says what it images (RGB, thermal or multispectral); ``images_per_capture`` counts the
    files one trigger writes (e.g. one per band of a multispectral camera) and ``photo_mb`` the
    size of one such file, for the storage estimate. ``reference`` cites the published spec.
    """

    name: str = Field(min_length=1, max_length=80)
    sensor_width_mm: float = Field(gt=0, le=100)
    sensor_height_mm: float = Field(gt=0, le=100)
    focal_length_mm: float = Field(gt=0, le=500)
    image_width_px: int = Field(gt=0, le=100_000)
    image_height_px: int = Field(gt=0, le=100_000)
    kind: Literal["rgb", "thermal", "multispectral"] = "rgb"
    images_per_capture: int = Field(default=1, ge=1, le=20)
    photo_mb: float | None = Field(default=None, gt=0, le=2000)
    reference: str | None = Field(default=None, max_length=300)


class UasPreset(InputModel):
    """An aircraft class used to pre-fill ground-risk parameters.

    ``volume`` holds the class's illustrative contingency-volume terms (GNSS, position and map
    errors, reaction time, manoeuvre angles, altimetry error) for the SORA 2.5 operational volume.
    """

    name: str
    max_dimension_m: float
    max_speed_ms: float
    takeoff_mass_kg: float
    volume: VolumeDefaults = Field(default_factory=VolumeDefaults)


PHOTO_SIZE_NOTE = "file size is a typical value (it varies with the scene and the format)"
"""How the presets' ``photo_mb`` should be read: an estimate, overridable per analysis."""

CAMERA_PRESETS: dict[str, CameraSpec] = {
    "p4rtk": CameraSpec(
        name="DJI Phantom 4 RTK (1-inch, 8.8 mm)",
        sensor_width_mm=13.2,
        sensor_height_mm=8.8,
        focal_length_mm=8.8,
        image_width_px=5472,
        image_height_px=3648,
        photo_mb=8.0,
        reference=f"DJI Phantom 4 RTK specs: 1-inch 20 MP CMOS, 8.8 mm lens, 5472 × 3648 JPEG; {PHOTO_SIZE_NOTE}.",
    ),
    "m3e": CameraSpec(
        name="DJI Mavic 3 Enterprise (4/3, 12.29 mm)",
        sensor_width_mm=17.3,
        sensor_height_mm=13.0,
        focal_length_mm=12.29,
        image_width_px=5280,
        image_height_px=3956,
        photo_mb=10.0,
        reference=f"DJI Mavic 3 Enterprise specs: 4/3 CMOS 20 MP wide camera, 5280 × 3956; {PHOTO_SIZE_NOTE}.",
    ),
    "apsc24": CameraSpec(
        name="Generic APS-C 24 MP (16 mm)",
        sensor_width_mm=23.5,
        sensor_height_mm=15.6,
        focal_length_mm=16.0,
        image_width_px=6000,
        image_height_px=4000,
        photo_mb=12.0,
        reference=f"Generic APS-C sensor (23.5 × 15.6 mm, 24 MP); {PHOTO_SIZE_NOTE}.",
    ),
    "ff42": CameraSpec(
        name="Generic full-frame 42 MP (35 mm)",
        sensor_width_mm=35.9,
        sensor_height_mm=24.0,
        focal_length_mm=35.0,
        image_width_px=7952,
        image_height_px=5304,
        photo_mb=20.0,
        reference=f"Generic full-frame sensor (35.9 × 24 mm, 42 MP); {PHOTO_SIZE_NOTE}.",
    ),
    # Thermal: an uncooled microbolometer's sensor size is its pixel pitch × resolution.
    "h20t_thermal": CameraSpec(
        name="DJI Zenmuse H20T thermal (640 × 512, 13.5 mm)",
        sensor_width_mm=7.68,  # 640 × 12 µm
        sensor_height_mm=6.144,  # 512 × 12 µm
        focal_length_mm=13.5,
        image_width_px=640,
        image_height_px=512,
        kind="thermal",
        photo_mb=1.5,
        reference=(
            "DJI Zenmuse H20T specs, thermal camera: uncooled VOx microbolometer, 640 × 512, "
            f"12 µm pixel pitch, 13.5 mm focal length (DFOV 40.6°); R-JPEG {PHOTO_SIZE_NOTE}."
        ),
    ),
    "m30t_thermal": CameraSpec(
        name="DJI M30T / Mavic 3T thermal (640 × 512, 9.1 mm)",
        sensor_width_mm=7.68,  # 640 × 12 µm
        sensor_height_mm=6.144,  # 512 × 12 µm
        focal_length_mm=9.1,
        image_width_px=640,
        image_height_px=512,
        kind="thermal",
        photo_mb=1.5,
        reference=(
            "DJI Matrice 30T specs, thermal camera: uncooled VOx microbolometer, 640 × 512, 12 µm "
            "pixel pitch, 9.1 mm focal length (40 mm equivalent; the Mavic 3T thermal camera has the "
            f"same resolution, pitch and 40 mm equivalent); R-JPEG {PHOTO_SIZE_NOTE}."
        ),
    ),
    "xt2_640_13": CameraSpec(
        name="DJI Zenmuse XT2 640 thermal (13 mm)",
        sensor_width_mm=10.88,  # 640 × 17 µm
        sensor_height_mm=8.704,  # 512 × 17 µm
        focal_length_mm=13.0,
        image_width_px=640,
        image_height_px=512,
        kind="thermal",
        photo_mb=1.5,
        reference=(
            "DJI Zenmuse XT2 specs, thermal camera: uncooled VOx microbolometer, 640 × 512, 17 µm "
            f"pixel pitch, 13 mm lens option; R-JPEG {PHOTO_SIZE_NOTE}."
        ),
    ),
    # Multispectral: the band camera; the pixel pitch follows from DJI's published GSD formula
    # (GSD = H/k cm/px means pitch/focal = 1/(100·k)), each capture writes one image per band.
    "p4m": CameraSpec(
        name="DJI P4 Multispectral band camera (5.74 mm)",
        sensor_width_mm=4.859,  # 1600 px × 3.037 µm
        sensor_height_mm=3.948,  # 1300 px × 3.037 µm
        focal_length_mm=5.74,
        image_width_px=1600,
        image_height_px=1300,
        kind="multispectral",
        images_per_capture=6,
        photo_mb=4.2,
        reference=(
            "DJI P4 Multispectral specs: six 1/2.9-inch CMOS (one RGB, five bands), 1600 × 1300, "
            "5.74 mm focal length, GSD (H/18.9) cm/px; one 16-bit TIFF per band ≈ 4.2 MB."
        ),
    ),
    "m3m": CameraSpec(
        name="DJI Mavic 3 Multispectral band camera (4.34 mm)",
        sensor_width_mm=5.208,  # 2592 px × 2.009 µm
        sensor_height_mm=3.906,  # 1944 px × 2.009 µm
        focal_length_mm=4.34,
        image_width_px=2592,
        image_height_px=1944,
        kind="multispectral",
        images_per_capture=5,
        photo_mb=10.0,
        reference=(
            "DJI Mavic 3 Multispectral specs: four 1/2.8-inch 5 MP band cameras (G, R, RE, NIR) and "
            "one RGB camera, 2592 × 1944, 25 mm equivalent, GSD (H/21.6) cm/px; one 16-bit TIFF per "
            f"band ≈ 10 MB, {PHOTO_SIZE_NOTE}."
        ),
    ),
}

UAS_PRESETS: dict[str, UasPreset] = {
    "sub250": UasPreset(
        name="Sub-250 g multirotor", max_dimension_m=0.25, max_speed_ms=16.0, takeoff_mass_kg=0.249,
        volume=VolumeDefaults(aircraft="multirotor", pitch_angle_deg=35.0),
    ),
    "mapping_quad": UasPreset(
        name="Mapping quadcopter (≈4 kg)", max_dimension_m=0.6, max_speed_ms=18.0, takeoff_mass_kg=4.0,
        volume=VolumeDefaults(aircraft="multirotor", pitch_angle_deg=35.0),
    ),
    "fixed_wing": UasPreset(
        name="Fixed-wing mapper (≈2 m span)", max_dimension_m=2.0, max_speed_ms=22.0, takeoff_mass_kg=6.0,
        volume=VolumeDefaults(aircraft="fixed_wing", bank_angle_deg=30.0),
    ),
    "heavy_lift": UasPreset(
        name="Heavy-lift multirotor (≈25 kg)", max_dimension_m=2.0, max_speed_ms=15.0, takeoff_mass_kg=25.0,
        volume=VolumeDefaults(aircraft="multirotor", pitch_angle_deg=25.0, reaction_time_s=1.5),
    ),
    "evtol": UasPreset(
        name="eVTOL air taxi (≈15 m)", max_dimension_m=15.0, max_speed_ms=70.0, takeoff_mass_kg=2000.0,
        volume=VolumeDefaults(aircraft="fixed_wing", bank_angle_deg=30.0, reaction_time_s=2.0),
    ),
}

CONSERVATIVE_ILLUSTRATIVE = ZoneRules(
    profile="conservative_illustrative",
    jurisdiction="IN",
    distance_from="reference_point",
    reference=(
        "Illustrative defaults modelled on publicly described Indian drone airspace-map rules "
        "(yellow zone to 12 km from an airport perimeter; 8–12 km band up to ~200 ft AGL without "
        "permission; green zones up to 400 ft AGL). Perimeters are approximated from the aerodrome "
        "reference point. The 3 km small-airport and 1 km heliport rings are conservative "
        "assumptions, not DGCA rules. Always verify on the official DGCA Digital Sky airspace map "
        f"({DIGITAL_SKY_URL})."
    ),
    default_zone="green",
    default_ceiling_agl_m=120.0,
    rules=[
        AerodromeZoneRule(
            aerodrome_types=["large_airport"],
            assumed_radius_km=2.0,
            rings=[
                ZoneRing(zone="yellow", inner_km=0.0, outer_km=8.0, ceiling_agl_m=None,
                         label="0–8 km: permission required — verify on Digital Sky"),
                ZoneRing(zone="yellow", inner_km=8.0, outer_km=12.0, ceiling_agl_m=60.0,
                         label="8–12 km: up to 60 m (200 ft) AGL without permission"),
            ],
        ),
        AerodromeZoneRule(
            aerodrome_types=["medium_airport"],
            assumed_radius_km=1.0,
            rings=[
                ZoneRing(zone="yellow", inner_km=0.0, outer_km=8.0, ceiling_agl_m=None,
                         label="0–8 km: permission required — verify on Digital Sky"),
                ZoneRing(zone="yellow", inner_km=8.0, outer_km=12.0, ceiling_agl_m=60.0,
                         label="8–12 km: up to 60 m (200 ft) AGL without permission"),
            ],
        ),
        AerodromeZoneRule(
            aerodrome_types=["small_airport"],
            assumed_radius_km=0.5,
            rings=[
                ZoneRing(zone="yellow", inner_km=0.0, outer_km=3.0, ceiling_agl_m=None,
                         label="0–3 km: small aerodrome, permission required — conservative assumption, not a DGCA rule"),
            ],
        ),
        AerodromeZoneRule(
            aerodrome_types=["heliport"],
            assumed_radius_km=0.1,
            rings=[
                ZoneRing(zone="yellow", inner_km=0.0, outer_km=1.0, ceiling_agl_m=None,
                         label="0–1 km: heliport, permission required — conservative assumption, not a DGCA rule"),
            ],
        ),
    ],
)
"""The rules used before zone profiles existed (reference point minus an assumed radius)."""

DEFAULT_ZONE_RULES = CONSERVATIVE_ILLUSTRATIVE
"""The conservative rules under their name from before zone profiles: every result stored without a
``zone_profile`` ran with them. New runs pick their rules with ``zone_profile`` (DGCA 2021 by default)."""

DGCA_2021_SOURCE = (
    "Drone Rules, 2021 (G.S.R. 589(E), 25 August 2021; the amendments of 2022, 2023 and 2024 change "
    "pilot certificates and forms, not the zones) and the drone airspace map the Ministry of Civil "
    "Aviation published under them on 24 September 2021 (PIB press release \"Ministry of Civil "
    "Aviation releases India's airspace map for drone operations\")"
)


def _dgca_bands() -> list[ZoneRing]:
    return [
        ZoneRing(zone="yellow", inner_km=0.0, outer_km=5.0, ceiling_agl_m=None, verify_official_map=True,
                 label="0–5 km: not defined by the published rule — verify on Digital Sky (permission)"),
        ZoneRing(zone="yellow", inner_km=5.0, outer_km=8.0, ceiling_agl_m=None,
                 label="5–8 km: yellow from the ground (permission required)"),
        ZoneRing(zone="green", inner_km=8.0, outer_km=12.0, ceiling_agl_m=60.0, ceiling_exceeded_zone="yellow",
                 label="8–12 km: green up to 60 m (200 ft) AGL, yellow above"),
    ]


DGCA_2021_ZONE_RULES = ZoneRules(
    profile="dgca_2021",
    jurisdiction="IN",
    distance_from="perimeter",
    reference=(
        f"{DGCA_2021_SOURCE}. Measured from the perimeter of an operational airport: 8–12 km is "
        "green up to 60 m (200 ft) above ground and yellow above (rule 2); 5–8 km is a yellow zone "
        "from the ground (the airspace map); everywhere else not designated red or yellow is green "
        "up to 120 m (400 ft) and yellow above (rule 2). Yellow and red zones need prior permission "
        "(rule 22): yellow from the air traffic control authority concerned (AAI, IAF, Navy, HAL), "
        "red from the Central Government. Neither text says what 0–5 km is (red or yellow depends "
        "on the airport), so that band is shown as 'verify on Digital Sky' and always needs "
        "permission. Not modelled, because they are not published as data: red zones, temporary red "
        "zones of up to 96 hours (rule 24) and the zones near international borders, which the map "
        "draws without a distance in the rules. The remote pilot must check Digital Sky before every "
        "flight (rule 21), and a change to the map takes effect seven days after it is made (rule 23). "
        "Assumptions, not published values: perimeters come from the OpenStreetMap "
        "aerodrome boundary (else the hull of the OurAirports runways, else the reference point "
        "minus an assumed radius); 'operational' means a large or medium airport, or a small one "
        "with scheduled service, unless set per aerodrome. Heliports have no band in the rule. Red "
        "zones are not published as open data. Always verify on the official DGCA Digital Sky "
        f"airspace map ({DIGITAL_SKY_URL})."
    ),
    default_zone="green",
    default_ceiling_agl_m=120.0,
    default_ceiling_exceeded_zone="yellow",
    rules=[
        AerodromeZoneRule(aerodrome_types=["large_airport"], assumed_radius_km=2.0, rings=_dgca_bands()),
        AerodromeZoneRule(aerodrome_types=["medium_airport"], assumed_radius_km=1.0, rings=_dgca_bands()),
        AerodromeZoneRule(aerodrome_types=["small_airport"], assumed_radius_km=0.5, rings=_dgca_bands(),
                          scheduled_service_only=True),
    ],
)
"""DGCA 2021 airspace-map bands measured from the aerodrome perimeter (see ``reference``)."""

EU_OPEN_ZONE_RULES = ZoneRules(
    profile="eu_open",
    jurisdiction="EU",
    distance_from="perimeter",
    reference=(
        "Open category of Commission Implementing Regulation (EU) 2019/947: at most 120 m above the "
        "closest point of the surface (UAS.OPEN.010), so the open airspace is green up to 120 m and "
        "needs an authorisation above it. There are no distances around airports in the regulation: "
        "each Member State defines UAS geographical zones (Article 15) and publishes them, so the "
        "zones are the national ones in the data pack's zone file, plus your own layers. Always check "
        "the national authority's official map before flight."
    ),
    default_zone="green",
    default_ceiling_agl_m=120.0,
    default_ceiling_exceeded_zone="yellow",
    rules=[],
)
"""The EU open category: no aerodrome bands, the zones come from the pack's national zone file."""

FAA_PART_107_ZONE_RULES = ZoneRules(
    profile="faa_part107",
    jurisdiction="US",
    distance_from="perimeter",
    reference=(
        "14 CFR Part 107 (small UAS rule): at most 400 ft (121.92 m) above ground level, or within "
        "400 ft of a structure and no more than 400 ft above its top (107.51(b)), so the open "
        "airspace is green up to 121.92 m and yellow above (the structure exception is not "
        "modelled). Class B, C and D airspace and the surface area of Class E airspace designated "
        "for an airport need prior ATC authorisation at any height (107.41); the rule draws no "
        "distances around airports. That airspace is the FAA UAS Facility Map grid in the data "
        "pack's zones layer: every cell yellow, authorisation required, its ceiling the most the "
        "FAA may authorise there without further safety analysis (0 ft: none). The maps authorise "
        "nothing. Not modelled: temporary flight restrictions (107.47), prohibited and restricted "
        "areas (107.45), national security UAS flight restrictions (14 CFR 99.7) and controlled "
        "airspace without a facility map. Always check a B4UFLY app or the FAA UAS Facility Maps "
        f"({FAA_FACILITY_MAPS_URL}) before flight."
    ),
    default_zone="green",
    default_ceiling_agl_m=121.92,
    default_ceiling_exceeded_zone="yellow",
    rules=[],
)
"""US Part 107: no aerodrome bands, the airport evidence is the pack's FAA UAS Facility Map grid."""

AIRSHARE_URL = "https://www.airshare.co.nz"


def _nz_band() -> list[ZoneRing]:
    return [ZoneRing(zone="yellow", inner_km=0.0, outer_km=4.0, ceiling_agl_m=None,
                     label="0–4 km from the boundary: pilot qualification, and ATC authorisation or the operator's agreement")]


NZ_PART_101_ZONE_RULES = ZoneRules(
    profile="nz_part101",
    jurisdiction="NZ",
    distance_from="perimeter",
    reference=(
        "Civil Aviation Rules Part 101 and Civil Aviation Transport Instrument CATI 101-1 (in force "
        "22 December 2025): not above 400 ft (121.92 m) above ground level (2.5(a)(1)(iii)), so the "
        "open airspace is green up to 121.92 m and yellow above. On or within 4 km of the boundary of "
        "any aerodrome (2.3(a)), one promulgated in the AIPNZ (rule 101.3), the pilot needs a "
        "qualification from an approved organisation or a Part 61 or 149 licence, plus authorisation "
        "from the ATC unit at a controlled aerodrome, or the operator's agreement, an observer and at "
        "most 400 ft at an uncontrolled one: a yellow band from the boundary. Shielded operations "
        "outside the boundary (2.3(b)) are exempt and not modelled. Assumptions, not published "
        "values: the boundary is the OpenStreetMap aerodrome outline, else the hull of the OurAirports "
        "runways, else the reference point minus an assumed radius; OurAirports lists more strips and "
        "heliports than the AIPNZ, so the band also appears around some the rule doesn't cover. Not "
        "modelled, because they are not published as open data: controlled airspace beyond 4 km (ATC "
        "clearance, rule 101.11), restricted areas, military operating areas and low flying zones. "
        f"Always check AirShare ({AIRSHARE_URL}) before flight."
    ),
    default_zone="green",
    default_ceiling_agl_m=121.92,
    default_ceiling_exceeded_zone="yellow",
    rules=[
        AerodromeZoneRule(aerodrome_types=["large_airport"], assumed_radius_km=2.0, rings=_nz_band()),
        AerodromeZoneRule(aerodrome_types=["medium_airport"], assumed_radius_km=1.0, rings=_nz_band()),
        AerodromeZoneRule(aerodrome_types=["small_airport"], assumed_radius_km=0.5, rings=_nz_band()),
        AerodromeZoneRule(aerodrome_types=["heliport", "seaplane_base"], assumed_radius_km=0.1, rings=_nz_band()),
    ],
)
"""New Zealand Part 101 / CATI 101-1: 400 ft, and 4 km from every aerodrome's boundary."""

# Schedule 10 of CASA OAR 086/26 (Determination of Airspace and Controlled Aerodromes, Etc.
# (Designated Airspace Handbook) Instrument 2026, F2026L00932, in force 8 July 2026); CASA remakes it
# about every six months
AU_CONTROLLED_AERODROMES = (
    "YAMB YBAF YBAS YBBN YBCG YBCS YBHM YBMK YBNA YBOK YBRK YBRM YBSU YBTL "
    "YCFS YMAV YMAY YMEN YMES YMHB YMLT YMMB YMML YPAD YPDN YPEA YPED YPJT "
    "YPKA YPPF YPPH YPTN YPWR YSBK YSCB YSCN YSNW YSRI YSSY YSTW YSWS YWLM"
).split()


def _au_band() -> list[ZoneRing]:
    return [ZoneRing(zone="red", inner_km=0.0, outer_km=5.556, ceiling_agl_m=None,
                     label="0–3 NM: no-fly zone of a controlled aerodrome (RPA, and models over 250 g)")]


AU_PART_101_ZONE_RULES = ZoneRules(
    profile="au_part101",
    jurisdiction="AU",
    distance_from="perimeter",
    reference=(
        "Civil Aviation Safety Regulations 1998 Part 101 (compilation 103, 29 September 2026) and the "
        "Part 101 Manual of Standards (compilation 11, in force 9 October 2026): at or below 400 ft "
        "(121.92 m) above ground by day (CASR 101.238(b)), so the open airspace is green up to 121.92 m "
        "and yellow above. Not within 3 NM of the movement area of a controlled aerodrome "
        "(101.238(d)(v)); the MOS calls the airspace below 400 ft within 3 NM of any runway's "
        "centreline the no-fly zone of a controlled aerodrome, where RPA and model aircraft over 250 g "
        "must not fly (MOS 4.02, 4.03): a red band, measured from the aerodrome's outline, which "
        "covers both readings. The controlled aerodromes are the 42 of Schedule 10 of CASA OAR 086/26 "
        "(Designated Airspace Handbook instrument, in force 8 July 2026), treated as controlled at all "
        "hours. Not modelled: the approach and departure paths beyond 3 NM (MOS 4.05, out to 8.5 km "
        "from the runway strip), permission near other aerodromes (101.075: above 400 ft within 3 NM, "
        "or over a movement area or approach path), prohibited and restricted areas, populous areas and "
        "the 30 m from people. Micro RPA and models of 250 g or less may fly in the zone outside the "
        "aerodrome boundary and approach paths (MOS 4.03(4), (6)). Assumptions, not published values: "
        "the outline is the OpenStreetMap aerodrome boundary, else the hull of the OurAirports runways, "
        "else the reference point minus an assumed radius. Always check a CASA-verified drone safety "
        "app before flight."
    ),
    default_zone="green",
    default_ceiling_agl_m=121.92,
    default_ceiling_exceeded_zone="yellow",
    rules=[
        AerodromeZoneRule(aerodrome_types=["large_airport"], assumed_radius_km=2.0, rings=_au_band(),
                          idents=AU_CONTROLLED_AERODROMES),
        AerodromeZoneRule(aerodrome_types=["medium_airport"], assumed_radius_km=1.0, rings=_au_band(),
                          idents=AU_CONTROLLED_AERODROMES),
        AerodromeZoneRule(aerodrome_types=["small_airport"], assumed_radius_km=0.5, rings=_au_band(),
                          idents=AU_CONTROLLED_AERODROMES),
    ],
)
"""Australia's CASR Part 101: 400 ft, and a no-fly zone 3 NM around each controlled aerodrome."""

ICA_100_40_URL = (
    "https://www.gov.br/defesa/pt-br/assuntos/aerolevantamento/arquivos/2026/"
    "ica-100-40_18_03_2026_-01_07_2026-vigencia.pdf"
)


def _br_frz() -> list[ZoneRing]:
    # ICA 100-40 (2026), Art. 14 and 15: the FRZ around an airport (ZEA) and an IFR heliport (ZEH)
    # for standard, survey, agricultural, atypical and recreational flights; the FRZ is the airspace
    # above each step, so a flight below it stays out
    return [
        ZoneRing(zone="yellow", inner_km=0.0, outer_km=1.74, ceiling_agl_m=None,
                 label="0–1.74 km: FRZ from the ground (sector A): a Termo de Coordenação"),
        ZoneRing(zone="green", inner_km=1.74, outer_km=2.35, ceiling_agl_m=30.48, ceiling_exceeded_zone="yellow",
                 label="1.74–2.35 km: green up to 100 ft (30.48 m), FRZ above (sector B)"),
        ZoneRing(zone="green", inner_km=2.35, outer_km=2.96, ceiling_agl_m=60.96, ceiling_exceeded_zone="yellow",
                 label="2.35–2.96 km: green up to 200 ft (60.96 m), FRZ above (sector C)"),
        ZoneRing(zone="green", inner_km=2.96, outer_km=3.57, ceiling_agl_m=91.44, ceiling_exceeded_zone="yellow",
                 label="2.96–3.57 km: green up to 300 ft (91.44 m), FRZ above (sector D)"),
    ]


def _br_zad() -> ApproachSectors:
    # the same article's approach and departure sectors (ZAD). The figure marks 300 m at each runway
    # end and 20 degrees either side without saying in words where the sector's vertex is: opened
    # from 300 m inside the end and measured from the end, which covers both ways of reading it
    return ApproachSectors(half_angle_deg=20.0, vertex_inset_m=300.0, rings=[
        ZoneRing(zone="yellow", inner_km=0.0, outer_km=3.55, ceiling_agl_m=None,
                 label="Approach sector, 0–3.55 km from the runway end: FRZ from the ground (sector F): a Termo de Coordenação"),
        ZoneRing(zone="green", inner_km=3.55, outer_km=4.48, ceiling_agl_m=30.48, ceiling_exceeded_zone="yellow",
                 label="Approach sector, 3.55–4.48 km: green up to 100 ft (30.48 m), FRZ above (sector G)"),
        ZoneRing(zone="green", inner_km=4.48, outer_km=5.4, ceiling_agl_m=60.96, ceiling_exceeded_zone="yellow",
                 label="Approach sector, 4.48–5.4 km: green up to 200 ft (60.96 m), FRZ above (sector H)"),
        ZoneRing(zone="green", inner_km=5.4, outer_km=6.32, ceiling_agl_m=91.44, ceiling_exceeded_zone="yellow",
                 label="Approach sector, 5.4–6.32 km: green up to 300 ft (91.44 m), FRZ above (sector I)"),
    ])


BR_DECEA_ZONE_RULES = ZoneRules(
    profile="br_decea",
    jurisdiction="BR",
    distance_from="perimeter",
    reference=(
        "Brazil's ICA 100-40, Aeronaves Não Tripuladas e o Acesso ao Espaço Aéreo Brasileiro (Portaria "
        "DECEA nº 2.094/DNOR8 of 18 March 2026, in force 1 July 2026). Every flight needs DECEA's "
        "authorisation through SARPAS, 250 g drones included (Art. 19). The open category is up to "
        "25 kg, within sight, at most 400 ft (120 m) above ground and clear of TRA, TSA, restricted areas "
        "and FRZ (Art. 38), so the open airspace is green up to 120 m and yellow above. Around airports "
        "and heliports the Flight Restriction Zone (FRZ) steps up with distance (Art. 14, 15): from the "
        "ground within 1.74 km, above 100 ft to 2.35 km, above 200 ft to 2.96 km and above 300 ft to "
        "3.57 km; a flight into it needs a Termo de Coordenação (Art. 28): yellow bands with those "
        "ceilings. In the approach and departure sectors (ZAD), 20 degrees either side of each runway's "
        "extended centreline, the FRZ reaches further: from the ground to 3.55 km from the runway end, "
        "then above 100, 200 and 300 ft out to 4.48, 5.4 and 6.32 km. Assumptions, not published values: "
        "the surrounding distances are measured from the aerodrome's outline (the OpenStreetMap "
        "boundary, else the hull of the OurAirports runways, else the reference point minus an assumed "
        "radius); a sector opens from a point 300 m inside the runway end and its steps are measured "
        "from the end, the wider reading of the figure on both counts; an airport whose runway ends the "
        "data pack doesn't have gets the sector steps in every direction; every OurAirports airport and "
        "heliport counts, which is more than DECEA's register; heliports take the IFR heliport "
        "distances, the larger ones. Not modelled: the FRZ of security areas (refineries, prisons, "
        "military areas, power and water installations and others, Art. 13), prohibited, restricted and "
        "danger areas, helicopter routes, and the 200 ft (60 m) and 300 m limits of recreational flights "
        "(Art. 32). Always check SARPAS before flight."
    ),
    default_zone="green",
    default_ceiling_agl_m=120.0,
    default_ceiling_exceeded_zone="yellow",
    rules=[
        AerodromeZoneRule(aerodrome_types=["large_airport"], assumed_radius_km=2.0, rings=_br_frz(), approach=_br_zad()),
        AerodromeZoneRule(aerodrome_types=["medium_airport"], assumed_radius_km=1.0, rings=_br_frz(), approach=_br_zad()),
        AerodromeZoneRule(aerodrome_types=["small_airport"], assumed_radius_km=0.5, rings=_br_frz(), approach=_br_zad()),
        AerodromeZoneRule(aerodrome_types=["heliport"], assumed_radius_km=0.1, rings=_br_frz()),
    ],
)
"""Brazil's ICA 100-40 (2026): 120 m, the FRZ height steps around airports and heliports, and the
longer ones in the sectors off each runway end."""

UK_CAA_ZONE_RULES = ZoneRules(
    profile="uk_caa",
    jurisdiction="GB",
    distance_from="perimeter",
    reference=(
        "UK open category (UK Regulation (EU) 2019/947 as retained, UAS.OPEN.010) and the CAA Drone and "
        "Model Aircraft Code: never more than 120 m (400 ft) from the closest point of the earth's "
        "surface, so the open airspace is green up to 120 m and yellow above. The Air Navigation Order "
        "sets Flight Restriction Zones around protected aerodromes: the aerodrome traffic zone plus a "
        "Runway Protection Zone 5 km by 1 km from each threshold, up to 2,000 ft above the aerodrome, "
        "where no drone may fly without permission from the aerodrome's air traffic control, or from "
        "the aerodrome when ATC is not operating. Prisons and National Security "
        "Act sites have Flight Restriction Zones too, each naming who grants permission. There are no "
        "distances to draw: the zones, with the other restricted, danger and prohibited areas that apply "
        "to unmanned aircraft, are the UK AIP ENR 5.1 dataset NATS publishes each AIRAC cycle, which a "
        "UK pack fetches into its zones layer. Not modelled: temporary restrictions (NOTAM, AIP "
        "Supplements) and each open subcategory's distances from people and built-up areas. Always "
        "check the current restrictions (NOTAM and the UK AIP, or an app built on them) before flight."
    ),
    default_zone="green",
    default_ceiling_agl_m=120.0,
    default_ceiling_exceeded_zone="yellow",
    rules=[],
)
"""The UK: 120 m, and the zones of the NATS ENR 5.1 dataset in the pack."""

ZoneProfile = Literal["dgca_2021", "conservative_illustrative", "eu_open", "faa_part107", "nz_part101", "au_part101", "uk_caa", "br_decea", "custom"]

ZONE_RULE_PROFILES: dict[str, ZoneRules] = {
    "dgca_2021": DGCA_2021_ZONE_RULES,
    "conservative_illustrative": CONSERVATIVE_ILLUSTRATIVE,
    "eu_open": EU_OPEN_ZONE_RULES,
    "faa_part107": FAA_PART_107_ZONE_RULES,
    "nz_part101": NZ_PART_101_ZONE_RULES,
    "au_part101": AU_PART_101_ZONE_RULES,
    "uk_caa": UK_CAA_ZONE_RULES,
    "br_decea": BR_DECEA_ZONE_RULES,
}
"""Named rule sets for ``zone_profile``; ``custom`` means the analysis' own ``zone_rules``."""


# EU Regulation 2019/947 applies in the 27 member states; Switzerland applies it too (FOCA, 2023)
_EU_OPEN_ISO3 = frozenset(
    "AUT BEL BGR HRV CYP CZE DNK EST FIN FRA DEU GRC HUN IRL ITA LVA LTU LUX MLT NLD POL PRT ROU SVK "
    "SVN ESP SWE CHE".split()
)
_US_ISO3 = frozenset({"USA", "PRI", "GUM", "VIR", "ASM", "MNP"})


# @relation(LLR-MOD-001, scope=function)
def country_profile(iso3: str | None) -> str | None:
    """The rule set a new pack in country ``iso3`` defaults to, or None when there is none yet."""
    code = (iso3 or "").upper()
    if code in _US_ISO3:
        return "faa_part107"
    if code in _EU_OPEN_ISO3:
        return "eu_open"
    return {"IND": "dgca_2021", "NZL": "nz_part101", "AUS": "au_part101", "GBR": "uk_caa", "BRA": "br_decea"}.get(code)


# @relation(LLR-MOD-001, scope=function)
def profile_rules(profile: str, custom: ZoneRules | None = None) -> ZoneRules:
    """The rules a run uses: its own ``zone_rules`` (profile ``custom``), else the named rule set."""
    return custom if custom is not None else ZONE_RULE_PROFILES[profile]

ZONE_PROFILE_LABELS: dict[str, str] = {
    "dgca_2021": "DGCA 2021 airspace map (bands from the airport perimeter)",
    "conservative_illustrative": "Conservative illustrative (reference point, before zone profiles)",
    "eu_open": "EU open category (120 m; zones from the pack's national zone file)",
    "faa_part107": "FAA Part 107 (400 ft; controlled airspace from the pack's UAS Facility Map)",
    "nz_part101": "New Zealand Part 101 (400 ft; 4 km from every aerodrome's boundary)",
    "au_part101": "Australia CASR Part 101 (400 ft; no-fly 3 NM around controlled aerodromes)",
    "uk_caa": "UK open category (120 m; Flight Restriction Zones from the pack's NATS dataset)",
    "br_decea": "Brazil ICA 100-40 (120 m; FRZ height steps around airports and heliports, further off the runway ends)",
    "custom": "Custom rules",
}

RED_ZONES_NOTICE = (
    "Red zones are not published as open data, so none are shown unless a data pack or your own "
    f"layers carry them: verify on Digital Sky ({DIGITAL_SKY_URL})."
)
"""Carried by every airspace result under India's rules (``assessment_banner``)."""

ZONES_NOTICE = (
    "Only the zones AirBrief has are checked: the data pack's national zone file and your own "
    "layers. Check the national authority's official map before every flight."
)
"""The banner under any other country's rules."""

US_ZONES_NOTICE = (
    "Only the data pack's FAA UAS Facility Map (controlled airspace) and your own layers are "
    "checked, not temporary flight restrictions, prohibited or restricted areas or national security "
    "UAS flight restrictions. Check a B4UFLY app before every flight."
)
"""The banner under US rules (Part 107)."""


def zones_notice(jurisdiction: str | None) -> str:
    if jurisdiction == "IN":
        return RED_ZONES_NOTICE
    return US_ZONES_NOTICE if jurisdiction == "US" else ZONES_NOTICE


def official_map(jurisdiction: str | None) -> str:
    """Where to check an area AirBrief could not assess."""
    if jurisdiction == "IN":
        return f"DGCA Digital Sky ({DIGITAL_SKY_URL})"
    if jurisdiction == "US":
        return f"the FAA UAS Facility Maps ({FAA_FACILITY_MAPS_URL}) or a B4UFLY app"
    return "the national authority's official map"


# @relation(LLR-MOD-002, scope=function)
def airspace_disclaimer(jurisdiction: str | None) -> str:
    if jurisdiction == "IN":
        return DISCLAIMER_AIRSPACE
    return DISCLAIMER_AIRSPACE_US if jurisdiction == "US" else DISCLAIMER_AIRSPACE_ELSEWHERE

# SORA-style intrinsic ground risk class table (structure of JARUS SORA 2.5, Main Body, Table 2).
# Columns: (max characteristic dimension m, max speed m/s). Rows: population density upper bound
# (people/km²); ``0`` marks the "controlled ground area" row; ``None`` cells are outside SORA scope.
# Values are reproduced for illustration and are configurable — verify against the official text.
SORA_IGRC_COLUMNS: list[tuple[float, float]] = [(1.0, 25.0), (3.0, 35.0), (8.0, 75.0), (20.0, 120.0), (40.0, 200.0)]
SORA_IGRC_ROWS: list[tuple[str, float | None, list[int | None]]] = [
    # (label, density upper bound exclusive; None = unbounded, values per column)
    ("Controlled ground area", 0.0, [1, 1, 2, 3, 3]),
    ("< 5 people/km²", 5.0, [2, 3, 4, 5, 6]),
    ("< 50 people/km²", 50.0, [3, 4, 5, 6, 7]),
    ("< 500 people/km²", 500.0, [4, 5, 6, 7, 8]),
    ("< 5,000 people/km²", 5_000.0, [5, 6, 7, 8, 9]),
    ("< 50,000 people/km²", 50_000.0, [6, 7, 8, 9, 10]),
    ("≥ 50,000 people/km²", None, [7, 8, None, None, None]),
]
SORA_SMALL_UAS_MASS_KG = 0.25
SORA_SMALL_UAS_SPEED_MS = 25.0
SORA_TABLE_REFERENCE = (
    "Structure of JARUS SORA 2.5 Main Body, Table 2 (intrinsic ground risk class). Values are "
    "illustrative and configurable; verify against the official JARUS publication before use."
)

SORA_EVIDENCE_LABEL = "SORA Step 2 / Step 8 evidence — not a GRC, ARC or SAIL"
"""Shown with every operational-volume result: AirBrief never computes the final GRC, ARC or SAIL."""

_M_PER_FT = 0.3048
# Suggested optimal grid size of population-density maps by maximum height AGL (JARUS SORA 2.5
# Main Body, Table 4, which gives the heights in feet): (max height m, grid cell size m). Heights
# above the last row use the last size.
SORA_GRID_SIZES: list[tuple[float, float]] = [
    (500 * _M_PER_FT, 200.0),
    (1_000 * _M_PER_FT, 400.0),
    (2_500 * _M_PER_FT, 1_000.0),
    (5_000 * _M_PER_FT, 2_000.0),
    (10_000 * _M_PER_FT, 4_000.0),
    (20_000 * _M_PER_FT, 5_000.0),
    (60_000 * _M_PER_FT, 10_000.0),
]
SORA_GRID_REFERENCE = "JARUS SORA 2.5 Main Body, Table 4 (suggested grid size for population density maps)"

SORA_ADJACENT_TIME_S = 180.0
"""Step #8: the adjacent area extends the distance flown in 3 minutes at maximum speed…"""
SORA_ADJACENT_MIN_M = 5_000.0
"""…but at least 5 km…"""
SORA_ADJACENT_MAX_M = 35_000.0
"""…and at most 35 km (JARUS SORA 2.5 Main Body §4.8.3 (b)(i))."""
SORA_ASSEMBLY_RADIUS_M = 1_000.0
"""Step #8: outdoor assemblies within 1 km of the operational volume (§4.8.3 (b)(iii))."""
SORA_ASSEMBLY_BANDS: tuple[float, float] = (40_000.0, 400_000.0)
"""Assembly size limits of Tables 8–13: < 40k, 40k–400k, > 400k people."""

DISCLAIMER_AIRSPACE = (
    "Indicative only — not an official airspace map and not a substitute for DGCA Digital Sky "
    "or any other authority's authorisation."
)
DISCLAIMER_AIRSPACE_ELSEWHERE = (
    "Indicative only — not an official airspace map and not a substitute for the national "
    "authority's map or authorisation."
)
DISCLAIMER_AIRSPACE_US = (
    "Indicative only — not an official airspace map and not a substitute for B4UFLY, the FAA UAS "
    "Facility Maps or an FAA airspace authorisation."
)
DISCLAIMER_GROUND_RISK = (
    "Evidence for a SORA-style ground-risk assessment, not the assessment itself. Population data "
    "is modelled and may be outdated; the class shown is illustrative."
)
DISCLAIMER_EVTOL = (
    "Planning-level screening only. Scores, routes, noise and energy figures are simplified models."
)
