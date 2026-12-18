"""
Build helper, never shipped: copies the Python standard library that componentize-py builds with into the folder
named by `out.txt` beside this file (mounted read-write while it pre-initializes), so the checker's read-only
library folder holds the very files its snapshot was made from.
"""
import os
import shutil

import wit

_HERE = os.path.dirname(__file__)
_SKIP = {"__pycache__", "test", "tests", "idlelib", "tkinter", "turtledemo", "ensurepip", "lib2to3", "pydoc_data"}

with open(os.path.join(_HERE, "out.txt")) as f:
    _out = os.path.join(_HERE, f.read().strip())
shutil.copytree("/python", _out, ignore=lambda _dir, names: [n for n in names if n in _SKIP], dirs_exist_ok=True)


@wit.guest
class Checker(wit.WorldExports):
    def run(self, job: str) -> str:
        return ""
