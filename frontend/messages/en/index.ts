import airspace from "./airspace.json";
import app from "./app.json";
import environment from "./environment.json";
import evtol from "./evtol.json";
import flightAudit from "./flightAudit.json";
import groundRisk from "./groundRisk.json";
import labels from "./labels.json";
import landing from "./landing.json";
import layout from "./layout.json";
import lineOfSight from "./lineOfSight.json";
import map from "./map.json";
import measure from "./measure.json";
import modules from "./modules.json";
import pages from "./pages.json";
import report from "./report.json";
import settings from "./settings.json";
import shows from "./shows.json";
import survey from "./survey.json";
import ui from "./ui.json";
import upload from "./upload.json";
import workspace from "./workspace.json";

// One namespace per file. English only, but every UI string lives here, so a typo is fixed once.
const messages = {
  airspace,
  app,
  environment,
  evtol,
  flightAudit,
  groundRisk,
  labels,
  landing,
  layout,
  lineOfSight,
  map,
  measure,
  modules,
  pages,
  report,
  settings,
  shows,
  survey,
  ui,
  upload,
  workspace,
};

export default messages;
