# ADR-0018: Exact ASD, Gram-matrix bootstrap, cached reference metadata, and local-only intermediates

* Status: Accepted
* Date: 2026-12-23
* Amends: [ADR-0003](0003-pseudo-haploidisation-strategy.md) (how the het-site expectation is computed), [ADR-0010](0010-chunked-geno-processing.md), [ADR-0013](0013-admixture-nnls.md) (bootstrap implementation)

## Context

A full project audit (December 2026) found that most of the ~15 min/job cost and two privacy gaps came from implementation details, not from the methods themselves:

1. **Step 1.3 ASD ran every chunk 10 times.** ADR-0003 pseudo-haploidises the modern sample with 10 random draws per het site and averages the distances. But ASD is a *mean of absolute differences*, and for a het site X ~ Bernoulli(0.5) against any ancient value a ∈ {0, ½, 1}, E|X − a| = ½. So the 10-draw average is a Monte Carlo estimate of a value known in closed form. The loop cost 10× the arithmetic and added noise around the exact answer.
2. **Step 1.5 bootstrap re-solved the full problem 200 times.** Each iteration rebuilt an (n_snps × k) matrix (~400k × 6) and ran SLSQP on it.
3. **Each step re-downloaded the AADR metadata.** `.ind` was fetched from R2 5 times per job, `.anno` 4 times, and a new boto3 client was built for *every* range request (hundreds per step).
4. **GENO rows were unpacked one at a time** in Python loops, in two separate copies of the same code (local mmap and R2 reader).
5. **Intermediates with per-SNP genotypes were uploaded to R2.** In daemon mode, steps 1–5 uploaded `snp_overlap.tsv` (the modern sample's alleles at ~400k SNPs), `modern_indv_*_encoded.npy` and the distance tables to `outputs/<job>/`. These were never deleted, and `GET /jobs/:id/results/:filename` served *any* file under that prefix. That undercut the "raw genotypes are transient" guarantee in SECURITY.md. The uploads were also useless, because every step reads its inputs from local disk on the same machine.
6. **Step 1.2's Y/MT ASD used the un-inverted encoding.** ADR-0014 fixed the PACKGENO allele orientation in steps 1.3 and 1.4 but not in `step2_haplogroup.compute_chrom_asd`. Identical lineages scored as maximally distant: for an R1b sample, the "closest" paternal matches were Yoruba and Biaka samples, and R-L21 samples ranked last at distance 1.0.

## Decision

1. **Exact het-site expectation (step 1.3).** Each GENO chunk is read once and reduced with a 3×4 lookup table of |modern − ancient| in half-allele units, indexed by [modern dosage, ancient GENO]. Modern het rows use the exact pseudo-haploid expectation (½). The result equals the infinite-draw limit of the ADR-0003 procedure and is fully deterministic, with no seed. ADR-0003's draw-based *framing* stays valid as the definition of the estimator; only how it is computed changes.
   * Note for readers of ADR-0003: because the expectation is exactly ½ at every het site, "averaged pseudo-haploidisation" and "treat het as 0.5" give the **same** ASD. The bias ADR-0003 hoped to remove is not removed by averaging. Het sites add ½ for every ancient individual called there, which raises every distance by about the same amount (½ × the modern het fraction) and leaves the **ranking**, which is what the report uses, essentially unaffected. A single-draw estimator would differ, but only by adding noise.
2. **Gram-matrix NNLS (step 1.5).** ‖Aα − b‖² = α'Gα − 2c'α + const, with G = A'A and c = A'b. Every fit now works on the k×k Gram matrix. In the chromosome block bootstrap, a resample's G and c are sums of the 22 per-chromosome G and c, which are computed once. The resampling RNG stream is unchanged (`rng.choice` with seed 42), so each bootstrap draw selects the same chromosomes as before.
3. **Shared step plumbing (`scripts/utils/pipeline.py`).** One module now owns env flags, logging and redaction setup, AADR access, the `snp_overlap.tsv` loader, the step order and output publishing. The six steps import it instead of each copying ~40 lines.
4. **Cached reference metadata.** `r2_client.cached_dataset_file()` stores `.ind/.snp/.anno` under `data/cache/aadr/<version>/` (override with `AADR_CACHE_DIR`). It checks each file's size against R2 with a HEAD request and downloads atomically. The boto3 client is created once per process.
5. **Vectorised GENO unpacking.** Both readers share `parsers.unpack_geno_rows()` and `parse_geno_header()`. `GenoFile.read_chunk()` gathers rows straight out of the memory map.
6. **Intermediates stay local.** The daemon runs every step with `LOCAL_OUTPUTS=1`. Only step 1.6 publishes, and only `report.json` and `map_data.geojson` (`PUBLISH_REPORT=1`). The daemon then deletes the local per-job output dirs (`KEEP_JOB_OUTPUTS=1` keeps them). The Worker's results route serves only those two filenames.
7. **Step 1.2 encoding fix.** `compute_chrom_asd` maps ancient GENO 0/1/2 → 1.0/0.5/0.0, matching ADR-0014.

## Consequences

* Step 1.3 and step 1.5 arithmetic drop by roughly 10× and ≫10× respectively. Total job time is now dominated by streaming the GENO span from R2 (steps 1.3 and 1.5 each read it once).
* Step 1.3 distances differ from earlier runs only by the removed Monte Carlo noise (ADR-0003 measured this at < 0.001). Rankings are unchanged except where earlier noise broke near-ties.
* Step 1.2 `ydna_distances.tsv` / `mtdna_distances.tsv` change materially: they are now correct. These tables feed neither `report.json` nor the frontend, so web reports were not affected.
* **Remediation needed outside the code:** objects from earlier daemon runs still sit in R2 under `outputs/<job>/` (`snp_overlap.tsv`, `*_encoded.npy`, `*.tsv`, `*.md`, `step1_summary.json`). The Worker no longer serves them, but they should be deleted, keeping only `report.json` and `map_data.geojson`. The Worker change also only takes effect once it is redeployed (`wrangler deploy`).
* The R2 "hand-off" mode, where steps on different machines pass `snp_overlap.tsv` through R2, is removed. It never fully worked, since steps 1.4 and 1.6 always read local files, and no deployment used it.

## Future work

* Steps 1.3 and 1.5 each stream the full overlap span of the 7 GB `.geno` from R2. Reading each chunk once and feeding both computations, or caching the `.geno` locally on a long-lived compute host, would roughly halve job time.
