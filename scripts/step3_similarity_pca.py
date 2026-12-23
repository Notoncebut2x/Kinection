#!/usr/bin/env python3
"""
Step 1.3 — Genome-wide SNP Similarity and PCA Projection

For every ancient individual in the AADR, computes the allele-sharing
distance (ASD) to the modern individual over the overlapping autosomal SNPs,
aggregates to population level, ranks populations by closeness, and projects
the modern individual into a PCA of high-coverage ancient samples.

Method:
  - ASD: mean |modern - ancient| allele2 frequency over SNPs called on both
    sides (ADR 0002, encoding per ADR 0014). Modern het sites contribute the
    exact expectation of a random pseudo-haploid draw, 0.5 (ADR 0018 — this
    replaces the former 10-draw Monte Carlo average, which converged to the
    same value at 10x the cost).
  - Population distance: mean ASD across PASS/QUESTIONABLE individuals in a
    population with >= MIN_INDIV_SNPS compared SNPs.
  - PCA: computed on high-coverage ancient individuals (>= MIN_PCA_SNPS),
    modern individual projected onto the resulting components.

Outputs (output/step3_<label>/):
  pairwise_distances.tsv       ASD to every ancient individual
  population_distances.tsv     ranked population mean distances
  top_matches_report.md        narrative of top ancient population matches
  pca_coordinates.tsv          PCA coordinates for ancient + modern individual
  pca_variance_explained.json  {"PC1": fraction, ...}

Usage:
    python scripts/step3_similarity_pca.py   (after step 1; normally via run_local.py / daemon.py)
"""

from __future__ import annotations

import json
import os
import sys
import time
from collections import defaultdict
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from utils import pipeline  # noqa: E402
from utils.parsers import parse_anno_file, parse_ind_file  # noqa: E402

OUTPUT_LABEL = pipeline.OUTPUT_LABEL
OUTPUT, log = pipeline.setup_step("step3")

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------
# Min overlap SNPs to include an individual in the top-matches list / population
# stats. Raised from 10k to 50k: at 10k, per-individual ASD has so much sampling
# noise that low-coverage outliers (e.g. 14k-SNP samples) routinely topped the
# rankings spuriously. 50k matches the threshold used by the synthesis step
# (step 1.6 MIN_INDIV_SNPS_FOR_MAP) for consistency.
MIN_INDIV_SNPS   = 50_000
MIN_PCA_SNPS     = 100_000  # min 1240k SNPs (from .anno) to include individual in PCA
PCA_N_COMPONENTS = 10
# Subsample SNPs used for PCA — peak memory is roughly
#   n_individuals * PCA_SNP_SUBSAMPLE * 4 bytes (float32)
# 30k SNPs × ~14k individuals ≈ 1.6 GB. Override via env if you have RAM to spare.
PCA_SNP_SUBSAMPLE = int(os.environ.get('PCA_SNP_SUBSAMPLE', '30000'))
CHUNK_SIZE       = 5_000     # SNPs per processing chunk (one R2 range request each)

# ---------------------------------------------------------------------------
# Allele-sharing distance
# ---------------------------------------------------------------------------

# |modern - ancient| in half-allele units, indexed [modern dosage, ancient GENO].
#   modern dosage counts allele2 (0, 1=het, 2); ancient PACKGENO 0 = hom
#   allele2 (freq 1.0), 1 = het (0.5), 2 = hom allele1 (0.0), 3 = missing.
#   Modern het rows are the *expected* value of a random pseudo-haploid draw
#   (E|X - a| with X ~ Bernoulli(0.5)), which is 0.5 for every ancient state.
_HALF_DIFF = np.array([
    [2, 1, 0, 0],   # modern hom allele1 (freq 0.0)
    [1, 1, 1, 0],   # modern het         (pseudo-haploid expectation)
    [0, 1, 2, 0],   # modern hom allele2 (freq 1.0)
], dtype=np.uint8)


def compute_asd(
    geno,
    geno_indices: np.ndarray,
    modern_dosages: np.ndarray,
    chroms: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """
    Allele-sharing distance numerators/denominators between the modern
    individual and every ancient individual, over autosomal SNPs.

    Exact and deterministic: each chunk of GENO rows is read once and
    reduced with a 3x4 lookup table (see _HALF_DIFF and ADR 0018).

    Returns:
        sum_diff:    float64 (n_indiv,) — sum of |diff| over valid SNPs
        count_valid: int64   (n_indiv,) — SNPs called in both samples
    """
    n_indiv = geno.n_indiv
    keep = np.isin(chroms, list(pipeline.AUTOSOMES)) & (modern_dosages >= 0)
    idx = geno_indices[keep]
    dos = modern_dosages[keep].astype(np.intp)
    n_snps = len(idx)
    n_het = int((dos == 1).sum())
    log.info(
        "Autosomal SNPs with a modern call: %d / %d (%d het, %.1f%%)",
        n_snps, len(geno_indices), n_het, 100 * n_het / n_snps if n_snps else 0,
    )

    sum_half    = np.zeros(n_indiv, dtype=np.int64)
    count_valid = np.zeros(n_indiv, dtype=np.int64)
    n_chunks = (n_snps + CHUNK_SIZE - 1) // CHUNK_SIZE
    t_start = time.time()

    for chunk_i, start in enumerate(range(0, n_snps, CHUNK_SIZE)):
        end = min(start + CHUNK_SIZE, n_snps)
        rows = geno.read_chunk(idx[start:end]).view(np.uint8)       # (c, n_indiv)
        sum_half += _HALF_DIFF[dos[start:end, np.newaxis], rows].sum(axis=0, dtype=np.int64)
        count_valid += (rows != 3).sum(axis=0, dtype=np.int64)

        if (chunk_i + 1) % 10 == 0 or chunk_i == n_chunks - 1:
            log.info("  Chunk %d/%d (%d SNPs, %.0f%%)  %.1fs elapsed",
                     chunk_i + 1, n_chunks, end, 100 * end / n_snps,
                     time.time() - t_start)

    return sum_half / 2.0, count_valid


# ---------------------------------------------------------------------------
# PCA
# ---------------------------------------------------------------------------

def compute_pca(
    geno,
    geno_indices: np.ndarray,
    modern_dosages: np.ndarray,
    pca_indiv_mask: np.ndarray,
    n_components: int = PCA_N_COMPONENTS,
) -> dict:
    """
    Compute PCA on a subset of high-coverage ancient individuals, then
    project the modern individual into the resulting space.

    Returns dict with keys: eigenvectors, eigenvalues, ancient_coords,
    modern_coords, indiv_indices.
    """
    try:
        from sklearn.decomposition import PCA as SklearnPCA
        use_sklearn = True
    except ImportError:
        use_sklearn = False
        log.warning("scikit-learn not available — using numpy SVD for PCA")

    n_pca_indiv = pca_indiv_mask.sum()
    pca_indiv_indices = np.where(pca_indiv_mask)[0]
    log.info("PCA: %d individuals, subsampling to %d SNPs", n_pca_indiv, PCA_SNP_SUBSAMPLE)

    # Subsample SNPs evenly
    step = max(1, len(geno_indices) // PCA_SNP_SUBSAMPLE)
    sub_idx = np.arange(0, len(geno_indices), step)[:PCA_SNP_SUBSAMPLE]
    sub_geno_idx = geno_indices[sub_idx]
    sub_modern   = modern_dosages[sub_idx]

    n_sub = len(sub_idx)
    log.info("PCA: using %d SNPs (every %d-th overlap SNP)", n_sub, step)

    # Build matrix: (n_pca_indiv, n_sub) of allele2 dosage (0/1/2, -1=missing).
    # AADR PACKGENO: geno 0 = hom allele2 -> dosage 2; geno 2 = hom allele1
    # -> dosage 0; geno 1 = het -> dosage 1; geno 3 = missing -> -1.
    # This matches step 1's modern dosage convention (count of allele2 in modern)
    # so modern projection is on the same axes as the ancient PCA — see ADR 0014.
    geno_to_dosage = np.array([2, 1, 0, -1], dtype=np.int8)

    log.info("Building ancient genotype matrix (chunked reads)...")
    matrix = np.empty((n_pca_indiv, n_sub), dtype=np.float32)
    matrix[:] = np.nan

    # Read in chunks of CHUNK_SIZE SNPs — one range request per chunk in R2 mode
    for chunk_start in range(0, n_sub, CHUNK_SIZE):
        chunk_end_j = min(chunk_start + CHUNK_SIZE, n_sub)
        chunk_sub_idx = sub_geno_idx[chunk_start:chunk_end_j]

        chunk_rows = geno.read_chunk(chunk_sub_idx)                        # (c, n_indiv) int8
        chunk_dosage = geno_to_dosage[chunk_rows.view(np.uint8)]           # (c, n_indiv) int8
        chunk_pca = chunk_dosage[:, pca_indiv_indices].astype(np.float32)  # (c, n_pca)
        chunk_pca[chunk_pca < 0] = np.nan
        matrix[:, chunk_start:chunk_end_j] = chunk_pca.T

    # Impute missing with column mean (simple imputation)
    log.info("Imputing missing values with column means...")
    col_means = np.nanmean(matrix, axis=0)
    nan_mask = np.isnan(matrix)
    matrix[nan_mask] = np.take(col_means, np.where(nan_mask)[1])

    # Mean-center columns
    matrix -= col_means[np.newaxis, :]

    log.info("Running PCA (n_components=%d)...", n_components)
    if use_sklearn:
        pca = SklearnPCA(n_components=n_components, random_state=42)
        ancient_coords = pca.fit_transform(matrix)           # (n_pca_indiv, n_components)
        eigenvectors   = pca.components_                     # (n_components, n_sub)
        eigenvalues    = pca.explained_variance_ratio_
    else:
        U, s, Vt = np.linalg.svd(matrix, full_matrices=False)
        ancient_coords = U[:, :n_components] * s[:n_components]
        eigenvectors   = Vt[:n_components]
        total_var = np.sum(s ** 2)
        eigenvalues = (s[:n_components] ** 2) / total_var

    # Project the modern individual
    modern_vec = np.where(sub_modern >= 0, sub_modern.astype(np.float32), col_means)
    modern_vec -= col_means
    modern_coords = (eigenvectors @ modern_vec)              # (n_components,)

    log.info("PCA complete. Variance explained: %s",
             ", ".join(f"PC{i+1}={v:.1%}" for i, v in enumerate(eigenvalues)))

    return {
        "eigenvectors":       eigenvectors,
        "eigenvalues":        eigenvalues,
        "ancient_coords":     ancient_coords,
        "modern_coords":      modern_coords,
        "pca_indiv_indices":  pca_indiv_indices,
        "n_pca_snps":         n_sub,
    }


# ---------------------------------------------------------------------------
# Report generation
# ---------------------------------------------------------------------------

def generate_report(
    distances: np.ndarray,
    count_valid: np.ndarray,
    individuals: list,
    anno: dict,
    output_path: Path,
) -> None:
    """Write a human-readable Markdown narrative of top ancient matches."""

    # Annotate each individual distance
    # Exclude modern reference populations (.DG suffix = diploid genotype modern samples)
    # and samples with no meaningful date (date_bp < 200 = born after ~1750 CE)
    rows = []
    for i, (ind, dist, n_snps) in enumerate(
        zip(individuals, distances, count_valid)
    ):
        if n_snps < MIN_INDIV_SNPS:
            continue
        rec = anno.get(ind.genetic_id)
        if rec is None:
            continue
        if rec.assessment not in ("PASS", "QUESTIONABLE"):
            continue
        # Skip modern reference populations — not the goal of ancient ancestry matching
        if rec.group_id and rec.group_id.endswith(".DG"):
            continue
        if rec.date_bp is not None and rec.date_bp < 200:
            continue

        date_ce = rec.date_ce
        date_str = (
            f"{abs(date_ce):.0f} {'BCE' if date_ce < 0 else 'CE'}"
            if date_ce is not None else "unknown"
        )

        rows.append({
            "index": i,
            "genetic_id": ind.genetic_id,
            "group_id": ind.population,
            "group_id_anno": rec.group_id,
            "locality": rec.locality,
            "political_entity": rec.political_entity,
            "lat": rec.lat,
            "lon": rec.lon,
            "date_ce": date_ce,
            "date_str": date_str,
            "date_bp": rec.date_bp,
            "y_hap": rec.best_y_haplogroup,
            "mt_hap": rec.valid_mtdna,
            "snps_compared": int(n_snps),
            "distance": float(dist),
        })

    rows.sort(key=lambda r: r["distance"])

    # Population-level summary
    pop_stats: dict[str, list[float]] = defaultdict(list)
    pop_meta: dict[str, dict] = {}
    for r in rows:
        pop = r["group_id_anno"]
        pop_stats[pop].append(r["distance"])
        if pop not in pop_meta:
            pop_meta[pop] = {
                "locality": r["locality"],
                "political_entity": r["political_entity"],
                "lat": r["lat"],
                "lon": r["lon"],
                "date_bp": r["date_bp"],
                "date_str": r["date_str"],
            }

    pop_ranked = sorted(
        [
            {
                "population": pop,
                "n_individuals": len(dists),
                "mean_distance": float(np.mean(dists)),
                "min_distance":  float(np.min(dists)),
                "median_distance": float(np.median(dists)),
                **pop_meta[pop],
            }
            for pop, dists in pop_stats.items()
        ],
        key=lambda r: r["mean_distance"],
    )

    lines = [
        "# Genome-wide Population Similarity Report",
        "",
        f"*Generated: {time.strftime('%Y-%m-%d %H:%M:%S')}*",
        f"*SNPs compared: up to {int(count_valid.max()):,} per ancient individual*",
        f"*Ancient individuals with ≥{MIN_INDIV_SNPS:,} overlap SNPs: "
        f"{len(rows):,} of 17,629*",
        "",
        "---",
        "",
        "## Top 20 Closest Ancient Populations",
        "",
        "Ranked by mean allele-sharing distance (lower = more similar).",
        "",
        "| Rank | Population | Date | Location | N | Mean Dist |",
        "|------|-----------|------|---------|---|----------|",
    ]

    for rank, pop in enumerate(pop_ranked[:20], 1):
        lines.append(
            f"| {rank} | {pop['population']} | {pop['date_str']} "
            f"| {pop['political_entity']} | {pop['n_individuals']} "
            f"| {pop['mean_distance']:.4f} |"
        )

    lines += [
        "",
        "---",
        "",
        "## Top 30 Closest Ancient Individuals",
        "",
        "| Rank | ID | Population | Date | Location | Y-hap | MT-hap | SNPs | Distance |",
        "|------|-----|-----------|------|---------|-------|--------|------|---------|",
    ]

    for rank, r in enumerate(rows[:30], 1):
        lines.append(
            f"| {rank} | {r['genetic_id']} | {r['group_id_anno']} "
            f"| {r['date_str']} | {r['political_entity']} "
            f"| {r['y_hap'] or '?'} | {r['mt_hap'] or '?'} "
            f"| {r['snps_compared']:,} | {r['distance']:.4f} |"
        )

    lines += [
        "",
        "---",
        "",
        "## Interpretation",
        "",
        "**Distance metric:** Mean absolute allele-frequency difference per SNP.",
        "Range 0 (identical) to 1 (completely different). Typical same-population",
        "distances are 0.12–0.20; across-population distances are 0.20–0.35.",
        "",
        "**Closest populations** represent the ancient groups from which",
        "the modern individual derives the most genome-wide ancestry.",
        "",
        "**Pseudo-haploid caution:** Ancient samples have one allele drawn at",
        "random per position, introducing sampling noise. Population-level means",
        "(across many individuals from the same group) are more reliable than",
        "individual-level distances.",
        "",
        "---",
        "",
        "*Next step: Step 1.4 — TMRCA estimation for closest haplogroup matches.*",
    ]

    output_path.write_text("\n".join(lines), encoding="utf-8")
    log.info("Wrote report: %s", output_path)
    return rows, pop_ranked


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main() -> None:
    t0 = time.time()
    log.info("=== Step 1.3 — Genome-wide SNP Similarity and PCA ===")

    log.info("AADR reference: %s", pipeline.describe_reference())
    ref = pipeline.reference_paths("ind", "anno")
    _ind_path, _anno_path = ref["ind"], ref["anno"]
    geno = pipeline.open_geno()

    # ------------------------------------------------------------------
    # 1. Load overlap SNPs
    # ------------------------------------------------------------------
    log.info("Loading SNP overlap table...")
    geno_indices, modern_dosages, chroms = pipeline.load_overlap()
    n_overlap = len(geno_indices)
    log.info("Overlap: %d SNPs", n_overlap)

    # ------------------------------------------------------------------
    # 2. Load individual list and annotations
    # ------------------------------------------------------------------
    log.info("Loading individual list and annotations...")
    individuals = parse_ind_file(_ind_path)
    anno        = parse_anno_file(_anno_path)
    n_indiv     = len(individuals)
    log.info("%d individuals loaded", n_indiv)

    # ------------------------------------------------------------------
    # 4. Compute pairwise allele-sharing distances
    # ------------------------------------------------------------------
    log.info(
        "Computing allele-sharing distances: %d SNPs × %d individuals "
        "(chunk size %d, autosomes only)...",
        n_overlap, n_indiv, CHUNK_SIZE,
    )
    sum_diff, count_valid = compute_asd(geno, geno_indices, modern_dosages, chroms)

    # ASD = sum_diff / count_valid (avoid division by zero)
    distances = np.where(
        count_valid > 0,
        sum_diff / count_valid,
        np.nan,
    )

    log.info(
        "Distances computed. Valid comparisons: %d individuals with ≥%d SNPs",
        np.sum(count_valid >= MIN_INDIV_SNPS), MIN_INDIV_SNPS,
    )

    # ------------------------------------------------------------------
    # 5. Write pairwise distances TSV
    # ------------------------------------------------------------------
    log.info("Writing pairwise distances...")
    dist_path = OUTPUT / "pairwise_distances.tsv"
    with open(dist_path, "w") as fh:
        fh.write(
            "index\tgenetic_id\tpopulation\tgroup_id\tlocality\t"
            "political_entity\tlat\tlon\tdate_bp\tdate_display\t"
            "y_haplogroup\tmt_haplogroup\tsnps_compared\tasd_distance\t"
            "assessment\n"
        )
        for i, (ind, dist, n_snps) in enumerate(
            zip(individuals, distances, count_valid)
        ):
            rec = anno.get(ind.genetic_id)
            if rec is None:
                continue
            date_ce = rec.date_ce
            date_str = (
                f"{abs(date_ce):.0f} {'BCE' if date_ce < 0 else 'CE'}"
                if date_ce is not None else ""
            )
            fh.write(
                f"{i}\t{ind.genetic_id}\t{ind.population}\t{rec.group_id}\t"
                f"{rec.locality}\t{rec.political_entity}\t"
                f"{rec.lat or ''}\t{rec.lon or ''}\t"
                f"{rec.date_bp or ''}\t{date_str}\t"
                f"{rec.best_y_haplogroup}\t{rec.valid_mtdna}\t"
                f"{int(n_snps)}\t"
                f"{dist:.6f}\t{rec.assessment}\n"
            )
    log.info("Wrote %s", dist_path)

    # ------------------------------------------------------------------
    # 6. Population-level ranking
    # ------------------------------------------------------------------
    log.info("Computing population-level distances...")
    pop_dists: dict[str, list[float]] = defaultdict(list)
    pop_meta:  dict[str, dict] = {}

    for i, (ind, dist, n_snps) in enumerate(
        zip(individuals, distances, count_valid)
    ):
        if n_snps < MIN_INDIV_SNPS or np.isnan(dist):
            continue
        rec = anno.get(ind.genetic_id)
        if rec is None or rec.assessment not in ("PASS", "QUESTIONABLE"):
            continue
        # Exclude modern reference populations from population ranking
        if rec.group_id and rec.group_id.endswith(".DG"):
            continue
        if rec.date_bp is not None and rec.date_bp < 200:
            continue
        pop = rec.group_id or ind.population
        pop_dists[pop].append(float(dist))
        if pop not in pop_meta:
            date_ce = rec.date_ce
            pop_meta[pop] = {
                "locality": rec.locality,
                "political_entity": rec.political_entity,
                "lat": rec.lat,
                "lon": rec.lon,
                "date_bp": rec.date_bp,
                "date_display": (
                    f"{abs(date_ce):.0f} {'BCE' if date_ce < 0 else 'CE'}"
                    if date_ce is not None else ""
                ),
            }

    pop_ranked = sorted(
        [
            {
                "population": pop,
                "n_individuals": len(dists),
                "mean_distance": float(np.mean(dists)),
                "min_distance":  float(np.min(dists)),
                "median_distance": float(np.median(dists)),
                **pop_meta[pop],
            }
            for pop, dists in pop_dists.items()
            if len(dists) >= 1
        ],
        key=lambda r: r["mean_distance"],
    )

    pop_path = OUTPUT / "population_distances.tsv"
    with open(pop_path, "w") as fh:
        fh.write(
            "rank\tpopulation\tn_individuals\tmean_distance\t"
            "min_distance\tmedian_distance\t"
            "date_display\tlocality\tpolitical_entity\tlat\tlon\n"
        )
        for rank, pop in enumerate(pop_ranked, 1):
            fh.write(
                f"{rank}\t{pop['population']}\t{pop['n_individuals']}\t"
                f"{pop['mean_distance']:.6f}\t{pop['min_distance']:.6f}\t"
                f"{pop['median_distance']:.6f}\t"
                f"{pop['date_display']}\t{pop['locality']}\t"
                f"{pop['political_entity']}\t"
                f"{pop['lat'] or ''}\t{pop['lon'] or ''}\n"
            )
    log.info("Wrote %d populations to %s", len(pop_ranked), pop_path)

    # ------------------------------------------------------------------
    # 7. PCA
    # ------------------------------------------------------------------
    log.info("Identifying high-coverage individuals for PCA...")
    pca_path = None            # set below only if PCA actually runs
    pca_mask = np.zeros(n_indiv, dtype=bool)
    for i, ind in enumerate(individuals):
        rec = anno.get(ind.genetic_id)
        if rec is None:
            continue
        if rec.assessment != "PASS":
            continue
        if rec.snps_1240k is not None and rec.snps_1240k >= MIN_PCA_SNPS:
            pca_mask[i] = True

    n_pca = pca_mask.sum()
    log.info("PCA: %d individuals with ≥%d 1240k SNPs", n_pca, MIN_PCA_SNPS)

    if n_pca >= 10:
        pca_result = compute_pca(
            geno, geno_indices, modern_dosages, pca_mask, PCA_N_COMPONENTS
        )

        # Write PCA coordinates
        pca_path = OUTPUT / "pca_coordinates.tsv"
        pca_indiv_idx = pca_result["pca_indiv_indices"]
        ancient_coords = pca_result["ancient_coords"]
        modern_coords  = pca_result["modern_coords"]
        eigenvalues    = pca_result["eigenvalues"]

        n_pc = len(eigenvalues)
        pc_headers = "\t".join(f"PC{i+1}" for i in range(n_pc))

        with open(pca_path, "w") as fh:
            fh.write(f"type\tgenetic_id\tgroup_id\tdate_bp\tlat\tlon\t{pc_headers}\n")
            # Write ancient individuals
            for j, indiv_i in enumerate(pca_indiv_idx):
                ind = individuals[indiv_i]
                rec = anno.get(ind.genetic_id)
                coords = "\t".join(f"{ancient_coords[j, k]:.4f}" for k in range(n_pc))
                fh.write(
                    f"ancient\t{ind.genetic_id}\t"
                    f"{rec.group_id if rec else ind.population}\t"
                    f"{rec.date_bp if rec else ''}\t"
                    f"{rec.lat if rec else ''}\t"
                    f"{rec.lon if rec else ''}\t"
                    f"{coords}\n"
                )
            # Write the modern individual
            modern_pc = "\t".join(f"{modern_coords[k]:.4f}" for k in range(n_pc))
            fh.write(f"modern\tmodern_{OUTPUT_LABEL}\tModern individual\t0\t\t\t{modern_pc}\n")

        # Write variance explained as JSON
        with open(OUTPUT / "pca_variance_explained.json", "w") as fh:
            json.dump(
                {f"PC{i+1}": float(v) for i, v in enumerate(eigenvalues)},
                fh, indent=2,
            )

        log.info("Wrote PCA coordinates: %s", pca_path)
        log.info(
            "Modern individual PCA coordinates: %s",
            ", ".join(f"PC{i+1}={modern_coords[i]:.3f}" for i in range(min(5, n_pc))),
        )
    else:
        log.warning("Insufficient individuals for PCA (%d). Skipping.", n_pca)
        pca_result = None

    # ------------------------------------------------------------------
    # 8. Generate narrative report
    # ------------------------------------------------------------------
    log.info("Generating report...")
    indiv_rows, pop_rows = generate_report(
        distances, count_valid, individuals, anno,
        OUTPUT / "top_matches_report.md",
    )

    # ------------------------------------------------------------------
    # 9. Print top results
    # ------------------------------------------------------------------
    print("\n" + "=" * 72)
    print("  GENOME-WIDE SIMILARITY RESULTS")
    print("=" * 72)
    print("\n  Top 15 closest ancient POPULATIONS:\n")
    for rank, pop in enumerate(pop_rows[:15], 1):
        print(
            f"  {rank:>2}. {pop['mean_distance']:.4f}  "
            f"{pop['population'][:45]:<45}  "
            f"n={pop['n_individuals']}"
        )
    print("\n  Top 10 closest ancient INDIVIDUALS:\n")
    for rank, r in enumerate(indiv_rows[:10], 1):
        print(
            f"  {rank:>2}. {r['distance']:.4f}  "
            f"{r['genetic_id']:<15}  "
            f"{r['date_str']:<12}  "
            f"{r['group_id_anno']}"
        )
    if pca_result is not None:
        mc = pca_result["modern_coords"]
        print("\n  Modern individual PCA position:")
        for i in range(min(5, len(mc))):
            var = pca_result["eigenvalues"][i]
            print(f"    PC{i+1} = {mc[i]:+.3f}  (explains {var:.1%} of variance)")
    print("=" * 72 + "\n")

    geno.close()

    output_files = [dist_path, pop_path, OUTPUT / "top_matches_report.md"]
    if pca_path is not None:
        output_files += [pca_path, OUTPUT / "pca_variance_explained.json"]
    pipeline.publish(output_files, log)

    log.info("=== Step 1.3 complete in %.1f seconds ===", time.time() - t0)


if __name__ == "__main__":
    main()
