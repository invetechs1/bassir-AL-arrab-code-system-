"""Measure whether an image still describes the building it started from.

An enhanced or restyled frame is only useful if it is still the same room.
The failure that matters is not a changed colour but a moved wall, a window
that healed over, a doorway that drifted - and that failure is invisible to
the eye that wants the picture to be good, because the result still looks
like a handsome room. So it is checked numerically, against the geometry the
drawings were made from.

Edges carry the test. Wall junctions, reveals and furniture silhouettes are
where the building's dimensions actually show, and they survive relighting
and retexturing, which is exactly the latitude an enhancement is allowed.
Recall is the number to watch: an edge present in the reference and missing
from the candidate is a piece of the building that was dissolved. Added
edges (lower precision) are usually new detail - a cushion seam, a grain
line - which is the point of the exercise, so precision is reported but is
not what fails a frame.
"""
import numpy as np

_SOBEL_X = np.array([[-1.0, 0.0, 1.0], [-2.0, 0.0, 2.0], [-1.0, 0.0, 1.0]])
_SOBEL_Y = _SOBEL_X.T


def _conv3(a, k):
    out = np.zeros_like(a)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            w = k[dy + 1, dx + 1]
            if w:
                out += w * np.roll(np.roll(a, dy, axis=0), dx, axis=1)
    return out[1:-1, 1:-1]


def _grey(img):
    a = np.asarray(img, dtype=np.float64)
    if a.ndim == 3:
        a = a[..., :3] @ np.array([0.2126, 0.7152, 0.0722])
    if a.max() > 1.5:
        a = a / 255.0
    return a


def _blur(a, passes=2):
    """Cheap separable smoothing, to keep sensor-grain out of the edge map."""
    k = np.array([0.25, 0.5, 0.25])
    for _ in range(passes):
        a = (k[0] * np.roll(a, -1, axis=0) + k[1] * a + k[2] * np.roll(a, 1, axis=0))
        a = (k[0] * np.roll(a, -1, axis=1) + k[1] * a + k[2] * np.roll(a, 1, axis=1))
    return a


def edges(img, quantile=0.90, blur_passes=2):
    """Binary edge map: the strongest `1 - quantile` of gradient magnitude.

    A relative threshold rather than an absolute one, because an enhancement
    is free to change overall contrast; what has to be compared is where the
    structure is, not how strong it came out.
    """
    g = _blur(_grey(img), blur_passes)
    mag = np.hypot(_conv3(g, _SOBEL_X), _conv3(g, _SOBEL_Y))
    if not np.isfinite(mag).any() or mag.max() <= 0:
        return np.zeros_like(mag, dtype=bool)
    return mag >= np.quantile(mag, quantile)


def _dilate(mask, tol):
    """Separable binary dilation by `tol` pixels."""
    if tol <= 0:
        return mask
    out = mask.copy()
    for axis in (0, 1):
        acc = out.copy()
        for s in range(1, tol + 1):
            acc |= np.roll(out, s, axis=axis)
            acc |= np.roll(out, -s, axis=axis)
        out = acc
    return out


def _downsample(img, width=96):
    """Box-average down to `width`, discarding fine texture."""
    a = _grey(img)
    h, w = a.shape
    if w <= width:
        return a
    fx = max(1, w // width)
    fy = max(1, int(round(fx * 1.0)))
    h2, w2 = (h // fy) * fy, (w // fx) * fx
    return a[:h2, :w2].reshape(h2 // fy, fy, w2 // fx, fx).mean(axis=(1, 3))


def coarse_agreement(reference, candidate, tol=1, quantile=0.86):
    """Edge agreement on a heavily downsampled pair.

    Fine edge agreement can be fooled by architecture that repeats. A slat
    wall is a periodic signal, so sliding the frame by one batten pitch lands
    every edge back on an edge: a 40 px shift of the master bedroom - a wall
    plainly moved - still scored 0.887 and passed. Averaged down to a hundred
    pixels across, the battens disappear and what is left is the layout, which
    does not repeat: the ceiling line, the wall-floor junction, the mass of
    the bed. Both scales have to agree.
    """
    ref, cand = _downsample(reference), _downsample(candidate)
    return compare(ref, cand, tol=tol, quantile=quantile, _coarse=False)


def compare(reference, candidate, tol=3, quantile=0.90, _coarse=True):
    """Edge agreement between a reference frame and a candidate.

    `tol` is how far an edge may shift and still count as the same edge; a
    couple of pixels absorbs resampling and the softening an enhancement
    applies, without excusing a wall that moved.
    """
    ref, cand = edges(reference, quantile), edges(candidate, quantile)
    if ref.shape != cand.shape:
        raise ValueError(f"size mismatch: {ref.shape} vs {cand.shape}")
    n_ref, n_cand = int(ref.sum()), int(cand.sum())
    if n_ref == 0:
        return {"recall": 0.0, "precision": 0.0, "f1": 0.0,
                "ref_edges": 0, "cand_edges": n_cand}
    recall = float((ref & _dilate(cand, tol)).sum()) / n_ref
    precision = (float((cand & _dilate(ref, tol)).sum()) / n_cand) if n_cand else 0.0
    f1 = (2 * recall * precision / (recall + precision)) if (recall + precision) else 0.0
    out = {"recall": recall, "precision": precision, "f1": f1,
           "ref_edges": n_ref, "cand_edges": n_cand}
    if _coarse:
        out["coarse_recall"] = coarse_agreement(reference, candidate)["recall"]
    return out


def verdict(stats, min_recall=0.82, min_coarse=0.80):
    """Whether a candidate may stand in for the frame it was made from."""
    if stats["recall"] < min_recall:
        return False
    return bool(stats.get("coarse_recall", 1.0) >= min_coarse)
