# SPDX-License-Identifier: MPL-2.0
"""Make test helpers available to package runs (python -m unittest tests.test_...)."""
from pathlib import Path
import sys

# Direct script runs and unittest discovery with -s tests already include this path.
sys.path.insert(0, str(Path(__file__).resolve().parent))
