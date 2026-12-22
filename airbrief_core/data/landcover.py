"""Land-cover layer of a data pack (``landcover.geojson``): OpenStreetMap areas in a few classes.

Polygons carry ``land_cover`` (built_up, farmland, forest, grass_open, water or other), ``tag`` (the
OSM tag the class comes from, e.g. ``landuse=meadow``), ``name`` and ``area_m2``.
:data:`OSM_LAND_COVER` maps the tags; :func:`land_cover_of` reads ``natural`` first, then
``landuse``, then ``leisure``: an area tagged ``natural=wetland`` and ``landuse=meadow`` is water.

OSM areas overlap: a pond in a park in a residential area. :meth:`LandCoverIndex.classify` gives
a point the class of the smallest area that contains it, the most specific one.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from pathlib import Path
from typing import Any, cast, get_args

import numpy as np
import shapely

from ..models.ground_risk_volume import LandCoverClass
from .vectors import PolygonFeature, PolygonIndex

__all__ = ["OSM_LAND_COVER", "LandCoverIndex", "land_cover_of"]

OSM_LAND_COVER: dict[str, dict[str, LandCoverClass]] = {
    "natural": {
        "water": "water", "wetland": "water",
        "wood": "forest", "scrub": "forest",
        "grassland": "grass_open", "heath": "grass_open", "sand": "grass_open", "beach": "grass_open",
        "bare_rock": "other", "scree": "other",
    },
    "landuse": {
        "reservoir": "water", "basin": "water",
        "residential": "built_up", "commercial": "built_up", "industrial": "built_up", "retail": "built_up",
        "construction": "built_up", "railway": "built_up", "education": "built_up", "institutional": "built_up",
        "religious": "built_up", "garages": "built_up", "farmyard": "built_up", "greenhouse_horticulture": "built_up",
        "farmland": "farmland", "orchard": "farmland", "vineyard": "farmland", "plant_nursery": "farmland",
        "allotments": "farmland",
        "forest": "forest",
        "grass": "grass_open", "meadow": "grass_open", "recreation_ground": "grass_open", "village_green": "grass_open",
        "greenfield": "grass_open",
        "cemetery": "other", "quarry": "other", "landfill": "other", "military": "other", "brownfield": "other",
    },
    "leisure": {"park": "grass_open", "pitch": "grass_open", "golf_course": "grass_open", "common": "grass_open"},
}
"""OSM key → value → land-cover class. Tags not listed here are not land cover."""

_CLASSES = frozenset(get_args(LandCoverClass))


# @relation(LLR-RAS-015, scope=function)
def land_cover_of(tags: Mapping[str, Any]) -> tuple[LandCoverClass, str] | None:
    """The class of an OSM element and the tag it comes from, or None when no tag is land cover."""
    for key, classes in OSM_LAND_COVER.items():
        value = tags.get(key)
        if isinstance(value, str) and value in classes:
            return classes[value], f"{key}={value}"
    return None


class LandCoverIndex(PolygonIndex):
    """Land-cover polygons of a known class in a Shapely ``STRtree``."""

    def __init__(self, features: Iterable[PolygonFeature] = ()) -> None:
        super().__init__(f for f in features if f.get("land_cover") in _CLASSES)
        # Planar areas scaled to the latitude: only their order matters.
        lats = shapely.get_y(shapely.centroid(self._geoms))
        self._areas = shapely.area(self._geoms) * np.cos(np.radians(lats))

    @classmethod
    def from_geojson(cls, source: Path | str | dict[str, Any]) -> LandCoverIndex:
        return cls(PolygonIndex.from_geojson(source).features)

    # @relation(LLR-RAS-015, scope=function)
    def classify(
        self, lons: Sequence[float] | np.ndarray, lats: Sequence[float] | np.ndarray
    ) -> tuple[list[LandCoverClass | None], list[str | None]]:
        """Class and OSM tag of the smallest area containing each point; None outside every area."""
        x = np.asarray(lons, dtype=np.float64).ravel()
        y = np.asarray(lats, dtype=np.float64).ravel()
        classes: list[LandCoverClass | None] = [None] * x.size
        tags: list[str | None] = [None] * x.size
        if self._tree is None or x.size == 0:
            return classes, tags
        finite = np.isfinite(x) & np.isfinite(y)
        sel = np.nonzero(finite)[0]
        pairs = self._tree.query(shapely.points(x[sel], y[sel]), predicate="intersects")
        if pairs.size == 0:
            return classes, tags
        order = np.lexsort((self._areas[pairs[1]], pairs[0]))
        point, polygon = pairs[0][order], pairs[1][order]
        first = np.ones(point.size, dtype=bool)
        first[1:] = point[1:] != point[:-1]
        for p, f in zip(point[first], polygon[first], strict=True):
            feature = self.features[int(f)]
            classes[int(sel[p])] = cast(LandCoverClass, feature.get("land_cover"))
            tag = feature.get("tag")
            tags[int(sel[p])] = str(tag) if tag else None
        return classes, tags
