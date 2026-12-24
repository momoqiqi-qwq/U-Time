"""pytest 引导：把 harness 根目录放进 sys.path，让 `cli_anything.utime` 可导入。"""

import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
