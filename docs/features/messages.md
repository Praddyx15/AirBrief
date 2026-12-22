# UI text in message files

The web app is English only, but every word it shows lives in `frontend/messages/en/`, one JSON
file per area (`labels.json`, `airspace.json`, …), merged in `messages/en/index.ts`. A wording fix
is made once, and a second language would be one more folder.

## Using them

- In a component: `const t = useTranslations("airspace");` then `t("checkButton")`, or
  `t("bandsReached", { count })`. Text with a link or emphasis: `t.rich("redZones", { link: (c) => <a …>{c}</a> })`.
- Outside React (map layer builders, CSV and report helpers): `tr("airspace.legendNote")` from
  `lib/messages.ts`, the same messages.
- The label maps in `lib/labels.ts` read their values straight from `labels.json`; their names
  and types are unchanged.
- Counts use ICU plurals (`{count, plural, one {# zone} other {# zones}}`). Numbers, lengths and
  dates are still formatted by `lib/format.ts` and passed in as values, so units follow the
  user's setting.

## The check

Keys are typed (`types/next-intl.d.ts`): asking for a key that isn't in the files fails `tsc`, and
so `npm run typecheck` and the build. The English text is the same as before the move, so the
browser tests, which find elements by their visible names, didn't change.

Text the API writes (issue messages, the brief's sentences, statements) comes from Python and
stays English there.
