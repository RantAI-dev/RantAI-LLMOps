"""The numpy alignment search must give the same path as the Cython one (upstream core.pyx, transcribed literally)."""

import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent / "vits_training" / "monotonic_align"))
import importlib.util  # noqa: E402

_spec = importlib.util.spec_from_file_location("ma_init_under_test", Path(__file__).resolve().parent / "vits_training" / "monotonic_align" / "__init__.py")
torch = pytest.importorskip("torch")
ma = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ma)


def reference(value: np.ndarray, t_y: int, t_x: int, max_neg_val: float = -1e9) -> np.ndarray:
    """core.pyx maximum_path_each, line by line (float32 like the Cython memoryviews)."""
    value = value.astype(np.float32).copy()
    path = np.zeros(value.shape, dtype=np.int32)
    index = t_x - 1
    for y in range(t_y):
        for x in range(max(0, t_x + y - t_y), min(t_x, y + 1)):
            if x == y:
                v_cur = max_neg_val
            else:
                v_cur = value[y - 1, x]
            if x == 0:
                v_prev = 0.0 if y == 0 else max_neg_val
            else:
                v_prev = value[y - 1, x - 1]
            value[y, x] += max(v_prev, v_cur)
    for y in range(t_y - 1, -1, -1):
        path[y, index] = 1
        if index != 0 and y != 0 and (index == y or value[y - 1, index] < value[y - 1, index - 1]):
            index = index - 1
    return path


@pytest.mark.parametrize("seed", range(25))
def test_numpy_alignment_matches_the_cython_algorithm(seed):
    rng = np.random.default_rng(seed)
    t_x = int(rng.integers(1, 30))  # text positions (columns)
    t_y = int(rng.integers(t_x, t_x + 60))  # latent frames (rows); never fewer than text positions
    value = rng.normal(size=(t_y + 3, t_x + 5)).astype(np.float32)  # padded like a batch
    got = ma.maximum_path_numpy_single(value, t_y, t_x)
    want = reference(value, t_y, t_x)
    assert (got == want).all()
    assert got[:t_y].sum() == t_y  # every frame is assigned to exactly one text position
    assert (got[:t_y, :t_x].sum(axis=0) >= 1).all()  # and every text position gets at least one frame


def test_batch_function_pads_and_returns_the_dtype_of_the_input():
    rng = np.random.default_rng(0)
    neg_cent = torch.tensor(rng.normal(size=(2, 20, 6)), dtype=torch.float32)  # [batch, frames, text]
    mask = torch.zeros(2, 20, 6)
    mask[0, :12, :5] = 1
    mask[1, :20, :6] = 1
    path = ma.maximum_path(neg_cent, mask)
    assert path.shape == neg_cent.shape and path.dtype == neg_cent.dtype
    assert int(path[0].sum()) == 12 and int(path[1].sum()) == 20  # every frame is assigned to one text position
    assert path[0, 12:].sum() == 0 and path[0, :, 5:].sum() == 0  # nothing in the padding
