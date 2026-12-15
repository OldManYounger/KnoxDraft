# SPDX-License-Identifier: MPL-2.0
"""Use the same Python module search path as running a script in backend/."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
