# Crop rendering pixel acceptance

Chromium 149.0.7827.55 rendered the repository photograph `public/images/darkroom-demo-landscape.jpg` (1200×800) from baseline `fb6266f` and from `a76e4a3` with the shared Gold 200 strip outline change. Settings were Gold 200, legacy imaging, legacy-template edges, preview mode, PNG, and `grainIntensity=0`. The one-photo strip followed the normal strip rendering path. Both routes used focus (0.35, 0.65), zoom 1.2, and zero quarter turns. The Worker renderer was called directly so a main-thread fallback could not satisfy the comparison.

The probe decoded the PNG and compared the RGB mean of each 8×8 block, including partial blocks at canvas edges, as in `tests/e2e/routeComparison.ts`. Dimensions and block counts matched for every comparison. The acceptance threshold was `maxAbs < 4`.

| Criterion | Angle | Comparison | Dimensions | Blocks | maxAbs | meanAbs |
| --- | ---: | --- | --- | ---: | ---: | ---: |
| CA2 | 0° | Before and after, main-thread single | 1397×1286 | 28175 | 0 | 0 |
| CA2 | 0° | Before and after, Worker single | 1397×1286 | 28175 | 0 | 0 |
| CA2 | 0° | Before and after, main-thread strip | 1121×1038 | 18330 | 2.562500 | 0.067017 |
| CA2 | 0° | Before and after, Worker strip | 1121×1038 | 18330 | 2.531250 | 0.061467 |
| CA3 | 0° | Main-thread and Worker single | 1397×1286 | 28175 | 2.911458 | 0.463934 |
| CA3 | 0° | Main-thread and Worker strip | 1121×1038 | 18330 | 0.406250 | 0.002548 |
| CA3 | 13° | Main-thread and Worker single | 1397×1286 | 28175 | 2.625000 | 0.463704 |
| CA3 | 13° | Main-thread and Worker strip | 1121×1038 | 18330 | 0.432292 | 0.002495 |

Before the fix, the baseline and the merged strip both had `maxAbs = 5.078125` between routes. Their worst block began at (1080, 992), on the lower row outline. The main thread drew an 8%-opacity outline and the Worker omitted it. Both routes now draw a shared 4%-opacity outline. The measured deltas against each route's own zero-angle baseline also meet CA2.

To reproduce, serve a temporary snapshot of `fb6266f` and the candidate with Vite. From Chromium, call `processImage` and `generateFilmStrip` from `services/filmEngine.ts` and the corresponding methods from `createWorkerRenderer` in `services/filmWorkerClient.ts` with the same fixture, settings, and transform. Compare the decoded block means across revisions at 0° and between routes at 0° and 13°.
