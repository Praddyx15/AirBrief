# Low-level design: native kernel and fallback

AB-LLD-NAT, issue 1, 2026-11-22. `airbrief_core/_native.py` (about 320 lines,
read in full) and `native/src/airbrief_native.cpp` (about 320 lines; lines 1 to
110 and 160 to 320 were read). Requirements: `../05-requirements/llr-nat.sdoc`.

## 1. Purpose

Three numeric kernels used by the drone-show check and by polygon tests:
minimum separation per frame, every close pair under a threshold, and point in
polygon. The C++ module (nanobind) is optional; the numpy/scipy fallback has
the same contract and is always present.

## 2. Data

| Name | Kind | Content |
|---|---|---|
| `BACKEND` | constant | `"cpp"` or `"python"`, fixed at import |
| `AIRBRIEF_FORCE_PYTHON` | environment | `1`, `true`, `yes`, `on` force the fallback |
| `MAX_CELL_INDEX` | constant | 1e9, largest `abs(coordinate) / threshold` |
| `_BRUTE_FORCE_MAX` | constant | 128 drones; above it the fallback finds the minimum through a KD-tree |
| `_KD_SLACK` | constant | 1e-9, relative widening of KD-tree radii so rounding never hides a pair |
| `TooManyPairs` | exception | `ValueError` with `limit` |

## 3. Main functions

**Input checks.** `_prepare_tracks` makes C-contiguous float64 positions
`(T, N, 3)` and uint8 active flags `(T, N)` (`active != 0`); wrong shapes or a
non-finite active position raise `ValueError`. `_check_threshold` refuses a
threshold that is not a positive finite number and an extent over 1e9 cells.
`_prepare_polygon` refuses non-1-D input, unequal lengths, a ring of fewer
than 3 vertices and non-finite values. The C++ side repeats the shape, finite
and threshold checks (`make_view`, `check_finite`).

**`min_separation_frames`.** Per frame, select the active drones; fewer than
two gives `inf, -1, -1`. Fallback: all pairs (`triu_indices`) up to 128
drones; above that the nearest-neighbour distance from a KD-tree gives a
radius and only pairs within it are compared. The pair is chosen by
`lexsort` on (distance, low index, high index). C++: plane sweep on x with
the same tie rule.

**`pairs_within`.** Per frame, a KD-tree (fallback) or a spatial hash with
cells of `threshold * (1 + margin)` (C++) proposes pairs; a pair is kept when
its distance is strictly below the threshold; the frame's pairs are sorted by
`(i, j)`. With `max_pairs`, `_close_pair_bound` counts neighbours with
`count_neighbors` before building pairs and `TooManyPairs` is raised when the
running total passes the limit; with the C++ backend `_py_count_guard` runs
first.

**`points_in_polygon`.** Even-odd crossing test edge by edge (`j = m - 1`,
then `j = i`); a closed ring adds a zero-length edge that never crosses.

## 4. Errors and limits

All invalid input raises `ValueError` (the C++ kernel raises
`std::invalid_argument`, seen in Python as `ValueError`). Points exactly on an
edge are unspecified but the same in both backends.

## 5. Notes

The C++ build disables floating-point contraction so that distances match
numpy to the last bit; the GIL is released while the kernel computes.
