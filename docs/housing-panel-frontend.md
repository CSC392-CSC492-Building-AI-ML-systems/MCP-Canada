# Housing frontend implementation

For setup use the [README](../README.md); for map behavior see
[housing workspace](housing-workspace.md). This guide describes the implemented UI,
not the original frontend-only mockup.

## Selection and rendering

`ExplorationWorkspace` owns `{ boundarySetId, geographyId, year }`. The map and
`CensusTimeline` update this shared selection; the details panel loads matching reviewed
observations. The current wrapper supplies a live Mapbox map, not a blank map slot.
See `frontend/src/components/explorer/` and `frontend/src/components/map/`.

## Profile and scores

The profile stores budget, income, two optional regular destinations, travel mode,
priorities and six factor weights in tab session storage. Resolve each address by
selecting a Mapbox suggestion. Initial hydration waits for the saved profile before
mounting the autosaving form, preventing empty inputs from overwriting saved addresses.

`workflow/scoring.ts` supplies scores to the sidebar, comparisons and recommendations.
`workflow/commutes.ts` and `lib/routing.ts` supply real travel times. Weight 0 excludes
a factor, not its displayed time; an unavailable factor is excluded rather than scored
as zero. A long available trip can correctly score 0. Destination storage keys still
use `work` and `school` for compatibility with existing profiles.

`Teacher` shares chat/context across pages and connects to Django's teacher endpoint.
This is separate from deterministic scoring. No model key is needed for frontend tests.

## Data display rules

- Source and reference years accompany data. Census income can reference the year before the Census.
- Current and historical neighbourhood boundaries are separate; only reviewed crosswalk derivations are used.
- Census shelter costs are not bedroom-specific advertised rents. CMHC CMA/zone rents stay regional.
- Missing cells remain unavailable. Amenity/travel snapshots are present-day, not historical services.
- Raw money is nominal unless explicitly adjusted by an inflation feature/tool with its CPI basis shown.
- The personal rent-to-income illustration is distinct from the source-published housing-burden percentage.

## Checks

From the root after installing dependencies:

```sh
(cd frontend && npm run typecheck)
(cd frontend && npm run lint)
(cd frontend && npm test)
```

Run `npm run build` inside `frontend/` with the dev server stopped. Relevant regressions
cover profile hydration, saved destination compatibility, independent route requests,
recommendation weights, score explanations, source selection and map/timeline year sync.
