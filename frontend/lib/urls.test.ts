// covers: LLR-WEB-006
import { describe, expect, it } from "vitest";
import { flightmdReportUrl, safeHttpUrl, validateFlightmdUrl } from "./urls";

describe("validateFlightmdUrl", () => {
  it("accepts an empty field and a plain http(s) base URL", () => {
    expect(validateFlightmdUrl("")).toBeNull();
    expect(validateFlightmdUrl("   ")).toBeNull();
    expect(validateFlightmdUrl("https://flightmd.example.org")).toBeNull();
    expect(validateFlightmdUrl(" https://flightmd.example.org/base/ ")).toBeNull();
  });

  it("says what is wrong with anything else", () => {
    expect(validateFlightmdUrl("flightmd.example.org")).toBe(
      "Enter a full URL including https://, for example https://flightmd.example.org.",
    );
    expect(validateFlightmdUrl("ftp://example.org")).toBe("Only http:// and https:// URLs are supported.");
    expect(validateFlightmdUrl("javascript:alert(1)")).toBe("Only http:// and https:// URLs are supported.");
    expect(validateFlightmdUrl("https://user:secret@example.org")).toBe("Do not put a user name or password in the URL.");
    expect(validateFlightmdUrl("https://example.org/?a=1")).toBe("Enter the base URL only, without ?query or #fragment.");
    expect(validateFlightmdUrl("https://example.org/#top")).toBe("Enter the base URL only, without ?query or #fragment.");
  });
});

describe("safeHttpUrl", () => {
  it("normalises an http(s) URL", () => {
    expect(safeHttpUrl("https://example.org")).toBe("https://example.org/");
    expect(safeHttpUrl(" http://example.org/a b ")).toBe("http://example.org/a%20b");
    expect(safeHttpUrl("HTTPS://EXAMPLE.ORG/Path")).toBe("https://example.org/Path");
  });

  it("never returns a script, data or credentialed link", () => {
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("data:text/html,hi")).toBeNull();
    expect(safeHttpUrl("https://user@example.org")).toBeNull();
    expect(safeHttpUrl("not a url")).toBeNull();
    expect(safeHttpUrl("")).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
  });
});

describe("flightmdReportUrl", () => {
  it("joins the base and the escaped report id", () => {
    expect(flightmdReportUrl("https://flightmd.example.org", "abc")).toBe("https://flightmd.example.org/report/abc");
    expect(flightmdReportUrl("https://flightmd.example.org/base///", "a b/c")).toBe("https://flightmd.example.org/base/report/a%20b%2Fc");
  });

  it("is null without a valid base or an id", () => {
    expect(flightmdReportUrl("https://example.org/?q=1", "abc")).toBeNull();
    expect(flightmdReportUrl("javascript:alert(1)", "abc")).toBeNull();
    expect(flightmdReportUrl(null, "abc")).toBeNull();
    expect(flightmdReportUrl("https://example.org", "")).toBeNull();
  });
});
