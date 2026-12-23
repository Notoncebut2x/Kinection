"""PACKGENO reading: vectorised unpacking and the mmap reader agree with a
straightforward per-genotype reference implementation."""
import numpy as np

from utils.parsers import GenoFile, packed_header_size, unpack_geno_rows


def _reference_unpack(row_bytes: np.ndarray, n_indiv: int) -> np.ndarray:
    # MSB-first: individual i of a byte is in bits (6 - 2*(i % 4)).
    return np.array(
        [(row_bytes[i // 4] >> (6 - 2 * (i % 4))) & 3 for i in range(n_indiv)],
        dtype=np.int8,
    )


def _write_geno(path, gt: np.ndarray) -> None:
    n_snps, n_indiv = gt.shape
    bps = (n_indiv + 3) // 4
    padded = np.zeros((n_snps, bps * 4), dtype=np.uint8)
    padded[:, :n_indiv] = gt
    q = padded.reshape(n_snps, bps, 4)
    packed = (q[..., 0] << 6) | (q[..., 1] << 4) | (q[..., 2] << 2) | q[..., 3]
    header = f"GENO {n_indiv} {n_snps} 0 0".encode().ljust(packed_header_size(bps), b"\0")
    path.write_bytes(header + packed.astype(np.uint8).tobytes())


def test_unpack_matches_reference():
    rng = np.random.default_rng(0)
    for n_indiv in (1, 3, 4, 5, 17, 203):
        bps = (n_indiv + 3) // 4
        packed = rng.integers(0, 256, size=(7, bps), dtype=np.uint8)
        got = unpack_geno_rows(packed, n_indiv)
        assert got.shape == (7, n_indiv) and got.dtype == np.int8
        for r in range(7):
            np.testing.assert_array_equal(got[r], _reference_unpack(packed[r], n_indiv))


def test_genofile_roundtrip(tmp_path):
    rng = np.random.default_rng(1)
    # > 192 individuals so the header (one record) is longer than 48 bytes.
    gt = rng.integers(0, 4, size=(50, 210), dtype=np.uint8)
    path = tmp_path / "t.geno"
    _write_geno(path, gt)

    with GenoFile.open(path) as g:
        assert (g.n_indiv, g.n_snps) == (210, 50)
        assert g.header_size == 53
        idx = np.array([0, 3, 4, 31, 49])
        np.testing.assert_array_equal(g.read_chunk(idx), gt[idx].astype(np.int8))
        np.testing.assert_array_equal(g.read_snp_row(7), gt[7].astype(np.int8))
        assert g.read_chunk([]).shape == (0, 210)


def test_r2_range_read_retries_mid_stream_reset(monkeypatch):
    """A connection reset while streaming the body is retried, not fatal."""
    from botocore.exceptions import ResponseStreamingError
    from scripts.utils import r2_client

    calls = {"n": 0}

    class Body:
        def read(self):
            calls["n"] += 1
            if calls["n"] < 3:
                raise ResponseStreamingError(error=ConnectionResetError(54, "reset"))
            return b"x" * 10

    class Client:
        def get_object(self, **kw):
            assert kw["Range"] == "bytes=100-109"
            return {"Body": Body()}

    monkeypatch.setattr(r2_client, "get_r2_client", lambda: Client())
    monkeypatch.setattr(r2_client.time, "sleep", lambda s: None)
    assert r2_client.get_object_bytes("k", byte_range=(100, 109)) == b"x" * 10
    assert calls["n"] == 3


def test_r2_range_read_detects_truncation(monkeypatch):
    from scripts.utils import r2_client

    class Client:
        def get_object(self, **kw):
            return {"Body": type("B", (), {"read": lambda self: b"x" * 4})()}

        def head_object(self, **kw):
            return {"ContentLength": 10_000}

    monkeypatch.setattr(r2_client, "get_r2_client", lambda: Client())
    monkeypatch.setattr(r2_client.time, "sleep", lambda s: None)
    import pytest
    with pytest.raises(IOError, match="short read"):
        r2_client.get_object_bytes("k", byte_range=(0, 9))
