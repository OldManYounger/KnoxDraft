# SPDX-License-Identifier: MPL-2.0
"""Resolve configured paths once per process. Restart after changing settings."""
import os
from pathlib import Path

from mapper_config import ROOT, CONFIG, read

# The isolated test suite can supply a private settings file.
LOCATIONS = read(Path(os.environ.get("ZM_CONFIG_FILE", CONFIG)))
GAME, TOOLS, DATA = LOCATIONS.game, LOCATIONS.tools, LOCATIONS.data
WORKSHOP = LOCATIONS.workshop
SUITE = TOOLS / "PZMappingTools"
TILES = TOOLS / "Tiles"
SHEETS = TILES / "2x"
