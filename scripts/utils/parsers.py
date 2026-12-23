"""
Parsers for all data formats used in the DNA lineage analysis pipeline.

Handles:
  - AncestryDNA raw export (V1.0 and V2.0 arrays)
  - EIGENSTRAT PACKGENO binary (.geno)
  - EIGENSTRAT .ind individual list
  - Allen aDNA Resource .anno annotation file
"""

from __future__ import annotations

import csv
import logging
import mmap
import re
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# CHROMOSOME MAP: AncestryDNA numeric codes → standard labels
# ---------------------------------------------------------------------------
ANCESTRY_CHROM_MAP = {
    str(i): str(i) for i in range(1, 23)
}
ANCESTRY_CHROM_MAP.update({
    "23": "X",
    "24": "Y",
    "25": "PAR",   # pseudo-autosomal region
    "26": "MT",
    "chromosome": None,  # header row artifact — skip
})

# ---------------------------------------------------------------------------
# CHROMOSOME MAP: 23andMe letter codes → standard labels
# 23andMe already uses near-standard labels (1-22, X, Y, MT); "XY" is the
# pseudo-autosomal region. Anything else is skipped.
# ---------------------------------------------------------------------------
TWENTYTHREE_CHROM_MAP = {str(i): str(i) for i in range(1, 23)}
TWENTYTHREE_CHROM_MAP.update({
    "X": "X",
    "Y": "Y",
    "MT": "MT",
    "XY": "PAR",         # pseudo-autosomal region
    "chromosome": None,  # header row artifact — skip
})

COMPLEMENT = str.maketrans("ACGTacgt", "TGCAtgca")


def complement(allele: str) -> str:
    return allele.translate(COMPLEMENT)


# ---------------------------------------------------------------------------
# Local AADR file resolver (version-agnostic)
# ---------------------------------------------------------------------------

def resolve_local_aadr(data_dir: Path) -> dict[str, Path]:
    """
    Glob `data_dir` for AADR files in either of the known naming conventions:
      - v62 / earlier: `v62.0_1240k_public.{geno,ind,snp,anno}`
      - v66 / later:   `v66.1240K.aadr.PUB.{geno,ind,snp,anno}`

    Returns a dict {ext: Path} for the four required files. If multiple
    versions are present, the newest by lexicographic-but-numeric ordering
    of the leading `v<NN>` token wins (so v66 beats v62).

    Raises FileNotFoundError if any of the four extensions is missing (or
    present only as an empty file).
    """
    def version_key(p: Path) -> tuple[int, str]:
        # Extract the leading vNN to sort versions numerically.
        token = p.name.split("_")[0].split(".")[0]  # "v66" or "v62"
        try:
            return (int(token.lstrip("v")), p.name)
        except ValueError:
            return (-1, p.name)

    patterns = (
        "v*_1240k_public.{ext}",
        "v*.1240K.aadr.PUB.{ext}",
    )
    out: dict[str, Path] = {}
    missing: list[str] = []
    for ext in ("geno", "ind", "snp", "anno"):
        candidates: list[Path] = []
        for pat in patterns:
            # Skip 0-byte files: iCloud-offloaded placeholders and failed
            # downloads look present but can't be read.
            candidates.extend(
                f for f in data_dir.glob(pat.format(ext=ext)) if f.stat().st_size > 0
            )
        if not candidates:
            missing.append(ext)
            continue
        out[ext] = max(candidates, key=version_key)
    if missing:
        raise FileNotFoundError(
            f"AADR files missing in {data_dir}: {missing}. "
            f"Run scripts/download_v62_local.py or `update_aadr.py` to populate."
        )
    return out


# ---------------------------------------------------------------------------
# Data containers
# ---------------------------------------------------------------------------

@dataclass
class SNP:
    rsid: str
    chrom: str          # standardised (1-22, X, Y, MT, PAR)
    position: int
    allele1: str        # forward-strand allele 1
    allele2: str        # forward-strand allele 2

    @property
    def is_homozygous(self) -> bool:
        return self.allele1 == self.allele2

    @property
    def genotype_str(self) -> str:
        return f"{self.allele1}{self.allele2}"


@dataclass
class Individual:
    genetic_id: str
    sex: str            # M / F / U
    population: str     # population label from .ind file
    index: int          # 0-based column index in .geno file


_ISOGG_NOTATION = re.compile(r"^[A-T][0-9a-z]*$")

_DOI = re.compile(r"^10\.\d{4,9}/\S+$")
_YEAR_SUFFIX = re.compile(r"((?:19|20)\d{2})[a-z]?$")
_NAME_PARTICLES = {"dela": "de la", "delos": "de los", "de": "de", "vanden": "van den",
                   "vander": "van der", "van": "van", "von": "von", "da": "da", "di": "di"}


def doi_url(raw: str) -> str:
    """Normalise an AADR DOI cell to https://doi.org/<doi>; '' if it isn't one.

    Only well-formed DOIs are returned, so the value is always safe to use
    as a link target."""
    v = (raw or "").strip()
    for prefix in ("https://doi.org/", "http://doi.org/", "https://dx.doi.org/", "doi:"):
        if v.lower().startswith(prefix):
            v = v[len(prefix):]
            break
    return f"https://doi.org/{v}" if _DOI.match(v) else ""


def format_citation(code: str) -> str:
    """'MathiesonReichNature2018' → 'Mathieson et al. 2018'.

    AADR paper codes are FirstAuthor + LastAuthor + Journal + Year. Handles
    accented capitals, hyphenated surnames and lowercase particles
    ('delaFuente…' → 'de la Fuente'). Falls back to the raw code."""
    code = (code or "").strip()
    if not code or code.lower().startswith("unpublished"):
        return "Unpublished" if code else ""
    i = 0
    while i < len(code) and code[i].islower():
        i += 1
    particle = code[:i]
    if i >= len(code) or not code[i].isupper():
        return code
    j = i + 1
    while j < len(code):
        ch = code[j]
        if ch.islower() or ch in "'’":
            j += 1
        elif ch == "-" and j + 1 < len(code) and code[j + 1].isupper():
            j += 2
        else:
            break
    if particle and particle not in _NAME_PARTICLES:
        return code
    surname = code[i:j]
    if particle:
        surname = f"{_NAME_PARTICLES[particle]} {surname}"
    year = _YEAR_SUFFIX.search(code)
    return f"{surname} et al. {year.group(1)}" if year else f"{surname} et al."


def _is_y_call(call: str) -> bool:
    return bool(call) and call not in ("..", "") and not call.lower().startswith("n/a")


@dataclass
class AnnoRecord:
    genetic_id: str
    group_id: str
    locality: str
    political_entity: str
    lat: float | None
    lon: float | None
    date_bp: float | None       # years before 1950
    date_std: float | None
    date_range: str
    molecular_sex: str
    ydna_terminal: str          # terminal Y haplogroup (Yfull notation)
    ydna_isogg: str             # ISOGG v15.73 Y haplogroup
    ydna_manual: str            # manually curated if different
    mtdna_haplogroup: str
    snps_1240k: int | None      # SNPs hit on 1240k autosomal set
    assessment: str
    publication: str = ""       # AADR paper code, e.g. 'MathiesonReichNature2018'
    publication_doi: str = ""   # DOI of the paper whose data AADR uses

    @property
    def publication_url(self) -> str:
        """https://doi.org/… link for the source paper, or '' if none."""
        return doi_url(self.publication_doi)

    @property
    def publication_citation(self) -> str:
        """Short human citation, e.g. 'Mathieson et al. 2018'."""
        return format_citation(self.publication)

    @property
    def date_ce(self) -> float | None:
        """Return approximate year in CE (negative = BCE)."""
        if self.date_bp is None:
            return None
        return 1950 - self.date_bp

    @property
    def best_y_haplogroup(self) -> str:
        """Best available Y call for display (often SNP notation, e.g. 'R-M269')."""
        for call in (self.ydna_manual, self.ydna_terminal, self.ydna_isogg):
            if _is_y_call(call):
                return call
        return ""

    @property
    def y_haplogroup_isogg(self) -> str:
        """Y call in ISOGG tree notation ('R1b1a1b'), for tree-prefix matching.

        AADR records most Y calls in SNP notation ('R-M269'), which can't be
        compared by prefix: stripping it leaves only the root letter. The
        ISOGG column places the same call in the tree. Falls back to a
        manual call that is itself in tree notation; '' if neither exists.
        A trailing '~' (ISOGG 'provisional') is removed.
        """
        for call in (self.ydna_isogg, self.ydna_manual):
            if _is_y_call(call):
                call = call.strip().rstrip("~")
                if _ISOGG_NOTATION.match(call):
                    return call
        return ""


    @property
    def valid_mtdna(self) -> str:
        """Return mtDNA haplogroup if available."""
        if self.mtdna_haplogroup and self.mtdna_haplogroup not in ("..", "", "n/a"):
            return self.mtdna_haplogroup
        return ""


# ---------------------------------------------------------------------------
# AncestryDNA parser
# ---------------------------------------------------------------------------

def parse_ancestry_dna(path: Path) -> dict[str, SNP]:
    """
    Parse an AncestryDNA raw export file (V1.0 or V2.0).

    Returns a dict keyed by rsID → SNP.
    Chromosome codes are normalised (24→Y, 26→MT, etc.).
    SNPs with unknown chromosome labels or indels ('I'/'D') are skipped.
    """
    path = Path(path)
    snps: dict[str, SNP] = {}
    skipped = 0

    with open(path, encoding="utf-8", errors="replace") as fh:
        for line in fh:
            line = line.rstrip()
            if not line or line.startswith("#"):
                continue
            parts = line.split("\t")
            if len(parts) < 5:
                continue
            rsid, raw_chrom, raw_pos, a1, a2 = (
                parts[0], parts[1], parts[2], parts[3], parts[4]
            )
            if rsid == "rsid":
                continue  # header row

            chrom = ANCESTRY_CHROM_MAP.get(raw_chrom)
            if chrom is None:
                skipped += 1
                continue

            # Skip indels — not useful for SNP matching
            if "I" in (a1, a2) or "D" in (a1, a2):
                skipped += 1
                continue
            # Skip 0-allele missing calls
            if a1 == "0" or a2 == "0":
                skipped += 1
                continue

            try:
                position = int(raw_pos)
            except ValueError:
                skipped += 1
                continue

            snps[rsid] = SNP(
                rsid=rsid,
                chrom=chrom,
                position=position,
                allele1=a1.upper(),
                allele2=a2.upper(),
            )

    logger.info(
        "Parsed %d SNPs from %s (AncestryDNA, skipped %d)",
        len(snps), path.name, skipped,
    )
    return snps


# ---------------------------------------------------------------------------
# 23andMe parser
# ---------------------------------------------------------------------------

def parse_23andme(path: Path) -> dict[str, SNP]:
    """
    Parse a 23andMe raw export file (v3/v4/v5 chips).

    Format (GRCh37, tab-separated, header lines commented with '#'):
        rsid    chromosome    position    genotype

    Unlike AncestryDNA (two separate allele columns), 23andMe packs both
    alleles into a single `genotype` field:
      - 2 chars for diploid calls (e.g. "AG"),
      - 1 char for haploid calls (X/Y/MT in males, e.g. "C"),
      - "--" / "-" for no-calls,
      - "II"/"DD"/"I"/"D" for indels.

    Returns a dict keyed by rsID → SNP. No-calls, indels, non-ACGT alleles,
    and unknown chromosome labels are skipped. Output is identical in shape
    to parse_ancestry_dna, so downstream steps are format-agnostic.
    """
    path = Path(path)
    snps: dict[str, SNP] = {}
    skipped = 0

    with open(path, encoding="utf-8", errors="replace") as fh:
        for line in fh:
            line = line.rstrip()
            if not line or line.startswith("#"):
                continue
            parts = line.split("\t")
            if len(parts) < 4:
                continue
            rsid, raw_chrom, raw_pos, genotype = (
                parts[0], parts[1], parts[2], parts[3]
            )
            if rsid == "rsid":
                continue  # header row (if uncommented)

            chrom = TWENTYTHREE_CHROM_MAP.get(raw_chrom)
            if chrom is None:
                skipped += 1
                continue

            genotype = genotype.strip().upper()
            # No-calls
            if not genotype or "-" in genotype:
                skipped += 1
                continue
            # Indels — not useful for SNP matching
            if "I" in genotype or "D" in genotype:
                skipped += 1
                continue

            # 1 char = haploid (treat as homozygous); 2 chars = diploid.
            if len(genotype) == 1:
                a1 = a2 = genotype
            elif len(genotype) == 2:
                a1, a2 = genotype[0], genotype[1]
            else:
                skipped += 1
                continue

            if a1 not in "ACGT" or a2 not in "ACGT":
                skipped += 1
                continue

            try:
                position = int(raw_pos)
            except ValueError:
                skipped += 1
                continue

            snps[rsid] = SNP(
                rsid=rsid,
                chrom=chrom,
                position=position,
                allele1=a1,
                allele2=a2,
            )

    logger.info(
        "Parsed %d SNPs from %s (23andMe, skipped %d)",
        len(snps), path.name, skipped,
    )
    return snps


# ---------------------------------------------------------------------------
# Format detection + unified entry point
# ---------------------------------------------------------------------------

def detect_modern_format(path: Path) -> str:
    """
    Sniff a raw modern-DNA export and return "23andme" or "ancestrydna".

    Strategy: read the header comments for a vendor signature; if absent,
    fall back to the column count of the first data row (AncestryDNA has 5
    columns — two allele columns; 23andMe has 4 — one genotype column).
    Defaults to "ancestrydna" if nothing is conclusive.
    """
    path = Path(path)
    with open(path, encoding="utf-8", errors="replace") as fh:
        for line in fh:
            if line.startswith("#"):
                low = line.lower()
                if "23andme" in low:
                    return "23andme"
                if "ancestrydna" in low:
                    return "ancestrydna"
                continue
            parts = line.rstrip().split("\t")
            ncol = len(parts)
            if ncol >= 5:
                return "ancestrydna"
            if ncol == 4:
                return "23andme"
            break
    return "ancestrydna"


def parse_modern_dna(path: Path, fmt: str = "auto") -> dict[str, SNP]:
    """
    Parse a raw modern-DNA export, dispatching on format.

    fmt: "auto" (detect from the file), "23andme", or "ancestrydna".
    Returns the common dict[str, SNP] representation used by every
    downstream pipeline step.
    """
    path = Path(path)
    fmt = (fmt or "auto").strip().lower()
    if fmt == "auto":
        fmt = detect_modern_format(path)
        logger.info("Detected modern DNA format: %s (%s)", fmt, path.name)

    if fmt in ("23andme", "23andme.txt", "23"):
        return parse_23andme(path)
    if fmt in ("ancestrydna", "ancestry", "txt"):
        return parse_ancestry_dna(path)
    raise ValueError(
        f"Unknown modern DNA format {fmt!r}. "
        f"Expected 'auto', '23andme', or 'ancestrydna'."
    )


# ---------------------------------------------------------------------------
# EIGENSTRAT .ind parser
# ---------------------------------------------------------------------------

def parse_ind_file(path: Path) -> list[Individual]:
    """
    Parse an EIGENSTRAT .ind file.

    Format: whitespace-delimited, columns are: ID  sex  population
    Returns a list ordered by their 0-based index (= column in .geno).
    """
    individuals: list[Individual] = []
    path = Path(path)

    with open(path, encoding="utf-8") as fh:
        for idx, line in enumerate(fh):
            line = line.strip()
            if not line:
                continue
            parts = line.split()
            if len(parts) < 3:
                logger.warning("Malformed .ind line %d: %r", idx, line)
                continue
            individuals.append(Individual(
                genetic_id=parts[0],
                sex=parts[1],
                population=" ".join(parts[2:]),
                index=idx,
            ))

    logger.info("Parsed %d individuals from %s", len(individuals), path.name)
    return individuals


# ---------------------------------------------------------------------------
# Allen aDNA Resource .anno parser
# ---------------------------------------------------------------------------

# AADR .anno headers are long AND drift between releases (v62 "Lat." became
# v66 "Latitude"; the genetic-ID header text changed; Y-haplogroup columns
# gained version numbers; etc.). So instead of exact matching we identify each
# column by DISTINCTIVE substrings of the (whitespace-normalised, lowercased)
# header. Ordered; first unassigned key whose substrings all appear wins.
_ANNO_COLUMN_PATTERNS: list[tuple[str, tuple[str, ...]]] = [
    ("genetic_id",       ("genetic id (",)),          # not "Persistent Genetic ID"/"Individual ID"
    ("group_id",         ("group id",)),
    ("locality",         ("locality",)),
    ("political_entity", ("political entity",)),
    ("date_bp",          ("date mean in bp",)),
    ("date_std",         ("date standard deviation",)),
    ("date_range",       ("full date",)),
    ("molecular_sex",    ("molecular sex",)),
    ("ydna_terminal",    ("y haplogroup", "terminal mutation")),
    ("ydna_isogg",       ("y haplogroup", "isogg")),
    ("ydna_manual",      ("y haplogroup", "manually called")),
    ("mtdna_haplogroup", ("mtdna haplogroup",)),      # not "mtDNA coverage"/"mtDNA match"
    ("snps_1240k",       ("snps hit on autosomal targets", "1240k")),  # the 1240k panel, not 2M/HO
    ("assessment",       ("assessment",)),            # "ASSESSMENT" wins over "ASSESSMENT WARNINGS" (earlier col)
    ("publication",      ("publication abbreviation",)),  # not "First publication"
    ("publication_doi",  ("doi for publication",)),
]


def _match_anno_column(norm: str, assigned: set[str]) -> str | None:
    """Return the short-key for a normalised header, or None. lat/lon are
    handled by prefix to accept both 'Lat.'/'Long.' (v62) and
    'Latitude'/'Longitude' (v66)."""
    if "lat" not in assigned and norm.startswith("lat"):
        return "lat"
    if "lon" not in assigned and norm.startswith("lon"):
        return "lon"
    for short_key, subs in _ANNO_COLUMN_PATTERNS:
        if short_key in assigned:
            continue
        if all(s in norm for s in subs):
            return short_key
    return None


def _normalize_assessment(val: str) -> str:
    """Collapse AADR assessment values to canonical PASS/QUESTIONABLE/CRITICAL.
    v62 used 'PASS'; v66 uses 'Pass', 'PROVISIONAL_PASS', 'MERGE_PASS',
    'Questionable', 'PROVISIONAL_CRITICAL', etc."""
    u = (val or "").upper()
    if "CRITICAL" in u:
        return "CRITICAL"
    if "QUESTIONABLE" in u:
        return "QUESTIONABLE"
    if "PASS" in u:
        return "PASS"
    return u


def _safe_float(val: str) -> float | None:
    try:
        return float(val)
    except (ValueError, TypeError):
        return None


def _safe_int(val: str) -> int | None:
    try:
        return int(val)
    except (ValueError, TypeError):
        return None


def parse_anno_file(path: Path) -> dict[str, AnnoRecord]:
    """
    Parse the Allen aDNA Resource .anno annotation file.

    Returns a dict keyed by genetic_id → AnnoRecord.
    """
    path = Path(path)
    records: dict[str, AnnoRecord] = {}

    with open(path, encoding="utf-8", errors="replace") as fh:
        reader = csv.DictReader(fh, delimiter="\t")

        # Build a column → short-key mapping for whatever columns exist,
        # matching by distinctive substrings (robust to header drift).
        col_map: dict[str, str] = {}
        assigned: set[str] = set()
        for full_name in (reader.fieldnames or []):
            norm = " ".join(full_name.split()).lower()
            short_key = _match_anno_column(norm, assigned)
            if short_key:
                col_map[full_name] = short_key
                assigned.add(short_key)

        short_to_full = {short: full for full, short in col_map.items()}

        for row in reader:
            def get(key: str) -> str:
                full = short_to_full.get(key)
                return (row.get(full) or "").strip() if full else ""

            genetic_id = get("genetic_id")
            if not genetic_id:
                continue

            rec = AnnoRecord(
                genetic_id=genetic_id,
                group_id=get("group_id"),
                locality=get("locality"),
                political_entity=get("political_entity"),
                lat=_safe_float(get("lat")),
                lon=_safe_float(get("lon")),
                date_bp=_safe_float(get("date_bp")),
                date_std=_safe_float(get("date_std")),
                date_range=get("date_range"),
                molecular_sex=get("molecular_sex"),
                ydna_terminal=get("ydna_terminal"),
                ydna_isogg=get("ydna_isogg"),
                ydna_manual=get("ydna_manual"),
                mtdna_haplogroup=get("mtdna_haplogroup"),
                snps_1240k=_safe_int(get("snps_1240k")),
                assessment=_normalize_assessment(get("assessment")),
                publication=get("publication"),
                publication_doi=get("publication_doi"),
            )
            records[genetic_id] = rec

    logger.info("Parsed %d anno records from %s", len(records), path.name)
    return records


# ---------------------------------------------------------------------------
# EIGENSTRAT PACKGENO binary .geno parser
# ---------------------------------------------------------------------------

# The header string is short ("GENO n m h h"); this is only how many bytes
# we read to *parse* it. The real data offset is the record length (see
# packed_header_size below), which EIGENSOFT pads to at least 48 bytes.
GENO_HEADER_READ = 64

# Bit shifts for MSB-first 2-bit unpacking: first individual of each byte
# lives in bits 6-7.
_MSB_SHIFTS = np.array([6, 4, 2, 0], dtype=np.uint8)


def packed_header_size(bytes_per_record: int) -> int:
    """EIGENSOFT packedancestrymap header occupies one full record, padded to
    a minimum of 48 bytes: max(48, bytes_per_record). Data rows follow."""
    return max(48, bytes_per_record)


def parse_geno_header(raw_header: bytes, source: object = "") -> tuple[int, int]:
    """Parse a PACKGENO header ("GENO n_indiv n_snps h1 h2") -> (n_indiv, n_snps)."""
    header_str = raw_header.split(b"\x00")[0].decode("ascii", errors="replace")
    parts = header_str.split()
    if not parts or parts[0] != "GENO":
        raise ValueError(f"Not a PACKGENO file (header={header_str[:40]!r}): {source}")
    return int(parts[1]), int(parts[2])


def unpack_geno_rows(packed: np.ndarray, n_indiv: int) -> np.ndarray:
    """
    Vectorised unpack of PACKGENO rows.

    packed: (n_rows, bytes_per_snp) uint8, MSB-first 2-bit genotypes.
    Returns (n_rows, n_indiv) int8 — 0=hom ref 1=het 2=hom alt 3=missing.
    """
    packed = np.asarray(packed, dtype=np.uint8)
    if packed.ndim == 1:
        packed = packed[np.newaxis, :]
    gt = (packed[:, :, np.newaxis] >> _MSB_SHIFTS) & 0x03      # (n, bps, 4)
    return gt.reshape(packed.shape[0], -1)[:, :n_indiv].view(np.int8)


@dataclass
class GenoFile:
    """
    Memory-mapped interface to an EIGENSTRAT PACKEDANCESTRYMAP .geno file.

    Format (verified against AADR v62 + v66 and AdmixTools mcio.c):
      - Header record of max(48, bytes_per_snp) bytes: "GENO {n_indiv}
        {n_snps} {hash1} {hash2}" padded with NULs.
      - Then n_snps rows, each ceil(n_indiv / 4) bytes.
      - Each byte packs 4 genotypes as 2-bit values, MSB-first: the first
        individual of the group is in bits 6-7, i.e.
        value = (byte >> (2 * (3 - (i % 4)))) & 3.
          0 = homozygous ref  1 = het  2 = homozygous alt  3 = missing

    Shares read_chunk()/read_snp_row() with utils.r2_geno.R2GenoFile so the
    two backends are interchangeable in the analysis scripts.
    """
    path: Path
    n_indiv: int
    n_snps: int
    bytes_per_snp: int
    header_size: int = 48
    _mm: mmap.mmap = field(default=None, repr=False)
    _fh: object = field(default=None, repr=False)

    @classmethod
    def open(cls, path: Path) -> "GenoFile":
        path = Path(path)
        if path.stat().st_size == 0:
            raise ValueError(
                f"GENO file is empty (0 bytes): {path}. If it lives in iCloud "
                f"Drive it may be an offloaded placeholder — download it first."
            )
        with open(path, "rb") as fh:
            n_indiv, n_snps = parse_geno_header(fh.read(GENO_HEADER_READ), path)

        bytes_per_snp = (n_indiv + 3) // 4
        header_size = packed_header_size(bytes_per_snp)
        obj = cls(
            path=path,
            n_indiv=n_indiv,
            n_snps=n_snps,
            bytes_per_snp=bytes_per_snp,
            header_size=header_size,
        )

        # Open memory-mapped file for efficient random access
        fh = open(path, "rb")
        obj._fh = fh
        obj._mm = mmap.mmap(fh.fileno(), 0, access=mmap.ACCESS_READ)

        expected_size = header_size + n_snps * bytes_per_snp
        actual_size = obj._mm.size()
        if actual_size < expected_size:
            missing = expected_size - actual_size
            logger.warning(
                "GENO file is %d bytes short (~%d SNPs truncated). "
                "The download may be incomplete.",
                missing, missing // bytes_per_snp,
            )

        logger.info(
            "Opened GENO file: %d individuals, %d SNPs, %d bytes/SNP",
            n_indiv, n_snps, bytes_per_snp,
        )
        return obj

    def close(self) -> None:
        if self._mm:
            self._mm.close()
        if self._fh:
            self._fh.close()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()

    def read_snp_row(self, snp_index: int) -> np.ndarray:
        """Genotypes for all individuals at one SNP (0-based): int8 (n_indiv,)."""
        return self.read_chunk([snp_index])[0]

    def read_chunk(self, geno_indices: list | np.ndarray) -> np.ndarray:
        """
        Read multiple SNP rows at once. Returns (n, n_indiv) int8 array.

        Rows are gathered straight out of the memory map (no per-row Python
        work) and unpacked in a single vectorised pass.
        """
        geno_indices = np.asarray(geno_indices, dtype=np.int64)
        if len(geno_indices) == 0:
            return np.empty((0, self.n_indiv), dtype=np.int8)
        body = np.frombuffer(self._mm, dtype=np.uint8, offset=self.header_size)
        n_rows = len(body) // self.bytes_per_snp
        matrix = body[: n_rows * self.bytes_per_snp].reshape(n_rows, self.bytes_per_snp)
        return unpack_geno_rows(matrix[geno_indices], self.n_indiv)
