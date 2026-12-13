# Design system: Neural Glass

The website and both portals share one visual language: an AI lab console, not a game. Glass for surfaces,
neumorphism for controls, one cyan → violet gradient, and procedural 3D that is always optional.

Sources: `frontend/src/styles/app.css` (base tokens, components), `frontend/src/styles/neural-glass.css` (the
Neural Glass layer), `frontend/src/ui/` (components), `frontend/src/three/` (3D).

## Tokens

| Token | Dark (deep space) | Light (pearl) | Use |
|---|---|---|---|
| `--bg` / `--bg-soft` | `#05060a` / `#080a11` | `#f3f4f8` / `#eceef4` | page, sunken controls |
| `--surface-solid`, `--surface-2`, `--surface-3` | `#0e121c`, `#141a27`, `#1a2131` | `#ffffff`, `#eef1f6`, `#e5e9f1` | solid surfaces, raised controls |
| `--glass`, `--glass-card`, `--glass-strong` | 72 %, 80 %, 86 % of `#0e121c` | 74 %, 78 %, 90 % white | glass surfaces |
| `--ink`, `--muted`, `--subtle` | `#e6eaf2`, `#a3acbd`, `#8b95a8` | `#0b1220`, `#475569`, `#515b6e` | text |
| `--cyan`, `--violet`, `--link`, `--violet-ink` | `#22d3ee`, `#8b5cf6`, `#67e8f9`, `#a78bfa` | `#0e7490`, `#6d28d9`, `#0b6079`, `#6d28d9` | accents |
| `--accent-grad` | `#22d3ee → #a78bfa` | `#0e7490 → #6d28d9` | **the only gradient**: primary buttons, active page, counts, headline word |
| `--focus` | `#67e8f9` | `#0e7490` | focus ring |
| `--glass-blur` / `-soft` / `-strong` | 20 / 16 / 24 px | same | backdrop blur |
| `--glass-saturate` | 160 % | same | backdrop saturation |
| `--glass-edge` | 1 px inner light edge | brighter edge | every glass surface |
| `--glass-glow` | cyan + violet halo | softer | hover / focus-within on interactive glass |
| `--shadow-raised` / `--shadow-pressed` | dual shadow / inset | same | neumorphic controls |
| `--grain` | SVG turbulence tile (data URI) | same, lower opacity | fine noise on glass |

Every text colour reaches WCAG AA (4.5 : 1) on every surface in both themes; `src/styles/tokens.test.js` checks
this on each test run.

Typography: **Space Grotesk** (display: headings, numbers, eyebrows) and **Inter** (body), both variable fonts,
self-hosted from `frontend/public/fonts` (SIL OFL 1.1). No external font service: the CSP is `font-src 'self'`.
Weights in use are 400–700 (Inter covers 100–900, Space Grotesk 300–700).

## Glass rules (surfaces)

- Cards, panels, navbar, portal sidebar and top bar, dialogs, drawers, toasts, chat panel.
- `backdrop-filter: blur(16–24px) saturate(160%)`, a 1 px light inner edge (`--glass-edge`), fine grain
  (`::after`, `--grain`, 3–4.5 % opacity, `mix-blend-mode: overlay`).
- Interactive glass (`.ui-card--interactive`) lifts 4 px and gains `--glass-glow` on hover (mouse only), tilts up to
  **6°** toward the pointer (`ui/useCardTilt.js`), and shows a light reflection that follows the pointer
  (`--glare-x`, `--glare-y`). Touch screens and reduced motion get no tilt, lift or reflection.
- Text never sits directly on a 3D scene: the hero copy has its own scrim (`.hero-copy::before`).

## Neumorphism rules (controls only)

- Buttons, icon buttons, toggles, inputs, tabs, chips, stat tiles, pagination, progress ring.
- At rest: raised (`--shadow-raised`); inputs and tab tracks are sunken (`--shadow-pressed`).
- On press: pressed in (`--shadow-pressed`, 1 px down, scale 0.98). Primary buttons use the gradient and glow.
- Toggles move with a spring (`cubic-bezier(0.34, 1.56, 0.64, 1)`).
- **Focus: a 2 px ring** (`outline: 2px solid var(--focus); outline-offset: 2px`) on every focusable element.
- Touch targets are at least 44 × 44 px (`--btn-h: 2.75rem`; icon buttons 2.75 rem).

## Motion

| Interaction | Behaviour | Reduced motion |
|---|---|---|
| Page change | fade + 10 px rise, 0.32 s (`.page-enter`) | none |
| Section reveal | rises into place as it enters, scroll-driven where supported (`.story-reveal`) | none |
| Stat tiles | count up once in view, 0.9 s ease-out (`ui/useCountUp.js`); screen readers get the final value | final value at once |
| Access-code timer | progress ring drains (`ui/ProgressRing.jsx`), same `progressbar` role and values | unchanged (no animation) |
| Dialogs / lightbox | rise in, 0.28 s | none |
| Skeletons | shimmer | static |

## 3D rules

All scenes are procedural (geometry and shaders in code; no models, textures, HDR files or CDNs).

| Scene | Where | Tier `high` (desktop) | Tier `low` (phones, touch) |
|---|---|---|---|
| AI chip (`three/ChipScene.jsx`) | home hero | floating processor: glass die (drei `MeshTransmissionMaterial`) over 36 neural cells lit in waves, 28 circuit traces with light pulses running into the pins (`three/circuit.js`), holographic rings, procedural reflections (`<Lightformer>`), bloom in the dark theme (`@react-three/postprocessing`, its own chunk); floats and leans toward the cursor | translucent glass, 20 traces with half the pulses, no post-processing, DPR 1, framed larger |
| Network (`three/NeuralCoreScene.jsx`, `variant="network"`) | sign-in and password pages, behind the glass card | particles only | particles only |
| Section emblems (`three/EmblemScene.jsx`) | home: research domains (AI), events, projects, achievements | one shared canvas, one drei `<View>` per emblem | static glass icons |
| Portal aurora (`three/AuroraCanvas.jsx`) | student and admin portals | raw WebGL2 shader, ≤ 30 fps, half resolution | ≤ 20 fps |
| — | **exam screen** | **no 3D, no animated background, no blur** | same |

The home hero's poster is a still render of the chip scene, one per theme (`public/hero/ai-chip-{dark,light}.webp`,
about 55 kB each). After changing `ChipScene.jsx`, regenerate it from `frontend/` with
`node scripts/render-hero-poster.mjs` (Playwright's Chromium and ImageMagick).

Every scene goes through `three/SceneGate.jsx` (the emblems through `three/EmblemLayer.jsx`, which applies the same
rules):

1. **Never in the entry bundle.** Scenes are `React.lazy` chunks requested after first paint, on idle, when near the
   viewport. `scripts/check-chunks.mjs` fails the build if `index.html` references `vendor-three` or `vendor-r3f`.
   Post-processing is a separate chunk requested only by tier `high` in the dark theme.
2. **Poster first.** A static SVG (or the CSS aurora, or the glass icons) paints immediately and stays underneath.
3. **Tier `off` → poster only** for `prefers-reduced-motion`, no WebGL2, Data Saver (`navigator.connection.saveData`)
   or a weak device (fewer than 4 cores or less than 4 GB reported memory) — `three/capabilities.js`.
4. **Paused when not seen.** `frameloop="never"` when the scene is off-screen (IntersectionObserver) or the tab is
   hidden; the aurora also stops after 8 s without input.
5. **DPR ≤ 1.5** (`MAX_DPR`); tier `low` renders at DPR 1.
6. **Error boundary → poster.** A lost context, shader error or failed chunk load hides the scene and leaves the
   poster; the page keeps working.
7. **Pointer reactions** (cursor lean, scroll dolly) read window events passively; the canvas never takes pointer
   events, so nothing under it is blocked.

## Accessibility

- WCAG 2.1 AA contrast (token test), axe scans in the e2e suite (`portal-a11y`, `public`, `news`).
- Every canvas and poster is `aria-hidden`; no information exists only in 3D.
- Full keyboard support: 2 px focus ring, focus traps in dialogs, skip links.
- No sideways scrolling at 320–1920 px (e2e checks at 320, 360, 1024, 1440 and 1920 px).

## Tests

- Unit: `three/SceneGate.test.jsx` (tiers, reduced motion, no WebGL2, touch simplification, error boundary, DPR cap),
  `ui/useCardTilt.test.jsx` (6° limit, reflection, no tilt for touch or reduced motion).
- Browser, production build: `e2e/neural-glass.spec.js` (home H1 with motion allowed, reduced motion loads no 3D
  code, no WebGL, failed scene chunk, no tilt on touch, plain exam screen).
- Screenshots: `audit/screens.spec.js` (home, login, gallery, student dashboard, admin dashboard, live monitoring;
  both themes; 390 and 1440 px).
