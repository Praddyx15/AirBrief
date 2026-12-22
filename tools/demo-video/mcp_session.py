"""The session the MCP teaser shows: one flight through both servers, over stdio, as an assistant
starts them.

    python mcp_session.py --work DIR --area AREA.geojson --log FLIGHT.ulg --flightmd FLIGHTMD_DIR

--work holds the area file and gets the FlightMD report, which AirBrief then reads from there.
Prints one JSON object: the tools each server lists, and every call with its answer.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

from mcp.client import Client
from mcp.client.stdio import StdioServerParameters

ROOT = Path(__file__).resolve().parents[2]
REPORT = "flight-report.json"


def venv_python(folder: Path) -> str:
    win = folder / ".venv" / "Scripts" / "python.exe"
    return str(win if win.exists() else folder / ".venv" / "bin" / "python")


async def session(args: argparse.Namespace) -> dict:
    work = args.work.resolve()
    airbrief = StdioServerParameters(command=sys.executable, cwd=ROOT, args=[
        "-m", "airbrief_core.mcp_server", "--datapacks", str(args.datapacks.resolve()), "--files", str(work)])
    python = args.flightmd_python or venv_python(args.flightmd)
    flightmd = StdioServerParameters(command=python, cwd=args.flightmd, args=[
        "-m", "flightmd_core.mcp_server", "--files", str(args.log.resolve().parent)])
    calls = []

    async def ask(client: Client, server: str, tool: str, **arguments: object) -> dict:
        res = await client.call_tool(tool, arguments)
        if res.is_error:
            sys.exit(f"{server} {tool}: {res.content[0].text}")
        answer = res.structured_content
        calls.append({"server": server, "tool": tool, "arguments": arguments, "result": answer})
        return answer

    async with Client(airbrief) as a, Client(flightmd) as f:
        tools = {"airbrief": [t.name for t in (await a.list_tools()).tools],
                 "flightmd": [t.name for t in (await f.list_tools()).tools]}
        check = await ask(a, "airbrief", "run_analysis", kind="airspace", file=args.area)
        flight = await ask(f, "flightmd", "analyse_log", log_path=args.log.name)
        await ask(f, "flightmd", "get_param_sheet", report=flight["report_id"])
        report = await ask(f, "flightmd", "get_report", report=flight["report_id"])
        text = json.dumps(report)
        (work / REPORT).write_text(text, encoding="utf-8")
        # megabytes of chart data: the teaser only needs to know it was handed over
        calls[-1]["result"] = {"saved_as": REPORT, "bytes": len(text.encode("utf-8"))}
        audit = await ask(a, "airbrief", "audit_flight", report_file=REPORT)
        await ask(a, "airbrief", "get_brief", run_ids=[check["run_id"], audit["run_id"]])
    return {"tools": tools, "calls": calls}


ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
ap.add_argument("--work", type=Path, required=True)
ap.add_argument("--area", required=True, help="the area file's name in --work")
ap.add_argument("--log", type=Path, required=True)
ap.add_argument("--flightmd", type=Path, required=True, help="FlightMD's folder")
ap.add_argument("--flightmd-python", help="default: the .venv in FlightMD's folder")
ap.add_argument("--datapacks", type=Path,
                default=Path(os.environ.get("DATAPACK_DIR", ROOT / "data" / "datapacks")))
print(json.dumps(asyncio.run(session(ap.parse_args()))))
