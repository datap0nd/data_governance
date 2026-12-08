"""The HTML report runner: pull Metronome's copy of a repository, then run its script.

Synthetic fixtures only: disposable Git repositories in the test's temporary
folder stand in for GitHub, and the report's script is a few lines written here.
No network, no real token.
"""
from __future__ import annotations

import base64
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from app import html_report_runner as runner

SCRIPT = "refresh_and_deploy.py"
# What a report's script does: rebuild a file, commit it, push it.
REFRESH = """\
import pathlib, subprocess, sys
count = len(subprocess.run(["git", "log", "--oneline"], capture_output=True, text=True).stdout.splitlines())
pathlib.Path("index.html").write_text(f"refresh {count}\\n", encoding="utf-8")
subprocess.run(["git", "add", "-A"], check=True)
subprocess.run(["git", "commit", "-q", "-m", f"Refresh {count}"], check=True)
subprocess.run(["git", "push", "-q"], check=True)
print("pushed")
"""


def _git(*arguments, cwd):
    done = subprocess.run(["git", "-c", "user.name=Author", "-c", "user.email=author@example.com", *arguments],
                          cwd=cwd, capture_output=True, text=True, check=True)
    return done.stdout.strip()


@pytest.fixture
def origin(tmp_path):
    """A bare repository with one commit on main that holds the refresh script."""
    bare = tmp_path / "origin.git"
    _git("init", "-q", "--bare", "--initial-branch=main", str(bare), cwd=tmp_path)
    seed = tmp_path / "seed"
    _git("clone", "-q", str(bare), str(seed), cwd=tmp_path)
    _git("checkout", "-q", "-B", "main", cwd=seed)
    (seed / SCRIPT).write_text(REFRESH, encoding="utf-8")
    _git("add", "-A", cwd=seed)
    _git("commit", "-q", "-m", "First commit", cwd=seed)
    _git("push", "-q", "origin", "main", cwd=seed)
    return bare


def _run(origin, folder, *, script=SCRIPT, environment=None):
    command = [sys.executable, str(Path(runner.__file__)), "--repository", str(origin),
               "--folder", str(folder), "--script", script, "--report", "demo_html"]
    return subprocess.run(command, capture_output=True, text=True, stdin=subprocess.DEVNULL,
                          env={**os.environ, **(environment or {})})


def _stages(output):
    events = [json.loads(line.split(" ", 1)[1]) for line in output.splitlines() if line.startswith("METRONOME_STAGE ")]
    assert all(event["version"] == 1 and event["report"] == "demo_html" for event in events)
    return [(event["stage"], event["status"]) for event in events]


def _log(origin):
    return _git("log", "--format=%s", "main", cwd=origin).splitlines()


def test_a_first_run_clones_then_the_script_pushes(origin, tmp_path):
    folder = tmp_path / "Flow folder" / "repository"
    done = _run(origin, folder)
    assert done.returncode == 0, done.stderr
    assert _stages(done.stdout) == [
        ("Pull repository", "started"), ("Pull repository", "succeeded"),
        (f"Run {SCRIPT}", "started"), (f"Run {SCRIPT}", "succeeded"),
    ]
    assert "pushed" in done.stdout and f"Running {SCRIPT} at commit " in done.stdout
    assert _log(origin) == ["Refresh 1", "First commit"]


def test_a_later_run_discards_what_an_earlier_run_left_behind(origin, tmp_path):
    folder = tmp_path / "repository"
    assert _run(origin, folder).returncode == 0
    # A failed run's leftovers: a changed file, a stray file and an unpushed commit.
    (folder / "index.html").write_text("half written\n", encoding="utf-8")
    (folder / "leftover.tmp").write_text("x", encoding="utf-8")
    (folder / SCRIPT).write_text("raise SystemExit(9)\n", encoding="utf-8")
    _git("commit", "-q", "-am", "Never pushed", cwd=folder)
    # Meanwhile someone pushed a change to the repository.
    other = tmp_path / "other"
    _git("clone", "-q", str(origin), str(other), cwd=tmp_path)
    (other / "notes.md").write_text("from a colleague\n", encoding="utf-8")
    _git("add", "-A", cwd=other)
    _git("commit", "-q", "-m", "Colleague", cwd=other)
    _git("push", "-q", cwd=other)

    done = _run(origin, folder)
    assert done.returncode == 0, done.stderr
    assert not (folder / "leftover.tmp").exists() and (folder / "notes.md").exists()
    assert _log(origin) == ["Refresh 3", "Colleague", "Refresh 1", "First commit"]


def test_the_scripts_exit_code_is_the_result(origin, tmp_path):
    seed = tmp_path / "seed"
    (seed / SCRIPT).write_text("import sys\nprint('extract failed', file=sys.stderr)\nsys.exit(7)\n", encoding="utf-8")
    _git("commit", "-q", "-am", "Failing script", cwd=seed)
    _git("push", "-q", "origin", "main", cwd=seed)
    done = _run(origin, tmp_path / "repository")
    assert done.returncode == 7 and "extract failed" in done.stderr
    assert _stages(done.stdout)[-1] == (f"Run {SCRIPT}", "failed")
    assert _log(origin) == ["Failing script", "First commit"]


def test_a_repository_without_the_script_runs_nothing(origin, tmp_path):
    done = _run(origin, tmp_path / "repository", script="build_report.py")
    assert done.returncode == runner.PULL_FAILED
    assert "has no build_report.py in its top folder" in done.stderr and "Nothing was run." in done.stderr
    assert _stages(done.stdout) == [("Pull repository", "started"), ("Pull repository", "failed")]
    # A script name is one file in the top folder, never a path out of the repository.
    escaped = _run(origin, tmp_path / "repository", script="../seed/" + SCRIPT)
    assert escaped.returncode == runner.PULL_FAILED and "Nothing was run." in escaped.stderr
    assert _log(origin) == ["First commit"]


def test_a_folder_that_is_not_the_repository_is_left_alone(origin, tmp_path):
    folder = tmp_path / "repository"
    folder.mkdir()
    (folder / "someones-work.txt").write_text("keep me", encoding="utf-8")
    done = _run(origin, folder)
    assert done.returncode == runner.PULL_FAILED and "already holds files" in done.stderr
    assert (folder / "someones-work.txt").read_text(encoding="utf-8") == "keep me"


def test_a_missing_repository_fails_before_anything_runs(tmp_path):
    done = _run(tmp_path / "nowhere.git", tmp_path / "repository")
    assert done.returncode == runner.PULL_FAILED and "git clone failed" in done.stderr


def test_git_signs_in_with_the_owners_token_for_that_host_only():
    with pytest.raises(runner.RefreshError, match="no saved GitHub token"):
        runner.git_environment("https://github.example.com/team/report", {"PATH": "x"})
    environment = runner.git_environment(
        "https://github.example.com/team/report",
        {"PATH": "x", runner.TOKEN_VARIABLE: "fictional-token", "GIT_CONFIG_COUNT": "1",
         "GIT_CONFIG_KEY_0": "core.autocrlf", "GIT_CONFIG_VALUE_0": "false"},
    )
    assert environment["GIT_CONFIG_COUNT"] == "3" and environment["GIT_CONFIG_KEY_0"] == "core.autocrlf"
    # No saved sign-in of the Windows account, and no prompt that could hang a run.
    assert (environment["GIT_CONFIG_KEY_1"], environment["GIT_CONFIG_VALUE_1"]) == ("credential.helper", "")
    assert environment["GIT_TERMINAL_PROMPT"] == "0" and environment["GCM_INTERACTIVE"] == "never"
    assert environment["GIT_CONFIG_KEY_2"] == "http.https://github.example.com/.extraheader"
    header = environment["GIT_CONFIG_VALUE_2"]
    assert base64.b64decode(header.removeprefix("Authorization: Basic ")).decode() == "x-access-token:fictional-token"
    # Neither the token nor the header it travels in reaches the console.
    assert runner._masked(f"fatal: {header} / fictional-token", environment) == "fatal: [redacted] / [redacted]"
    # A repository on this computer needs no sign-in.
    local = runner.git_environment("/srv/reports/demo.git", {"PATH": "x"})
    assert "GIT_CONFIG_COUNT" not in local


def test_the_script_inherits_the_sign_in_and_gets_a_commit_author(origin, tmp_path):
    seed = tmp_path / "seed"
    (seed / SCRIPT).write_text(
        "import os\nprint('author=' + os.environ.get('GIT_AUTHOR_NAME', ''))\n"
        "print('prompt=' + os.environ['GIT_TERMINAL_PROMPT'])\n", encoding="utf-8")
    _git("commit", "-q", "-am", "Print the environment", cwd=seed)
    _git("push", "-q", "origin", "main", cwd=seed)
    # An account with no Git identity of its own still makes commits.
    empty = tmp_path / "empty-home"
    empty.mkdir()
    done = _run(origin, tmp_path / "repository", environment={
        "HOME": str(empty), "USERPROFILE": str(empty), "XDG_CONFIG_HOME": str(empty),
        "GIT_CONFIG_GLOBAL": str(empty / "none"), "GIT_CONFIG_NOSYSTEM": "1"})
    assert done.returncode == 0, done.stderr
    assert "author=Metronome" in done.stdout and "prompt=0" in done.stdout
