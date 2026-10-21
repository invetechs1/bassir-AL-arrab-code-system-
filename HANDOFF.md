# Alarrab CodeVision AI — handoff

A Saudi engineering and interior-design platform: preliminary regulatory
review, generated 2D drawings, seven discipline agents, and two renderers.

## Run it

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python3 -m app.cli seed      # prints a generated admin password — keep it
python3 -m app.cli serve     # http://localhost:8000/ui
python3 -m unittest discover -s tests    # 118 tests, no network needed
```

Everything is plain FastAPI + SQLAlchemy + vanilla JS. There is no build
step, no bundler and no front-end framework: `web/app.js` is loaded as-is.

## What is where

| Path | What it is |
|---|---|
| `app/agents/` | the seven discipline agents and the clash coordinator |
| `app/api/` | FastAPI routes; `routes_design.py` runs the agents |
| `app/security/` | auth, permissions, upload validation, CSP headers |
| `web/app.js` | the whole front end: room layout, 2D sheets, panels |
| `tools/render/` | the 3D pipeline (see `tools/render/README.md`) |
| `tests/` | 118 tests |

## Two things to understand before changing anything

**One source of truth.** The room program and the furniture live in
`web/app.js` (`villaRooms`, `planFurniture`, `villaFurnitureSolids`).
`tools/render/extract_geometry.py` drives the live page with Playwright and
dumps what the drawing engine computed, so the drawings and the renders
cannot disagree. If you reimplement a layout in Python "to make rendering
easier", that guarantee is gone.

Two places deliberately mirror each other and must be changed together:
`slabThickness()` in `web/app.js` mirrors `app/agents/structural.py`, and the
`FINISH` table in `web/app.js` mirrors `FINISHES` in
`app/agents/interior.py`. Both say so in a comment.

**Governance.** Every shipped rule is `status="draft"` and
`is_active=False`, every payload carries `advisory_only: true`,
`official_basis: false` and a bilingual disclaimer, and nothing is ever
presented as an official approval. Tests enforce this. It is a product
requirement, not decoration: the system gives preliminary review, and a
licensed engineering office signs off before anything reaches an authority.

`AUTH_REQUIRED` defaults to off in development and on in production
(`.env.example` sets it). With it on: no credentials → 401, forged token →
401, `/v1/health` stays public.

## Rendering

`tools/render/README.md` has the detail. In short: POV-Ray is the default
backend, Blender/Cycles is a second one, and both read the same component
library — `povparse.py` parses back the solids `library.py` emits so a sofa
cannot differ between them. Grading, including automatic per-frame exposure
metering, is shared in `post.py`.

Renders need `povray` or `blender` on PATH; nothing else in the system does.

## Known gaps

- No bitmap texture maps and no HDRI environment, so materials are smooth
  procedurals. This is the main thing between the output and a V-Ray still.
- The kitchen run does not scale to very large rooms the way the living room
  and bedrooms now do.
- `tools/render/README.md` lists three traps that cost real debugging time
  (refractive caustics, portal normals, the `cycles.py` name collision).
