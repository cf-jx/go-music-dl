# Design QA

- Source visual: `/Users/scf/workspace/音乐下载/design-reference.png`
- Source dimensions: `1487x1058`
- Implementation screenshot: `/tmp/tuneflow-ui-audit/09-final-search.jpeg`
- Implementation viewport: `1336x768`
- Cookie modal screenshot: `/tmp/tuneflow-ui-audit/13-cookie-modal-clear.jpeg`
- Full-view comparison: `/tmp/tuneflow-ui-audit/12-final-reference-comparison.png`
- Comparison dimensions: `2672x950`
- State: Jamendo-only search for `test`, 20 results, first rows visible

## Normalization

The reference was scaled to `1336px` wide and cropped to `1336x950`. The
implementation remained at native `1336x768` and was padded to `1336x950`.
Both were placed in one side-by-side comparison input without changing the
implementation density.

## Full-View Findings

- P0: none.
- P1: none.
- P2: none.
- The implementation matches the reference hierarchy: narrow utility rail,
  oversized serif query, compact source summary, flat result table, restrained
  blue actions, and visible results above the fold.
- Row spacing, cover sizing, column alignment, borders, and action density are
  coherent at the native desktop viewport.
- The settings modal keeps the same restrained visual language and does not
  expose saved Cookie values in the DOM.

## Comparison History

- P1 before: the source-card grid dominated the first viewport.
  Fix: collapse source management into a compact summary by default.
- P1 before: a separate heading and conventional input competed for hierarchy.
  Fix: make the query field the primary serif focal point.
- P1 before: the sidebar was mostly empty and visually disconnected.
  Fix: add a narrow structured rail with search, settings, and Cookie login.
- P2 before: result rows lacked real covers and useful metadata columns.
  Fix: render source covers plus album, duration, source, and download columns.
- P2 before: the interface used a monotone green palette.
  Fix: use neutral surfaces, black typography, and focused blue actions.
- Post-fix: the combined comparison shows no remaining P0, P1, or P2 mismatch.

## Intentional Deviations

- The reference player is omitted because TuneFlow now has one product job:
  search and download music.
- The shorter desktop viewport uses a one-line query so results remain above
  the fold.
- The source strip uses dynamic provider names instead of fixed brand artwork
  because TuneFlow supports twelve runtime-configurable providers.

## Functional Evidence

- Source management expanded and collapsed through Computer Use.
- Jamendo search returned 20 real results with artwork.
- A result downloaded to
  `data/downloads/Testaïshi 3 - Testicore.mp3`.
- The downloaded file is valid MPEG Layer III audio.
- Saved Cookie inputs display a non-secret replacement placeholder while QR
  login and manual replacement remain available.
- Saved Cookie entries expose an explicit staged clear action; cancelling the
  modal leaves the persisted login intact.

final result: passed
