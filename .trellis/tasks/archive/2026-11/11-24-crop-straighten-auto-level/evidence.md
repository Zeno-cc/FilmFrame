# Crop auto-level acceptance evidence

## Real photographs (AC2)

The six positive fixtures are distinct photographs from the repository's [public-domain documentary collection](../../../../../public/images/documentary/README.md). Each reference is a manually marked straight edge expected to be horizontal. Coordinates are zero-based on the final fixture with the origin at top left. The expected clockwise correction is `-atan2(y₂ − y₁, x₂ − x₁)` in degrees.

| Fixture | Reference edge and endpoints | Expected correction | Measured correction | Absolute error | Elapsed |
|---|---|---:|---:|---:|---:|
| `shoeshine` | Lower lip of the left awning (40, 108.5) → (250, 133.5) | −6.789° | −8.707° | 1.918° | 32.2 ms |
| `watson-family` | Top edge of the left headboard rail (40, 180.5) → (190, 173.5) | +2.672° | +2.720° | 0.048° | 36.7 ms |
| `street-corner` | Left storefront cornice (12, 27) → (310, 44) | −3.265° | −3.358° | 0.093° | 39.6 ms |
| `sandwich-shop` | Lower edge of the long left roof plane (32, 199.5) → (275, 137.5) | +14.313° | +14.727° | 0.414° | 47.0 ms |
| `picture-display` | Upper edge of the white gutter below “STUDIO” (8, 293) → (398, 312) | −2.789° | −2.785° | 0.004° | 72.6 ms |
| `general-store` | Upper shelf front edge (57, 86) → (375, 34) | +9.287° | +8.840° | 0.447° | 55.8 ms |

All six photos yielded a correction. Sorted absolute errors were **0.004°, 0.048°, 0.093°, 0.414°, 0.447°, 1.918°**. Median **0.254°** (limit 1.0°), nearest-rank P90 **1.918°** (limit 2.5°). The largest error occurred in the shoeshine scene, where the curb and awning have different slopes in the image. The positive set covers architectural and indoor references. The sky-only image is a negative fixture.

| Fixture | Repository source and credit | Photo-specific preparation |
|---|---|---|
| `shoeshine` | `03-shoeshine-stand.jpg` · Walker Evans, [Shoeshine stand](https://commons.wikimedia.org/wiki/File:Walker_Evans_shoeshine_stand.jpg) | +7° clockwise |
| `watson-family` | `05-ella-watson-family.jpg` · Gordon Parks, [Ella Watson and her family](https://commons.wikimedia.org/wiki/File:Ella_Watson_-_Gordon_Parks_LOC_2017765091.jpg) | Crop ⟨32, 32, 933, 726⟩ to remove the scan frame |
| `street-corner` | `06-street-corner.jpg` · Walker Evans, [New Orleans street corner](https://commons.wikimedia.org/wiki/File:Walker_Evans_New_Orleans_street_corner_B.jpg) | Native orientation |
| `sandwich-shop` | `08-roadside-sandwich-shop.jpg` · Walker Evans, [Roadside sandwich shop](https://commons.wikimedia.org/wiki/File:Roadside_sandwich_shop._Ponchatoula,_Louisiana,_1936-02.jpg) | −15° clockwise |
| `picture-display` | `09-penny-picture-display.jpg` · Walker Evans, [Penny Picture Display](https://commons.wikimedia.org/wiki/File:Walker_Evans,_Penny_Picture_Display.jpg) | +3.5° clockwise |
| `general-store` | `12-general-store.jpg` · Walker Evans, [General store interior](https://commons.wikimedia.org/wiki/File:General_store_interior_Alabama_Walker_Evans.jpg) | −9° clockwise |

## Failure scenes (AC3 and AC5)

| Category | Fixture and preparation | Result |
|---|---|---|
| Sky only | `sky` · crop ⟨0, 0, 215, 74⟩ of a 512 px copy of Vyacheslav Argenberg's [Chola Valley landscape](https://commons.wikimedia.org/wiki/File:Mountains_in_snow,_Mountain_lake,_Chola_Valley,_Nepal,_Himalayas.jpg), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Includes clouds and excludes mountains. | `none / no-dominant-line` |
| Vertical building structure | `competing-vertical-facade` · procedural portrait facade with two long, differently tilted mullions and a short sloping ledge | `none / vertical-structure` |
| Vertical structure | `vertical` · crop ⟨175, 12, 342, 260⟩ of a 512 px copy of `02-american-gothic.jpg` · Gordon Parks, [American Gothic](https://commons.wikimedia.org/wiki/File:Gordon_Parks_-_American_Gothic.jpg). Tilt the flag-stripe crop +8° clockwise. Public domain. | `none / low-contrast` |
| Low contrast | `low-contrast` · tilt the public-domain sandwich-shop photo −12° clockwise, then map its grayscale contrast to intensity 116–134 | `none / low-contrast` |
| Strong fabric texture | `fabric` · plaid coat crop ⟨264, 187, 344, 351⟩ of a 512 px copy of `10-pledge-of-allegiance.jpg` · Dorothea Lange, [Pledge of Allegiance](https://commons.wikimedia.org/wiki/File:Dorothea_Lange_pledge_of_allegiance.jpg). Public domain. | `none / vertical-structure` |
| No horizon | `no-horizon` · crowd in `07-pea-pickers-children.jpg` · Dorothea Lange, [Pea pickers' children](https://commons.wikimedia.org/wiki/File:Dorothea_Lange,_Pea_pickers%27_children,_Nipomo,_California,_1935.jpg). Public domain. | `none / vertical-structure` |
| Competing perspective lines | `competing-perspective` · full `04-gas-station.jpg` · Dorothea Lange, [Gas station price analysis](https://commons.wikimedia.org/wiki/File:Dorothea_Lange,_Gas_station_price_analysis,_Santa_Fe,_New_Mexico,_1938.jpg). Public domain. | `none / ambiguous` |

**False positives: 0 of 7** across all five required categories and the additional competing-perspective case. The five existing synthetic failure cases also pass, including the high-contrast checkerboard.

The checked-in fixtures under [tests/fixtures/auto-straighten](../../../../../tests/fixtures/auto-straighten) are gzip-compressed 8-bit grayscale PGM files. Preparation used Pillow 13.0.0. Rotations use bicubic interpolation and a centered, fully in-bounds crop of the same aspect ratio with a small safety inset. Resizes use Lanczos with a 512 px longest edge. Crop boxes are ⟨left, top, right, bottom⟩ in pixels. For the low-contrast scene, the grayscale ramp is autocontrasted before mapping to 116–134. The suite loads these pixels offline using Node's built-in gzip support.

## Synthetic tolerance, orientation and runtime (AC1, AC4, AC8, AC9)

| Input tilt | Measured correction | Absolute error |
|---:|---:|---:|
| +3.50° | −3.508° | 0.008° |
| −7.25° | +7.139° | 0.111° |
| +20.00° | −20.041° | 0.041° |
| −20.00° | +20.069° | 0.069° |
| +35.00° | −35.004° | 0.004° |
| −35.00° | +35.011° | 0.011° |
| +42.00° | −41.920° | 0.080° |
| 0.00° | 0.000° (`level`) | 0.000° |

The 45° ambiguity case returns `none`. The bitmap test changes a vertical source from `none` to `level` with `quarterTurns = 1`. The canvas-free `ImageData` test applies the same display turn and downsamples from a 720 px source to a 256 px analysis raster. Synthetic edges and procedural textures verify known-angle and rejection behavior. The photo rows above establish photographic accuracy.

The revised detector scores collinear Sobel edges in a 1° Hough sweep and refines the strongest horizontal candidate on a 0.1° grid. Horizontal and vertical votes remain separate. Line coverage, competing directions, and repeated grids gate suggestions. The unit suite locks the thresholds. The analysis requires no network or new dependency, stays outside the export pipeline, and uses an analysis canvas outside `assertCanvasBudget` on the bitmap path. The `ImageData` path samples directly into a bounded raster.

To reproduce the reported data:

```sh
FILMFRAME_AUTO_LEVEL_REPORT=1 npm test -- tests/autoStraighten.test.ts --disableConsoleIntercept
```

The November 27 run passed **29 of 29** tests. At longest edge 512 px, the six positive photographs took **43.3 ms median** and **72.6 ms maximum** on Apple M4 / Node v26.7.0. These wall-clock measurements include the test bitmap canvas stub and the detector's event-loop yields and exclude fixture decompression. Browser UI and native browser timing are outside this measurement.
