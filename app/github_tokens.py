"""Per-person GitHub Enterprise tokens, kept in the host PC's settings file (.env).

Each person saves or clears their own (Users > GitHub token); the host PC can
do it for anyone. The API reports whether one is saved, never its value. A
Python-script Flow hands its owner's token to its scripts as
``METRONOME_GITHUB_TOKEN`` (``flow_python.with_owner_github_token``).
"""
from __future__ import annotations

import os
from pathlib import Path

from app import config, env_file
from app.flow_python import GITHUB_TOKEN_VARIABLE, PERSON_GITHUB_TOKEN_PREFIX, github_token_setting

MAX_TOKEN_CHARS = 1024


def saved_ids() -> set[int]:
    """The people whose GitHub token is in the settings file."""
    values = os.environ if config.ENV_FILE is None else env_file.read(config.ENV_FILE)[0]
    return {
        int(name[len(PERSON_GITHUB_TOKEN_PREFIX):]) for name, value in values.items()
        if value and name.startswith(PERSON_GITHUB_TOKEN_PREFIX)
        and name[len(PERSON_GITHUB_TOKEN_PREFIX):].isdigit()
    }


def clean(token: str) -> str:
    """A pasted token without the spaces around it; ValueError when it cannot be one."""
    token = str(token or "").strip()
    if not token:
        raise ValueError("Enter the GitHub token.")
    if len(token) > MAX_TOKEN_CHARS:
        raise ValueError(f"A GitHub token is at most {MAX_TOKEN_CHARS} characters.")
    if not env_file.is_single_line(token) or any(char.isspace() for char in token):
        raise ValueError("A GitHub token cannot contain spaces, line breaks or control characters.")
    return token


def store(person_id: int, token: str | None) -> None:
    """Save one person's GitHub token, or remove it when ``token`` is None."""
    if config.ENV_FILE is None:
        raise RuntimeError("Metronome has no settings file (.env), so it cannot keep GitHub tokens. "
                           "Run setup on the host PC.")
    try:
        # env_file holds its own lock for the whole rewrite, so two people
        # saving at once cannot drop each other's line.
        env_file.write_value(Path(config.ENV_FILE), github_token_setting(person_id), token)
    except FileNotFoundError as exc:
        raise RuntimeError(f"The settings file {config.ENV_FILE} does not exist. Run setup on the host PC.") from exc


def guide(base_url: str, person: dict | None, token_saved: bool,
          script_name: str = "refresh_and_deploy.py") -> str:
    """What a coding assistant needs to use the token in a script, as Markdown.

    Served at ``/llms.txt``. It names where the token is saved and how a
    script reads it; it never contains a token.
    """
    base_url = base_url.rstrip("/")
    if person is None:
        who = ("This computer has not chosen a person in Metronome yet, so Metronome cannot say whose "
               f"token applies. Ask the user to open {base_url}/ and choose their name.")
    elif token_saved:
        who = (f"This computer is signed in as {person['name']} (person id {person['person_id']}). "
               "Their GitHub token is saved, so a Flow they own can use it now.")
    else:
        who = (f"This computer is signed in as {person['name']} (person id {person['person_id']}). "
               f"They have not saved a GitHub token yet: ask them to open {base_url}/#users and "
               "choose GitHub token on their own row. Do not ask them to paste the token into this chat.")
    return f"""# Metronome

Metronome is this team's internal app for monitoring reports and data sources and
running scheduled automations called Flows. A Python-script Flow runs saved
`.py` files on the Metronome computer. This page is for coding assistants.

## GitHub Enterprise token

Each person saves their own GitHub Enterprise token in Metronome:
{base_url}/#users, then **GitHub token** on their own row. Metronome keeps it in
its settings file on the Metronome computer and never returns it to a browser
or through any API.

{who}

### How a script uses it

Read the environment variable `{GITHUB_TOKEN_VARIABLE}`. Metronome sets it for
every script of a Python-script Flow to the token of the person who owns that
Flow.

```python
import os

token = os.environ["{GITHUB_TOKEN_VARIABLE}"]
headers = {{"Authorization": f"Bearer {{token}}", "Accept": "application/vnd.github+json"}}
```

For `git` over HTTPS, pass it per command instead of saving it in a remote URL:

```python
import base64, os, subprocess

basic = base64.b64encode(f"x-access-token:{{os.environ['{GITHUB_TOKEN_VARIABLE}']}}".encode()).decode()
subprocess.run(["git", "-c", f"http.extraheader=Authorization: Basic {{basic}}", "pull"], check=True)
```

### Rules

- Never write the token into a script, a file, a commit, a remote URL or the
  chat, and never print it. Reference `{GITHUB_TOKEN_VARIABLE}` only.
- The variable exists only while Metronome runs the script as a Flow, and only
  when the Flow's owner has saved a token. Let `os.environ[...]` raise when it
  is missing; do not fall back to another credential.
- A script run by hand outside Metronome does not get the variable. To test
  one locally, the user sets `{GITHUB_TOKEN_VARIABLE}` in their own terminal.
- Metronome does not store the GitHub Enterprise address. Take the API base
  URL (for example `https://<github host>/api/v3`) from the user or the script.

## HTML report refresh script

**Flows > HTML Reports** refreshes a static report kept in its own repository.
Metronome pulls the repository as the report's owner, then runs `{script_name}`
from its top folder. That one script does the rest:

1. Read data with the read-only PostgreSQL variables Metronome provides:
   `PGHOST`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`.
2. Rebuild the report's files.
3. `git add -A`, commit if anything changed, `git push`.

- Do not pull and do not handle the token: under Metronome, Git is already
  signed in as the owner for the repository's host.
- Read every credential from `os.environ`; never from a file path or the script.
- Exit `0` only when the refresh worked. Any other exit code fails the run.
- The script must also run by hand from a clone, where the person's own
  variables and Git sign-in apply.
- Write every relation with its schema (`FROM sales.daily_summary`). Metronome
  reads the repository's files for the relations they query and shows them as
  the report's sources in Pipelines. When the SQL is built at run time, print
  one stdout line naming them:
  `METRONOME_SOURCE {{"version":1,"report":"<repository name>","relations":["schema.relation"]}}`

### Checks

- `GET {base_url}/api/people` lists everyone; `github_token_set` says whether
  a person's token is saved. The value is never included.
- `GET {base_url}/api/me` says which person this computer is signed in as.
- The Flow's owner is chosen in the Flow builder. A Flow without an owner
  gets no token.
"""
