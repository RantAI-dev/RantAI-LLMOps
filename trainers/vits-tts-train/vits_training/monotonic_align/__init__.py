"""Monotonic alignment search (VITS training): the Cython version when `core` was built, else numpy.

The Cython code is copied from https://github.com/ylacombe/finetune-hf-vits (MIT). The numpy fallback is ours: the
upstream fallback inside the model is a triple Python loop over torch scalars ("awfully slow"); this one runs the same
dynamic programme with one numpy operation per text position and produces the same path (tested against a literal
transcription of the Cython code).
"""

import numpy as np
import torch

try:
    from .core import maximum_path_c  # noqa: F401  (built by setup.py)

    HAS_CYTHON = True
except ImportError:
    maximum_path_c = None
    HAS_CYTHON = False

NEG_VAL = -1e9


def maximum_path_numpy_single(value: np.ndarray, t_y: int, t_x: int) -> np.ndarray:
    """The best monotonic path through `value[:t_y, :t_x]` (latent frames x text positions) as a 0/1 int32 matrix."""
    path = np.zeros(value.shape, dtype=np.int32)
    value = value.copy()
    for y in range(t_y):
        lo, hi = max(0, t_x + y - t_y), min(t_x, y + 1)
        if hi <= lo:
            continue
        xs = np.arange(lo, hi)
        if y == 0:  # only x == 0 is reachable: stay on the diagonal with a start score of 0
            v_cur = np.full(len(xs), NEG_VAL, dtype=value.dtype)
            v_prev = np.where(xs == 0, 0.0, NEG_VAL).astype(value.dtype)
        else:
            v_cur = np.where(xs == y, NEG_VAL, value[y - 1, xs])
            v_prev = np.where(xs == 0, NEG_VAL, value[y - 1, np.maximum(xs - 1, 0)])
        value[y, xs] += np.maximum(v_prev, v_cur)
    index = t_x - 1
    for y in range(t_y - 1, -1, -1):
        path[y, index] = 1
        if index != 0 and y != 0 and (index == y or value[y - 1, index] < value[y - 1, index - 1]):
            index -= 1
    return path


def maximum_path(neg_cent, mask):
    """neg_cent, mask: [batch, t_text, t_latent] torch tensors. Returns the 0/1 path as a tensor like `neg_cent`."""
    device, dtype = neg_cent.device, neg_cent.dtype
    values = neg_cent.detach().cpu().numpy().astype(np.float32)
    t_t_max = mask.sum(1)[:, 0].detach().cpu().numpy().astype(np.int32)
    t_s_max = mask.sum(2)[:, 0].detach().cpu().numpy().astype(np.int32)
    if HAS_CYTHON:
        path = np.zeros(values.shape, dtype=np.int32)
        maximum_path_c(path, values, t_t_max, t_s_max)
    else:
        path = np.stack([maximum_path_numpy_single(values[i], int(t_t_max[i]), int(t_s_max[i])) for i in range(len(values))])
    return torch.from_numpy(path).to(device=device, dtype=dtype)
