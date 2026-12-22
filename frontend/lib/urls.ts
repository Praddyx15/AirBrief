/**
 * URL rules shared by Settings and the flight-audit "Open in FlightMD" link.
 *
 * Only absolute http(s) URLs without credentials are ever rendered as links, so a stored value
 * cannot become a `javascript:` or `data:` link.
 */

import { tr } from "./messages";

/** Validate the FlightMD base URL typed in Settings: an error message, or null when valid/empty. */
// @relation(LLR-WEB-006, scope=function)
export function validateFlightmdUrl(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return tr("app.flightmdUrl.notUrl");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return tr("app.flightmdUrl.protocol");
  if (!url.hostname) return tr("app.flightmdUrl.host");
  if (url.username || url.password) return tr("app.flightmdUrl.credentials");
  if (url.search || url.hash) return tr("app.flightmdUrl.baseOnly");
  return null;
}

/** The value as a normalised absolute http(s) URL with a host and no credentials, else null. */
// @relation(LLR-WEB-006, scope=function)
export function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** `<base>/report/<id>` for a valid FlightMD base URL (see `validateFlightmdUrl`), else null. */
// @relation(LLR-WEB-006, scope=function)
export function flightmdReportUrl(base: string | null | undefined, reportId: string | null | undefined): string | null {
  if (!base || !reportId || validateFlightmdUrl(base) !== null) return null;
  const root = safeHttpUrl(base);
  if (!root) return null;
  return `${root.replace(/\/+$/, "")}/report/${encodeURIComponent(reportId)}`;
}
