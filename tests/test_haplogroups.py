"""Ancient Y haplogroup notation handling (ISOGG tree notation vs SNP notation)."""
import pytest

from scripts.step2_haplogroup import match_ancient_haplogroups
from scripts.utils.parsers import AnnoRecord


def rec(gid, terminal="..", isogg="..", manual="..", mt="..", assessment="PASS"):
    return AnnoRecord(
        genetic_id=gid, group_id="G", locality="", political_entity="",
        lat=None, lon=None, date_bp=3000.0, date_std=None, date_range="",
        molecular_sex="M", ydna_terminal=terminal, ydna_isogg=isogg,
        ydna_manual=manual, mtdna_haplogroup=mt, snps_1240k=500000,
        assessment=assessment,
    )


@pytest.mark.parametrize("kw, display, isogg", [
    (dict(terminal="R-M269", isogg="R1b1a1b"), "R-M269", "R1b1a1b"),
    (dict(terminal="R-L151", isogg="R1b1a1b1a1a2b2b~"), "R-L151", "R1b1a1b1a1a2b2b"),
    (dict(manual="G", terminal="G", isogg="G"), "G", "G"),
    (dict(manual="CT.(not.possible.to.determine.lower.breakdown)", terminal="C", isogg="C"),
     "CT.(not.possible.to.determine.lower.breakdown)", "C"),
    (dict(manual="I2a1", terminal="I-M423"), "I2a1", "I2a1"),       # manual in tree notation
    (dict(terminal="R-M269"), "R-M269", ""),                        # no tree placement
    (dict(isogg="n/a (sex unknown)"), "", ""),
    (dict(isogg="CT"), "CT", ""),                                   # basal paragroup
])
def test_y_notation(kw, display, isogg):
    r = rec("x", **kw)
    assert r.best_y_haplogroup == display
    assert r.y_haplogroup_isogg == isogg


def test_snp_notation_individuals_now_match():
    """Regression: 'R-M269' used to strip to 'R' and never reach MIN_MATCH_PREFIX."""
    anno = {
        "a": rec("a", terminal="R-M269", isogg="R1b1a1b"),
        "b": rec("b", terminal="R-L151", isogg="R1b1a1b1a1a~"),
        "c": rec("c", terminal="I-M253", isogg="I1"),
        "d": rec("d", terminal="R-M269", isogg="R1b1a1b", assessment="IGNORE"),
    }
    m = match_ancient_haplogroups("R1b1a1b", "", anno, y_confidence="high")
    got = {x["genetic_id"]: x for x in m}
    assert set(got) == {"a", "b"}
    assert got["a"]["ancient_y_haplogroup"] == "R-M269"   # display keeps original call
    assert got["a"]["y_proximity_score"] == len("R1b1a1b")


def test_wilson_upper_prefers_more_evidence():
    from scripts.step2_haplogroup import wilson_upper
    assert wilson_upper(0.0, 500) < wilson_upper(0.0, 10)
    assert wilson_upper(0.0, 300) < wilson_upper(0.05, 300)
    assert wilson_upper(0.02, 400) < wilson_upper(0.0, 10)   # strong low beats weak zero
    assert wilson_upper(0.5, 0) == 1.0


@pytest.mark.parametrize("code, citation", [
    ("MathiesonReichNature2018", "Mathieson et al. 2018"),
    ("Byrska-BishopZodyCell2022", "Byrska-Bishop et al. 2022"),
    ("ŽegaracBurgerSciRep2021", "Žegarac et al. 2021"),
    ("KrzewińskaGötherströmSciAdv2018", "Krzewińska et al. 2018"),
    ("delaFuenteMoragaPNAS2018", "de la Fuente et al. 2018"),
    ("vandenBrinkReichLevant2017", "van den Brink et al. 2017"),
    ("StolarekFiglerowiczGenomeBiol", "Stolarek et al."),
    ("Unpublished", "Unpublished"),
    ("", ""),
])
def test_format_citation(code, citation):
    from scripts.utils.parsers import format_citation
    assert format_citation(code) == citation


@pytest.mark.parametrize("raw, url", [
    ("https://doi.org/10.1038/nature25778", "https://doi.org/10.1038/nature25778"),
    ("https://doi.org/10.1038/s41586-025-08913-3 ", "https://doi.org/10.1038/s41586-025-08913-3"),
    ("10.1016/j.cell.2021.03.039", "https://doi.org/10.1016/j.cell.2021.03.039"),
    ("doi:10.1126/science.aav1002", "https://doi.org/10.1126/science.aav1002"),
    ("No electronic version", ""),
    ("..", ""),
    ("javascript:alert(1)", ""),
    ("https://evil.example/10.1/x", ""),
])
def test_doi_url(raw, url):
    from scripts.utils.parsers import doi_url
    assert doi_url(raw) == url
