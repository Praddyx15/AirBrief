"""The UK's UAS restriction zones, from the NATS AIXM 5.1 dataset of UK AIP ENR 5.1, as ED-269.

NATS publishes every permanent ENR 5.1 restriction that applies to unmanned aircraft once per
AIRAC cycle (``EG_UAS_FR_DS_AREA1_FULL_<date>_XML.zip`` on nats-uk.ead-it.com, Publications →
Digital Datasets). :func:`aixm_to_ed269` reads its ``aixm:Airspace`` features — the Flight
Restriction Zones (FRZ) of protected aerodromes, prisons and National Security Act sites, the
aerodromes' Runway Protection Zones (RPZ), other restricted (R), danger (D) and prohibited (P)
areas — and returns the ED-269 document the zone
reader already handles (:mod:`.geozones`), so they get the same vertical bands, permission states
and limits as any national zone file.

- Restriction: P → PROHIBITED; R (FRZ, RPZ and the other restricted areas) → REQ_AUTHORISATION;
  D → CONDITIONAL, with a note to check whether it is active.
- Boundary: geodesic strings and line segments by their points; arcs by centre point and circles
  every 2°. Arc angles are bearings from true north, swept from the start angle to the end angle
  in the direction of their difference (the dataset's RPZ arcs check out against its own KML).
  A part of a ring that follows the coast (``xlink:href`` to a GeoBorder) takes that border's
  points between the vertices either side.
- Heights in feet: SFC → AGL, MSL → AMSL, flight levels (STD) → AMSL at 100 ft per level, an
  approximation the zone's message says.

NATS's terms: the dataset must not be redistributed in its original published form; it may be
incorporated into a value-added product. AirBrief fetches it on the user's machine and never
ships it, and a pack holding it is recorded as not to be passed on.
"""

from __future__ import annotations

import math
from typing import Any

from lxml import etree
from pyproj import Geod

AIXM = "http://www.aixm.aero/schema/5.1"
GML = "http://www.opengis.net/gml/3.2"
XLINK = "http://www.w3.org/1999/xlink"
NS = {"aixm": AIXM, "gml": GML, "xlink": XLINK}

ARC_STEP_DEG = 2.0
_GEOD = Geod(ellps="WGS84")
_METRES = {"[nmi_i]": 1852.0, "NM": 1852.0, "m": 1.0, "M": 1.0, "km": 1000.0, "KM": 1000.0, "[ft_i]": 0.3048, "FT": 0.3048}
_REFERENCE = {"SFC": "AGL", "MSL": "AMSL", "STD": "AMSL"}
_RESTRICTION = {"P": "PROHIBITED", "R": "REQ_AUTHORISATION", "D": "CONDITIONAL"}
_MESSAGE = {
    # aerodromes, prisons and National Security Act sites: who gives permission is in the notes
    "FRZ": "Flight Restriction Zone: fly only with the permission its UK AIP entry names",
    "RPZ": "Runway Protection Zone, part of the aerodrome's Flight Restriction Zone: fly only with permission "
           "from its air traffic control, or from the aerodrome when ATC is not operating",
    "R": "Restricted area applicable to unmanned aircraft: fly only with the permission its UK AIP entry names",
    "P": "Prohibited area",
    "D": "Danger area: check whether it is active (NOTAM, UK AIP ENR 5.1) before flight",
}


def _parser() -> etree.XMLParser:
    # the file comes from outside: no entities, DTDs or network, as for KML uploads (io/kml.py)
    return etree.XMLParser(resolve_entities=False, no_network=True, load_dtd=False, dtd_validation=False,
                           huge_tree=False, remove_comments=True, remove_pis=True, recover=False)


def _lonlat(pos: Any) -> tuple[float, float]:
    lat, lon = (float(v) for v in (pos.text or "").split()[:2])  # EPSG:4326: latitude first
    return lon, lat


def _points(segment: Any) -> list[tuple[float, float]]:
    return [_lonlat(p) for p in segment.iterfind(".//gml:pos", NS)]


def _metres(el: Any) -> float:
    return float(el.text) * _METRES[el.get("uom", "m")]


def _arc(centre: tuple[float, float], radius_m: float, start: float, end: float) -> list[tuple[float, float]]:
    sweep = end - start
    steps = max(1, math.ceil(abs(sweep) / ARC_STEP_DEG))
    out = []
    for i in range(steps + 1):
        lon, lat, _ = _GEOD.fwd(centre[0], centre[1], start + sweep * i / steps, radius_m)
        out.append((lon, lat))
    return out


def _nearest(points: list[tuple[float, float]], p: tuple[float, float]) -> int:
    return min(range(len(points)), key=lambda i: (points[i][0] - p[0]) ** 2 + (points[i][1] - p[1]) ** 2)


def _ring(ring: Any, borders: dict[str, list[tuple[float, float]]]) -> list[tuple[float, float]]:
    parts: list[list[tuple[float, float]] | str] = []
    for member in ring.iterfind("gml:curveMember", NS):
        href = member.get(f"{{{XLINK}}}href")
        if href:
            parts.append(href.rsplit(":", 1)[-1])
            continue
        segments = member.find(".//gml:segments", NS)
        for seg in segments if segments is not None else []:
            kind = etree.QName(seg).localname
            if kind in ("GeodesicString", "LineStringSegment"):
                parts.append(_points(seg))
            elif kind in ("ArcByCenterPoint", "CircleByCenterPoint"):
                centre = _points(seg)[0]
                radius = _metres(seg.find("gml:radius", NS))
                if kind == "CircleByCenterPoint":
                    parts.append(_arc(centre, radius, 0.0, 360.0))
                else:
                    parts.append(_arc(centre, radius, float(seg.findtext("gml:startAngle", namespaces=NS)),
                                      float(seg.findtext("gml:endAngle", namespaces=NS))))
            else:
                raise ValueError(f"unsupported boundary segment {kind}")
    out: list[tuple[float, float]] = []
    for i, part in enumerate(parts):
        if isinstance(part, str):
            border = borders[part]
            after = next((p for p in parts[i + 1:] if not isinstance(p, str)), None)
            if not out or not after:
                raise ValueError("a coast-following boundary needs vertices on both sides")
            a, b = _nearest(border, out[-1]), _nearest(border, after[0])
            part = border[a:b + 1] if a <= b else border[b:a + 1][::-1]
        # segments share their end points
        out += part[1:] if out and part and part[0] == out[-1] else part
    if out and out[0] != out[-1]:
        out.append(out[0])
    return out


def _notes(slice_: Any, limit: int = 3) -> list[str]:
    notes = []
    # when a danger area is active comes first, then the remarks (who gives permission)
    found = [*slice_.iterfind("aixm:activation/aixm:AirspaceActivation/aixm:annotation/aixm:Note", NS),
             *slice_.iterfind("aixm:annotation/aixm:Note", NS)]
    for note in found:
        text = " ".join(" ".join((t.text or "").split()) for t in note.iterfind(".//aixm:note", NS)).strip()
        if text:
            notes.append(text[:400])
    return notes[:limit]


def _limit(volume: Any, which: str) -> tuple[float | None, str]:
    el = volume.find(f"aixm:{which}Limit", NS)
    ref = volume.findtext(f"aixm:{which}LimitReference", default="SFC", namespaces=NS)
    if el is None or el.text is None:
        return None, _REFERENCE.get(ref, "AGL")
    text = el.text.strip().upper()
    if text in ("UNL", "UNLIMITED"):
        return None, _REFERENCE.get(ref, "AGL")
    if text == "GND":
        return 0.0, "AGL"
    feet = float(text) * (100.0 if el.get("uom") == "FL" else 1.0)
    return feet, _REFERENCE.get(ref, "AGL")


# @relation(LLR-IO-013, scope=function)
def aixm_to_ed269(data: bytes, *, published: str | None = None) -> dict[str, Any]:
    """The ED-269 document of the UAS restrictions in a NATS AIXM 5.1 file. ``published`` (the
    AIRAC date, ``YYYY-MM-DD``) becomes ``datasetMetadata.issued``. Raises ``ValueError`` when the
    file is not an AIXM message or a boundary can't be read."""
    root = etree.fromstring(data, _parser())
    if etree.QName(root).localname != "AIXMBasicMessage":
        raise ValueError("not an AIXM 5.1 message")
    borders: dict[str, list[tuple[float, float]]] = {}
    for border in root.iter(f"{{{AIXM}}}GeoBorder"):
        uuid = border.findtext("gml:identifier", namespaces=NS)
        curve = border.find(".//aixm:border", NS)
        if uuid and curve is not None:
            borders[uuid.strip()] = _points(curve)
    features = []
    for airspace in root.iter(f"{{{AIXM}}}Airspace"):
        ts = airspace.find("aixm:timeSlice/aixm:AirspaceTimeSlice", NS)
        if ts is None:
            continue
        kind = ts.findtext("aixm:type", default="", namespaces=NS).strip()
        if kind not in _RESTRICTION:
            continue
        local = ts.findtext("aixm:localType", default="", namespaces=NS).strip()
        designator = ts.findtext("aixm:designator", default="", namespaces=NS).strip()
        name = ts.findtext("aixm:name", default="", namespaces=NS).strip() or designator
        volumes = []
        flight_level = False
        for vol in ts.iterfind("aixm:geometryComponent/aixm:AirspaceGeometryComponent/aixm:theAirspaceVolume/aixm:AirspaceVolume", NS):
            ring = vol.find(".//gml:exterior/gml:Ring", NS)
            if ring is None:
                continue
            try:
                coords = _ring(ring, borders)
            except (KeyError, ValueError, TypeError, AttributeError) as exc:
                raise ValueError(f"{designator or name}: {exc}") from exc
            lower, lower_ref = _limit(vol, "lower")
            upper, upper_ref = _limit(vol, "upper")
            flight_level = flight_level or any(
                (vol.find(f"aixm:{w}Limit", NS) is not None and vol.find(f"aixm:{w}Limit", NS).get("uom") == "FL")
                for w in ("lower", "upper"))
            volumes.append({
                "uomDimensions": "FT",
                "lowerLimit": lower, "lowerVerticalReference": lower_ref,
                "upperLimit": upper, "upperVerticalReference": upper_ref,
                "horizontalProjection": {"type": "Polygon", "coordinates": [[list(p) for p in coords]]},
            })
        if not volumes:
            continue
        message = [_MESSAGE.get(local, _MESSAGE[kind])]
        if flight_level:
            message.append("A limit given as a flight level is read as 100 ft per level above mean sea level")
        message += [n.rstrip(". ") for n in _notes(ts)]
        features.append({
            "identifier": designator or name,
            "country": "GBR",
            "name": f"{name} {local}".strip() if local else name,
            "type": "COMMON",
            "restriction": _RESTRICTION[kind],
            "reason": ["AIR_TRAFFIC"] if local in ("FRZ", "RPZ") else ["OTHER"],
            "message": ". ".join(message),
            "zoneAuthority": [{"name": "UK AIP ENR 5.1 (NATS)"}],
            "applicability": [{"permanent": "YES"}],
            "geometry": volumes,
        })
    doc: dict[str, Any] = {"title": "UK UAS restrictions (NATS, UK AIP ENR 5.1)", "features": features}
    if published:
        doc["datasetMetadata"] = {"issued": published, "provider": "NATS (UK AIP ENR 5.1)"}
    return doc
