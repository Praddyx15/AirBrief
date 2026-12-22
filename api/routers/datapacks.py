"""``/api/datapacks/build/``: build a data pack from the web app, one at a time.

Off unless ``ALLOW_PACK_BUILDS`` allows it (by default: on in development, off in production),
because a build downloads from the pack sources and writes into ``DATAPACK_DIR``.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends

from ..deps import AppContext, get_ctx
from ..errors import ApiError
from ..packbuild import PackBuilder
from ..schemas import ErrorResponse, PackBuildInfo, PackBuildRequest
from . import route

router = APIRouter(tags=["datapacks"])

_OFF = {403: {"model": ErrorResponse, "description": "pack_builds_off"}}


def _builder(ctx: AppContext) -> PackBuilder:
    if not ctx.settings.pack_builds_enabled or ctx.builds is None:
        raise ApiError("pack_builds_off", "Building data packs from the app is off on this server (ALLOW_PACK_BUILDS).")
    return ctx.builds


@route(router, "GET", "/api/datapacks/build/", response_model=PackBuildInfo | None, responses=_OFF,
       summary="The pack build running, or the last one")
def get_build(ctx: AppContext = Depends(get_ctx)) -> PackBuildInfo | None:
    """Null when no pack was built since the API started."""
    return _builder(ctx).current()


@route(
    router,
    "POST",
    "/api/datapacks/build/",
    response_model=PackBuildInfo,
    status_code=202,
    responses={
        **_OFF,
        409: {"model": ErrorResponse, "description": "build_running, pack_exists"},
        422: {"model": ErrorResponse, "description": "invalid_params: the bbox is over 2° × 2°, an unknown layer"},
    },
    summary="Build a data pack",
)
def start_build(body: PackBuildRequest, ctx: AppContext = Depends(get_ctx)) -> PackBuildInfo:
    """Starts ``python -m seed.datapack --bbox …`` for the area; poll ``GET`` for its progress.
    The new pack is listed in ``/api/meta/`` once it is written."""
    return _builder(ctx).start(body)


@route(router, "DELETE", "/api/datapacks/build/", response_model=PackBuildInfo,
       responses={**_OFF, 409: {"model": ErrorResponse, "description": "no_build_running"}},
       summary="Stop the pack build")
def cancel_build(ctx: AppContext = Depends(get_ctx)) -> PackBuildInfo:
    """Nothing is kept of a stopped build."""
    return _builder(ctx).cancel()
