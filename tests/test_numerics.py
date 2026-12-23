"""Numerical shortcuts used for speed are exact reformulations of the
original algorithms (ADR 0018)."""
import numpy as np


class _ArrayGeno:
    """In-memory stand-in for GenoFile / R2GenoFile."""
    def __init__(self, gt):
        self.gt = gt.astype(np.int8)
        self.n_indiv = gt.shape[1]

    def read_chunk(self, idx):
        return self.gt[np.asarray(idx)]


def _monte_carlo_asd(gt, dos, n_draws, seed=0):
    """The former step-3 estimator: average |pseudo-haploid draw - ancient|."""
    rng = np.random.default_rng(seed)
    anc = np.array([1.0, 0.5, 0.0, np.nan])[gt]
    valid = ~np.isnan(anc) & (dos >= 0)[:, None]
    total = np.zeros(gt.shape[1])
    for _ in range(n_draws):
        x = np.where(dos == 1, rng.integers(0, 2, size=len(dos)), dos / 2.0)
        total += np.where(valid, np.abs(x[:, None] - anc), 0).sum(axis=0)
    return total / n_draws, valid.sum(axis=0)


def test_closed_form_asd_equals_pseudo_haploid_limit():
    import step3_similarity_pca as s3

    rng = np.random.default_rng(3)
    n_snps, n_indiv = 400, 25
    gt = rng.integers(0, 4, size=(n_snps, n_indiv), dtype=np.uint8)
    dos = rng.integers(-1, 3, size=n_snps).astype(np.int8)
    chroms = np.array(["1"] * n_snps)

    s_sum, s_cnt = s3.compute_asd(_ArrayGeno(gt), np.arange(n_snps), dos, chroms)
    mc_sum, mc_cnt = _monte_carlo_asd(gt, dos, n_draws=4000)

    np.testing.assert_array_equal(s_cnt, mc_cnt)
    np.testing.assert_allclose(s_sum / s_cnt, mc_sum / mc_cnt, atol=5e-3)


def test_asd_skips_non_autosomes_and_missing():
    import step3_similarity_pca as s3

    gt = np.array([[2], [0], [0]], dtype=np.uint8)       # ancient: hom allele1, hom allele2 x2
    dos = np.array([0, 2, -1], dtype=np.int8)            # modern matches on rows 0-1
    chroms = np.array(["1", "X", "2"])
    s_sum, s_cnt = s3.compute_asd(_ArrayGeno(gt), np.arange(3), dos, chroms)
    assert s_cnt.tolist() == [1] and s_sum.tolist() == [0.0]


def test_step2_chrom_asd_identical_lineage_is_zero():
    import step2_haplogroup as s2

    # Ancient GENO 0 = hom allele2 must match modern dosage 2 (ADR 0014).
    gt = np.array([[0, 2], [2, 0]], dtype=np.uint8)
    dos = np.array([2, 0], dtype=np.int8)
    s_sum, s_cnt = s2.compute_chrom_asd(_ArrayGeno(gt), np.arange(2), dos)
    assert s_cnt.tolist() == [2, 2]
    assert s_sum.tolist() == [0.0, 2.0]


def test_gram_fit_matches_direct_least_squares():
    import step1_5_admixture as s5
    from scipy.optimize import minimize

    rng = np.random.default_rng(5)
    A = rng.random((5000, 4))
    true = np.array([0.5, 0.3, 0.2, 0.0])
    b = A @ true + rng.normal(0, 0.05, 5000)

    direct = minimize(
        lambda a: np.sum((A @ a - b) ** 2), np.full(4, 0.25), method="SLSQP",
        bounds=[(0, 1)] * 4, constraints={"type": "eq", "fun": lambda x: x.sum() - 1},
        options={"ftol": 1e-12, "maxiter": 500},
    ).x
    np.testing.assert_allclose(s5.fit_admixture(A, b), direct, atol=1e-4)


def test_bootstrap_resample_equals_refit_on_concatenated_rows():
    import step1_5_admixture as s5

    rng = np.random.default_rng(6)
    A = rng.random((3000, 3)).astype(np.float32)
    b = (A @ np.array([0.6, 0.4, 0.0]) + rng.normal(0, 0.05, 3000)).astype(np.float32)
    chroms = np.repeat(np.arange(1, 7), 500).astype(np.int8)

    boots = s5.bootstrap_admixture(A, b, chroms, n_iter=3, seed=11)

    # Replay the same resamples the slow way.
    rng = np.random.default_rng(11)
    uniq = np.unique(chroms)
    for i in range(3):
        picks = uniq[rng.choice(len(uniq), size=len(uniq), replace=True)]
        idx = np.concatenate([np.where(chroms == c)[0] for c in picks])
        np.testing.assert_allclose(boots[i], s5.fit_admixture(A[idx], b[idx]), atol=1e-4)
