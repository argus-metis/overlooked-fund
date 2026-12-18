"""Shared helpers for the Overlooked Fund browser/Node tests (fictional local data)."""
import json
import os
import pathlib
import shutil
import subprocess

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[1]
FUND = ROOT / "docs" / "overlooked_fund"
NODE = shutil.which("node")
CHROME = os.environ.get("CHROME_PATH") or shutil.which("google-chrome") or (
    "/usr/bin/google-chrome" if pathlib.Path("/usr/bin/google-chrome").exists() else None)


def node_score(body: str):
    if not NODE:
        pytest.skip("node not available")
    script = (
        "const fs=require('fs'),vm=require('vm');\n"
        "const ctx={console};ctx.globalThis=ctx;vm.createContext(ctx);\n"
        "vm.runInContext(fs.readFileSync(process.argv[2],'utf8'),ctx);\n"
        "const out=vm.runInContext(fs.readFileSync(process.argv[3],'utf8'),ctx);\n"
        "console.log(JSON.stringify(out));\n"
    )
    import tempfile
    with tempfile.TemporaryDirectory() as td:
        sp = pathlib.Path(td) / "driver.js"
        bp = pathlib.Path(td) / "body.js"
        sp.write_text(script)
        bp.write_text(body)
        out = subprocess.run([NODE, str(sp), str(FUND / "score.js"), str(bp)],
                             capture_output=True, text=True, timeout=30)
        assert out.returncode == 0, out.stderr
        return json.loads(out.stdout)
