import type messages from "../messages/en";

// Typed keys: a message the code asks for but en/*.json lacks fails tsc, and so the build.
declare module "next-intl" {
  interface AppConfig {
    Locale: "en";
    Messages: typeof messages;
  }
}
