"""Shared pytest setup: make scripts/ importable and keep step-module side
effects (output dirs, log files) under a throwaway label."""
import os
import shutil
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

# Step modules create output/<step>_<OUTPUT_LABEL>/ on import.
os.environ.setdefault("OUTPUT_LABEL", "pytest")
os.environ.pop("USE_R2", None)


@pytest.fixture(scope="session", autouse=True)
def _cleanup_step_outputs():
    yield
    for d in (ROOT / "output").glob("*_pytest"):
        shutil.rmtree(d, ignore_errors=True)
