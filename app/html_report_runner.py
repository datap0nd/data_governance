"""Pull one HTML report's repository, then run its refresh script.

Metronome starts this file as the single script of an HTML report refresh Flow
(``app.html_reports``), in the signed-in desktop session. It uses only the
standard library and Git, and does two things:

1. Brings Metronome's own copy of the repository to GitHub's version of the
   default branch: clone it the first time, afterwards fetch, reset and remove
   untracked files, so nothing a failed run left behind survives. Only the
   newest commit is fetched (a shallow copy), so a long history costs nothing.
2. Starts the repository's script with the same Python, in the repository's
   top folder. The script does everything else: extract, build, commit, push.
   Its exit code is this process's exit code.

Git signs in with the Flow owner's token from ``METRONOME_GITHUB_TOKEN``, sent
as a header for the repository's host only and never written to the remote
URL, a file or the console. The script inherits that sign-in, so a plain
``git push`` inside it works; run by hand outside Metronome, the same script
uses whatever Git sign-in that person has.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import shutil
import stat
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit

TOKEN_VARIABLE = "METRONOME_GITHUB_TOKEN"
STAGE_PREFIX = "METRONOME_STAGE"
PULL_FAILED = 2


class RefreshError(RuntimeError):
    """The repository could not be pulled or its script could not be started."""


def say(text: str) -> None:
    print(text, flush=True)


def stage(report: str, name: str, status: str, started: float | None = None) -> None:
    event = {"version": 1, "report": report, "stage": name, "status": status}
    if started is not None:
        event["duration_seconds"] = round(time.monotonic() - started, 3)
    say(f"{STAGE_PREFIX} {json.dumps(event)}")


def git_environment(repository: str, base: dict) -> dict:
    """``base`` with Git signed in as the Flow's owner for the repository's host.

    The settings travel as ``GIT_CONFIG_*`` variables, so the token is on no
    command line and in no file, and the report's script inherits them.
    """
    environment = dict(base)
    # Never wait for someone to type a password or answer a sign-in window.
    environment["GIT_TERMINAL_PROMPT"] = "0"
    environment["GCM_INTERACTIVE"] = "never"
    parts = urlsplit(repository)
    if parts.scheme not in ("http", "https"):
        return environment
    token = environment.get(TOKEN_VARIABLE)
    if not token:
        raise RefreshError(
            "This report's owner has no saved GitHub token. They save it in Metronome under "
            "Users > GitHub token; Metronome never uses another person's token."
        )
    basic = base64.b64encode(f"x-access-token:{token}".encode()).decode()
    settings = [
        # Only the owner's token signs in: no saved sign-in of the Windows account.
        ("credential.helper", ""),
        (f"http.{parts.scheme}://{parts.netloc}/.extraheader", f"Authorization: Basic {basic}"),
    ]
    count = int(environment.get("GIT_CONFIG_COUNT") or 0)
    for offset, (key, value) in enumerate(settings):
        environment[f"GIT_CONFIG_KEY_{count + offset}"] = key
        environment[f"GIT_CONFIG_VALUE_{count + offset}"] = value
    environment["GIT_CONFIG_COUNT"] = str(count + len(settings))
    return environment


def _masked(text: str, environment: dict) -> str:
    for secret in (environment.get(TOKEN_VARIABLE),
                   *(value for key, value in environment.items() if key.startswith("GIT_CONFIG_VALUE_"))):
        if secret and len(secret) > 3:
            text = text.replace(secret, "[redacted]")
    return text


def git(arguments: list[str], *, cwd: Path | None, environment: dict, check: bool = True) -> str:
    """Run one Git command, echo what it printed and return its stdout."""
    try:
        done = subprocess.run(
            ["git", *arguments], cwd=cwd, env=environment, stdin=subprocess.DEVNULL,
            capture_output=True, text=True, encoding="utf-8", errors="replace",
        )
    except FileNotFoundError as exc:
        raise RefreshError("Git is not installed, or not on PATH, for the account that runs Flows.") from exc
    output = _masked((done.stdout or "") + (done.stderr or ""), environment).strip()
    if output and check:
        say(output)
    if check and done.returncode != 0:
        raise RefreshError(f"git {arguments[0]} failed with exit code {done.returncode}.")
    return (done.stdout or "").strip()


def _same_repository(one: str, other: str) -> bool:
    def plain(link: str) -> str:
        link = link.strip().replace("\\", "/").rstrip("/").lower()
        return link[:-4] if link.endswith(".git") else link
    return plain(one) == plain(other)


def default_branch(folder: Path, environment: dict) -> str:
    """The repository's default branch as GitHub names it now."""
    listing = git(["ls-remote", "--symref", "origin", "HEAD"], cwd=folder, environment=environment)
    for line in listing.splitlines():
        if line.startswith("ref: refs/heads/") and line.rstrip().endswith("HEAD"):
            return line.split()[1][len("refs/heads/"):]
    raise RefreshError("The repository has no default branch yet. Push a first commit to it, then run again.")


def pull(repository: str, folder: Path, environment: dict, *, shared: bool = False) -> str:
    """Make ``folder`` an exact, shallow copy of the repository's default branch; return its commit.

    ``shared`` says the folder sits beside other reports' copies: a copy of
    another repository there is refused instead of being pointed at this one.
    """
    if (folder / ".git").exists():
        current = git(["config", "--get", "remote.origin.url"], cwd=folder, environment=environment, check=False)
        if shared and current and not _same_repository(current, repository):
            raise RefreshError(
                f"{folder} holds a copy of another repository. Two reports cannot share one folder: "
                "rename one of the reports or move that folder away, then run again."
            )
        git(["remote", "set-url", "origin", repository], cwd=folder, environment=environment)
        # Ask for the default branch by name: a shallow copy follows one branch,
        # so a default branch renamed on GitHub would otherwise never arrive.
        branch = default_branch(folder, environment)
        git(["remote", "set-branches", "origin", branch], cwd=folder, environment=environment)
        git(["fetch", "--depth", "1", "--prune", "origin"], cwd=folder, environment=environment)
        git(["remote", "set-head", "origin", branch], cwd=folder, environment=environment)
    else:
        if folder.exists() and any(folder.iterdir()):
            raise RefreshError(
                f"{folder} already holds files that are not a copy of the repository. "
                "Move them away, then run again."
            )
        folder.parent.mkdir(parents=True, exist_ok=True)
        git(["clone", "--depth", "1", "--", repository, str(folder)], cwd=None, environment=environment)
    head = git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], cwd=folder,
               environment=environment, check=False)
    if not head.startswith("origin/"):
        raise RefreshError("The repository has no default branch yet. Push a first commit to it, then run again.")
    branch = head[len("origin/"):]
    # Metronome's copy only: whatever an earlier run left behind is discarded.
    git(["checkout", "--force", "-B", branch, head], cwd=folder, environment=environment)
    git(["reset", "--hard", head], cwd=folder, environment=environment)
    git(["clean", "-fd"], cwd=folder, environment=environment)
    return git(["rev-parse", "HEAD"], cwd=folder, environment=environment, check=False)


def with_commit_identity(folder: Path, environment: dict) -> dict:
    """Give the script's commits an author when the account has none configured."""
    if git(["config", "user.name"], cwd=folder, environment=environment, check=False):
        return environment
    environment = dict(environment)
    for role in ("AUTHOR", "COMMITTER"):
        environment.setdefault(f"GIT_{role}_NAME", "Metronome")
        environment.setdefault(f"GIT_{role}_EMAIL", "metronome@localhost")
    return environment


def _is_copy_under(folder: Path, local_root: Path) -> bool:
    """Whether ``folder`` is a repository copy sitting directly inside ``local_root``."""
    try:
        return (folder.resolve().parent == local_root.resolve() and folder.resolve() != local_root.resolve()
                and (folder / ".git").exists() and not folder.is_symlink())
    except OSError:
        return False


def _writable_then_retry(function, path, _error):
    # Git marks its object files read-only, which Windows refuses to delete.
    os.chmod(path, stat.S_IWRITE)
    function(path)


def delete_copy(folder: Path, local_root: Path) -> bool:
    """Remove the copy this runner made; never anything outside the local folder."""
    if not _is_copy_under(folder, local_root):
        say(f"Kept {folder}: it is not a repository copy directly inside {local_root}, so Metronome did not delete it.")
        return False
    try:
        shutil.rmtree(folder, onerror=_writable_then_retry)
    except OSError as exc:
        say(f"Kept {folder}: it could not be deleted ({exc.__class__.__name__}). The next run resets it.")
        return False
    say(f"Deleted the local copy at {folder}.")
    return True


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--repository", required=True)
    parser.add_argument("--folder", required=True)
    parser.add_argument("--script", required=True)
    parser.add_argument("--report", required=True)
    # Set when Settings names a local folder for the copies; --delete-after needs it.
    parser.add_argument("--local-root")
    parser.add_argument("--delete-after", action="store_true")
    options = parser.parse_args(argv)
    folder = Path(options.folder)
    local_root = Path(options.local_root) if options.local_root else None
    # Only a copy this run itself brought up to date may be deleted: a folder
    # that was refused (another repository, someone's files) is never touched.
    pulled: list[Path] = []
    code = run(options, folder, local_root, pulled)
    if local_root is not None and pulled:
        if options.delete_after:
            delete_copy(folder, local_root)
        elif (folder / ".git").exists():
            say(f"Kept the local copy at {folder} for the next run.")
    return code


def run(options, folder: Path, local_root: Path | None, pulled: list[Path]) -> int:
    script_name = Path(options.script).name

    started = time.monotonic()
    stage(options.report, "Pull repository", "started")
    try:
        environment = git_environment(options.repository, dict(os.environ))
        if local_root is not None and folder.resolve().parent != local_root.resolve():
            raise RefreshError(f"{folder} is not directly inside the local folder {local_root}.")
        say(f"Using local copy at {folder}")
        commit = pull(options.repository, folder, environment, shared=local_root is not None)
        pulled.append(folder)
        script = folder / script_name
        if script_name != options.script or not script.is_file():
            raise RefreshError(
                f"The repository has no {options.script} in its top folder. Add it to the default branch, "
                "or change the script name in Metronome's Settings > Flows > HTML reports."
            )
    except (RefreshError, OSError) as exc:
        stage(options.report, "Pull repository", "failed", started)
        print(f"Metronome could not prepare the repository: {exc} Nothing was run.", file=sys.stderr, flush=True)
        return PULL_FAILED
    stage(options.report, "Pull repository", "succeeded", started)

    checksum = hashlib.sha256(script.read_bytes()).hexdigest()
    say(f"Running {script_name} at commit {commit[:12]} (SHA-256 {checksum}).")
    name = f"Run {script_name}"
    started = time.monotonic()
    stage(options.report, name, "started")
    try:
        code = subprocess.run(
            [sys.executable, str(script)], cwd=folder, stdin=subprocess.DEVNULL,
            env=with_commit_identity(folder, environment),
        ).returncode
    except OSError as exc:
        stage(options.report, name, "failed", started)
        print(f"Metronome could not start {script_name}: {exc}", file=sys.stderr, flush=True)
        return PULL_FAILED
    stage(options.report, name, "succeeded" if code == 0 else "failed", started)
    return code


if __name__ == "__main__":
    sys.exit(main())
