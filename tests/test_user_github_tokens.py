"""Per-person GitHub tokens: saved from Users, handed to the owner's scripts, described at /llms.txt.

Synthetic only: a temporary settings file and database, scripts run with the
test interpreter. No GitHub server is contacted and every token is fictional.
"""
import hashlib
import json
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import config, database, flow_python, flow_worker, github_tokens, main, user_identity
from app.flow_script_live import LiveObserver
from test_flows import flow_db  # noqa: F401  (fixture)

COLLEAGUE = ("203.0.113.9", 50000)
SETTING = "DG_USER_GITHUB_TOKEN_{}"
TOKEN = "ghe_fictionalTokenForMaya0001"


@pytest.fixture
def settings_file(flow_db, tmp_path, monkeypatch):  # noqa: F811
    monkeypatch.setattr(user_identity, "resolve_hostname", lambda ip: None)
    user_identity.clear_cache()
    path = tmp_path / ".env"
    path.write_text("# Metronome settings\r\nDG_UPLOAD_PGUSER=loader\r\n", encoding="utf-8")
    monkeypatch.setattr(config, "ENV_FILE", path)
    return path


def host():
    return TestClient(main.app)


def contents(path):
    return path.read_bytes().decode("utf-8")


def person(client, **values):
    response = client.post("/api/people", json={"name": "Maya", "role": "BI", **values})
    assert response.status_code == 201, response.text
    return response.json()


def signed_in(person_id, key, address=COLLEAGUE):
    browser = TestClient(main.app, client=address, headers={"X-Client-Key": key})
    assert browser.post("/api/register", json={"person_id": person_id}).status_code == 200
    return browser


def test_token_is_saved_in_the_settings_file_and_never_returned(settings_file):
    client = host()
    maya = person(client)  # No SQL username: a token does not need one.
    assert maya["github_token_set"] is False
    saved = client.put(f"/api/people/{maya['id']}/github-token", json={"token": f"  {TOKEN}\n"})
    assert saved.status_code == 200 and saved.json()["github_token_set"] is True
    # The spaces and line break a paste brings along are not part of the token.
    assert contents(settings_file) == (
        f'# Metronome settings\r\nDG_UPLOAD_PGUSER=loader\r\n{SETTING.format(maya["id"])}="{TOKEN}"\r\n')
    for response in (saved, client.get("/api/people"), client.get("/llms.txt"),
                     client.patch(f"/api/people/{maya['id']}", json={"role": "BI"})):
        assert TOKEN not in response.text
    with database.get_db() as db:
        events = [dict(row) for row in db.execute("SELECT action, detail FROM event_log WHERE entity_type='person'")]
    assert {"action": "github_token_set", "detail": None} in events
    assert TOKEN not in json.dumps(events)

    cleared = client.delete(f"/api/people/{maya['id']}/github-token")
    assert cleared.json()["github_token_set"] is False
    assert contents(settings_file) == "# Metronome settings\r\nDG_UPLOAD_PGUSER=loader\r\n"


def test_token_must_be_one_word_and_the_person_must_exist(settings_file):
    client = host()
    maya = person(client)
    for bad in ["two words", "two\nlines", "tab\tinside", "   ", "", "x" * 1025]:
        refused = client.put(f"/api/people/{maya['id']}/github-token", json={"token": bad})
        assert refused.status_code == 422, bad
    assert client.put("/api/people/999/github-token", json={"token": TOKEN}).status_code == 404
    assert client.delete("/api/people/999/github-token").status_code == 404
    assert "GITHUB" not in contents(settings_file)


def test_people_change_only_their_own_token(settings_file):
    client = host()
    maya = person(client)
    omar = person(client, name="Omar")
    browser = signed_in(maya["id"], "maya-browser")
    saved = browser.put(f"/api/people/{maya['id']}/github-token", json={"token": TOKEN})
    assert saved.status_code == 200 and saved.json()["github_token_set"] is True
    with database.get_db() as db:
        actor = db.execute("SELECT actor FROM event_log WHERE action='github_token_set'").fetchone()["actor"]
    assert actor == "Maya"
    for method, body in (("put", {"token": "guess"}), ("delete", None)):
        response = getattr(browser, method)(
            f"/api/people/{omar['id']}/github-token", **({"json": body} if body else {}))
        assert response.status_code == 403 and "host PC" in response.json()["detail"]
    stranger = TestClient(main.app, client=("203.0.113.77", 50000))
    assert stranger.put(f"/api/people/{maya['id']}/github-token", json={"token": "guess"}).status_code == 403
    assert "guess" not in contents(settings_file)
    assert browser.delete(f"/api/people/{maya['id']}/github-token").json()["github_token_set"] is False


def test_token_survives_profile_changes_and_goes_with_the_person(settings_file):
    client = host()
    maya = person(client, sql_username="maya_sql")
    client.put(f"/api/people/{maya['id']}/github-token", json={"token": TOKEN})
    client.put(f"/api/people/{maya['id']}/sql-password", json={"password": "sql secret"})
    # A new SQL username clears the SQL password, which belonged to the old one; the token is unrelated.
    changed = client.patch(f"/api/people/{maya['id']}", json={"sql_username": "maya_reporting"})
    assert changed.json()["sql_password_set"] is False and changed.json()["github_token_set"] is True
    assert client.delete(f"/api/people/{maya['id']}").status_code == 200
    assert contents(settings_file) == "# Metronome settings\r\nDG_UPLOAD_PGUSER=loader\r\n"


def test_without_a_settings_file_a_token_is_refused_not_lost(settings_file, monkeypatch):
    client = host()
    maya = person(client)
    monkeypatch.setattr(config, "ENV_FILE", None)
    refused = client.put(f"/api/people/{maya['id']}/github-token", json={"token": TOKEN})
    assert refused.status_code == 409 and "settings file" in refused.json()["detail"]
    monkeypatch.setattr(config, "ENV_FILE", settings_file.parent / "missing.env")
    refused = client.put(f"/api/people/{maya['id']}/github-token", json={"token": TOKEN})
    assert refused.status_code == 409 and "does not exist" in refused.json()["detail"]


# --- What a script is handed ------------------------------------------------

def test_a_step_gets_its_owners_token_and_nobody_elses():
    base = {"PATH": "/bin", SETTING.format(7): "maya-token", SETTING.format(8): "omar-token",
            "METRONOME_GITHUB_TOKEN": "left over", "METRONOME_FLOW_OWNER_ID": "8"}
    owned = flow_python.run_environment(base, flow_python.run_variables(
        flow_name="Sync", run_id=1, step=1, steps=1, owner_id=7))
    assert owned["METRONOME_GITHUB_TOKEN"] == "maya-token" and owned["METRONOME_FLOW_OWNER_ID"] == "7"
    assert not [name for name in owned if name.startswith("DG_USER_GITHUB_TOKEN_")]
    assert "omar-token" not in owned.values() and owned["PATH"] == "/bin"

    # Unassigned, or an owner who saved nothing: no variable, never another person's token.
    for owner_id in (None, 9):
        without = flow_python.run_environment(base, flow_python.run_variables(
            flow_name="Sync", run_id=1, step=1, steps=1, owner_id=owner_id))
        assert "METRONOME_GITHUB_TOKEN" not in without
        assert not {"maya-token", "omar-token", "left over"} & set(without.values())
        assert without.get("METRONOME_FLOW_OWNER_ID") == (None if owner_id is None else "9")

    step = flow_python.step_environment(
        base, input_path=None, output_path="out.csv", results_dir="steps", step=1, steps=1,
        output_format="csv", flow_name="Sync", run_id=1, owner_id=8)
    assert step["METRONOME_GITHUB_TOKEN"] == "omar-token"
    assert not [name for name in step if name.startswith("DG_USER_GITHUB_TOKEN_")]
    # A request that reaches the desktop launcher names the owner, not the token.
    assert "maya-token" not in json.dumps(flow_python.run_variables(
        flow_name="Sync", run_id=1, step=1, steps=1, owner_id=7))


# The token is reported as a hash: printed as it is, it would be masked before any test could read it.
SHOW = (
    "import hashlib, json, os\n"
    "token = os.environ.get('METRONOME_GITHUB_TOKEN')\n"
    "print(json.dumps({'token': token and hashlib.sha256(token.encode()).hexdigest(),\n"
    "    'others': sorted(k for k in os.environ if k.startswith('DG_USER_GITHUB_TOKEN_'))}))\n"
)


def _run_job(script, owner_id):
    return {"flow": {"name": "Repo sync", "owner_person_id": owner_id}, "python_source": {
        "enabled": True, "mode": "run", "scripts": [str(script)], "arguments": [], "values": [],
        "interpreter": sys.executable, "timeout_seconds": 60,
    }}


def test_worker_reads_the_owners_token_at_run_time_and_masks_it(settings_file, tmp_path, monkeypatch):
    client = host()
    maya = person(client)
    omar = person(client, name="Omar")
    client.put(f"/api/people/{omar['id']}/github-token", json={"token": "ghe_fictionalTokenForOmar0002"})
    # This worker started before Maya saved anything, and still holds a stale value.
    monkeypatch.setenv(SETTING.format(maya["id"]), "stale-token-from-startup")
    monkeypatch.setattr(flow_worker, "_REDACTED_SECRETS", set())
    script = tmp_path / "show.py"
    script.write_text(SHOW, encoding="utf-8")

    def run(owner_id):
        events = []
        flow_worker.execute_python_run_job(
            _run_job(script, owner_id), lambda status, detail: events.append(detail), run_id=5)
        return json.loads(next(item for item in events if item["stage"] == "python_step_complete")["stdout"])

    assert run(maya["id"]) == {"token": None, "others": []}  # Nothing saved: the stale value is not used.
    client.put(f"/api/people/{maya['id']}/github-token", json={"token": TOKEN})
    assert run(maya["id"]) == {"token": hashlib.sha256(TOKEN.encode()).hexdigest(), "others": []}  # No worker restart.
    assert run(None) == {"token": None, "others": []}
    client.delete(f"/api/people/{maya['id']}/github-token")
    assert run(maya["id"]) == {"token": None, "others": []}

    # A script that prints the token anyway: the live log and worker reports mask it.
    client.put(f"/api/people/{maya['id']}/github-token", json={"token": TOKEN})
    job = _run_job(script, maya["id"])
    observer = LiveObserver(lambda payload: None, lambda *args: None,
                            environment=flow_worker._script_environment(job))
    assert observer._redact(f"token is {TOKEN}") == "token is [redacted]"
    assert flow_worker._redact_secrets(f"failed: {TOKEN}") == "failed: [redacted]"


PRINTS = (
    "import os, sys\n"
    "token = os.environ['METRONOME_GITHUB_TOKEN']\n"
    "print('token is', token, flush=True)\n"
    "sys.stderr.write('could not sign in with ' + token + '\\n')\n"
    "sys.exit(int(os.environ.get('EXIT', '0')))\n"
)


def test_a_script_that_prints_its_token_leaves_it_in_no_record(settings_file, tmp_path, monkeypatch):
    """Masked where the output is first read, so a record needs no later redaction.

    The generated run_flow.py writes progress events to a log without the
    worker's reporting step; they must already be clean.
    """
    client = host()
    maya = person(client)
    client.put(f"/api/people/{maya['id']}/github-token", json={"token": TOKEN})
    monkeypatch.setattr(flow_worker, "_redact_secrets", lambda value: value)  # No help from the reporting step.
    script = tmp_path / "prints.py"
    script.write_text(PRINTS, encoding="utf-8")
    events, lines = [], []
    flow_worker.execute_python_run_job(
        _run_job(script, maya["id"]), lambda status, detail: events.append(detail), run_id=7,
        live_observer=None)
    assert TOKEN not in json.dumps(events) and "token is [redacted]" in json.dumps(events)

    monkeypatch.setenv("EXIT", "3")
    with pytest.raises(Exception) as failure:
        flow_worker.execute_python_run_job(
            _run_job(script, maya["id"]), lambda status, detail: events.append(detail), run_id=8)
    assert TOKEN not in str(failure.value) and TOKEN not in json.dumps(events)
    assert "[redacted]" in str(failure.value)


def test_the_desktop_launcher_masks_a_token_cut_in_two_by_a_read():
    from app import flow_desktop_host

    class Pipe:
        def __init__(self, chunks):
            self.chunks = list(chunks)

        def read(self, _size):
            return self.chunks.pop(0) if self.chunks else b""

        def close(self):
            pass

    import io
    secret = b"maya-fictional-token"
    for chunks in ([b"a maya-fic", b"tional-token b\n"], [b"maya-", b"fictional-", b"token"],
                   [b"x maya-fictional-token y maya-fictional-token"], [b"ends with maya-fic"], [b"plain\n"]):
        target = io.BytesIO()
        flow_desktop_host._relay(Pipe(chunks), target, secret)
        assert target.getvalue() == b"".join(chunks).replace(secret, b"[redacted]"), chunks
    # Output that cannot be the start of the token is passed on at once, not held for the next read.
    assert flow_desktop_host._held_back(b"line done\n", secret) == 0
    assert flow_desktop_host._held_back(b"so far maya-", secret) == 5
    target = io.BytesIO()
    flow_desktop_host._relay(Pipe([b"unchanged"]), target)
    assert target.getvalue() == b"unchanged"


def test_file_producing_scripts_get_the_owners_token_too(settings_file, tmp_path):
    client = host()
    maya = person(client)
    client.put(f"/api/people/{maya['id']}/github-token", json={"token": TOKEN})
    script = tmp_path / "fetch.py"
    script.write_text(
        "import os, sys\n"
        "with open(sys.argv[sys.argv.index('--output') + 1], 'w') as handle:\n"
        "    handle.write('Token,Others\\n%s,%d\\n' % (os.environ.get('METRONOME_GITHUB_TOKEN'),\n"
        "        sum(k.startswith('DG_USER_GITHUB_TOKEN_') for k in os.environ)))\n", encoding="utf-8")
    final = tmp_path / "final.csv"
    steps = tmp_path / "steps"
    steps.mkdir()
    job = {"flow": {"name": "Repo export", "owner_person_id": maya["id"]}}
    flow_python.run_scripts(
        [script], [final], steps, environment=flow_worker._script_environment(job),
        owner_id=flow_worker._flow_owner_id(job), flow_name="Repo export", run_id=6, output_format="csv")
    assert final.read_text() == f"Token,Others\n{TOKEN},0\n"


def test_job_names_the_flow_owner(settings_file, tmp_path):
    from app.routers import flows
    from test_flow_python import _python_flow
    client = host()
    maya = person(client)
    script = tmp_path / "scripts" / "sync.py"
    script.parent.mkdir()
    script.write_text("print('ok')\n", encoding="utf-8")
    from test_flows import _request
    created = flows.create_flow(_python_flow([script], owner_person_id=maya["id"], python_run_mode="run"), _request())
    with database.get_db() as db:
        job = flows._build_job(db, created["id"])
    assert job["flow"]["owner_person_id"] == maya["id"]
    assert flow_worker._flow_owner_id(job) == maya["id"]
    assert flow_worker._flow_owner_id({"flow": {"name": "Old queued job"}}) is None


# --- The page a coding assistant is sent to ---------------------------------

def test_the_address_leads_an_assistant_to_the_guide(settings_file):
    page = host().get("/")
    assert page.status_code == 200
    head = page.text[:page.text.index("<html")]
    assert "/llms.txt" in head and "METRONOME_GITHUB_TOKEN" in head
    assert '<link rel="help" type="text/markdown" href="/llms.txt"' in page.text
    assert '<noscript><p>Metronome needs JavaScript. Coding assistants: read <a href="/llms.txt">' in page.text
    guide = host().get("/llms.txt")
    assert guide.status_code == 200 and guide.headers["content-type"].startswith("text/markdown")
    assert 'os.environ["METRONOME_GITHUB_TOKEN"]' in guide.text
    assert "http://testserver/#users" in guide.text and "/api/people" in guide.text
    assert "<html" not in guide.text


def test_guide_says_whose_token_applies_from_this_computer(settings_file):
    client = host()
    maya = person(client)
    stranger = TestClient(main.app, client=("203.0.113.77", 50000))
    assert "has not chosen a person" in stranger.get("/llms.txt").text

    # An assistant fetches with curl: no browser key, same computer (IP address).
    signed_in(maya["id"], "maya-browser")
    assistant = TestClient(main.app, client=COLLEAGUE)
    text = assistant.get("/llms.txt").text
    assert f"signed in as Maya (person id {maya['id']})" in text
    assert "have not saved a GitHub token yet" in text and "Do not ask them to paste the token" in text

    client.put(f"/api/people/{maya['id']}/github-token", json={"token": TOKEN})
    text = assistant.get("/llms.txt").text
    assert "Their GitHub token is saved" in text and "have not saved" not in text
    assert TOKEN not in text
    assert github_tokens.saved_ids() == {maya["id"]}
