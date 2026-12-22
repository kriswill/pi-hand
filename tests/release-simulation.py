"""Run the real release CLI against a closed, disposable command path. No network."""

import base64, hashlib, json, os, shutil, subprocess, sys, tarfile, tempfile, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SHA, TAG = "a" * 40, "b" * 40
VERSION = "1.2.3"
REPO = "kriswill/pi-hand"
URL = "https://github.com/" + REPO
REF = "refs/tags/v" + VERSION
META = {"name": "@kriswill/pi-hand", "version": VERSION, "private": True}
REPO_OBJ = {"full_name": REPO}


def encode(data):
    return base64.b64encode(json.dumps(data).encode()).decode()


def fixture(home):
    package = home / "package"
    package.mkdir()
    manifest = dict(
        META,
        private=False,
        license="MIT",
        repository={"url": "git+" + URL + ".git"},
        pi={
            "image": f"https://raw.githubusercontent.com/{REPO}/v{VERSION}/media/demo.gif"
        },
    )
    (package / "package.json").write_text(json.dumps(manifest))
    for name in ["LICENSE.md", "THIRD_PARTY_NOTICES.md"]:
        (package / name).write_text("notice")
    with tarfile.open(home / "pi-hand.tgz", "w:gz") as tar:
        tar.add(package, arcname="package")
    with zipfile.ZipFile(home / "npm.zip", "w") as z:
        z.write(home / "pi-hand.tgz", "pi-hand.tgz")
    with zipfile.ZipFile(home / "windows.zip", "w") as z:
        z.writestr("pi-hand-windows.zip", b"windows")
        z.writestr(
            "pi-hand-windows.zip.sha256",
            hashlib.sha256(b"windows").hexdigest() + "  pi-hand-windows.zip\n",
        )
    (home / "notes").write_text("Guide /v1.2.3/ --ignore-scripts pi-hand --self-test")
    (home / "state").write_text('{"writes": [], "assets": {}}')


def simulate(tool, args):
    h = Path(os.environ["FIXTURE"])
    db = h / "state"
    s = json.loads(db.read_text())
    p = args[-1]

    def effect(label):
        s["writes"].append(label)
        db.write_text(json.dumps(s))
        if os.environ.get("INTERRUPT") == label:
            sys.exit(81)

    if tool == "git":
        if args[0] == "ls-remote":
            value = {
                "refs/heads/main": SHA if s.get("merged") else "c" * 40,
                "refs/heads/release/1.2.3": s.get("branch"),
                REF: s.get("remote"),
                REF + "^{}": SHA if s.get("remote") else None,
            }.get(p)
            if value:
                print(value + "\t" + p)
        elif args[0] in ["verify-tag", "merge-base"]:
            pass
        elif args[0] == "tag" and args[1] == "--list":
            print(s.get("local", ""))
        elif args[:2] == ["tag", "-s"]:
            assert SHA in args and not s.get("local")
            s["local"] = "v" + VERSION
            effect("sign")
        elif args[0] == "rev-parse":
            print("c" * 40 if p == "HEAD^" else TAG if p in [REF, "HEAD"] else SHA)
        elif args[0] == "status":
            pass
        elif args[0] == "branch":
            print("release/" + VERSION)
        elif args[0] == "verify-commit":
            pass
        elif args[0] == "diff":
            print(
                "docs/CHANGELOG.md\ndocs/EXTENSION.md\ndocs/RELEASE.md\ndocs/SPEC.md\npackage.json"
            )
        elif args[0] == "push" and "refs/heads/" in p:
            assert not s.get("branch") and p == TAG + ":refs/heads/release/" + VERSION
            s["branch"] = TAG
            effect("branch")
        elif args[0] == "push":
            assert (
                p == TAG + ":" + REF
                and not s.get("remote")
                and s.get("gate") == "v" + VERSION
            )
            s["remote"] = TAG
            effect("push")
        elif args[0] == "show":
            print("notice")
        elif args[:2] == ["worktree", "add"]:
            checkout = Path(args[-2])
            (checkout / "scripts").mkdir(parents=True)
            (checkout / "scripts/package.sh").write_text(
                "mkdir dist; cd dist; echo source >pi-hand-1.2.3.tgz; sha256sum pi-hand-1.2.3.tgz >pi-hand-1.2.3.tgz.sha256"
            )
        elif args[:2] == ["worktree", "remove"]:
            pass
        else:
            raise ValueError(args)
        return
    if tool == "curl":
        dist = {
            "integrity": "sha512-"
            + base64.b64encode(
                hashlib.sha512((h / "pi-hand.tgz").read_bytes()).digest()
            ).decode(),
            "tarball": f"https://registry.npmjs.org/@kriswill/pi-hand/-/pi-hand-{VERSION}.tgz",
            "attestations": {
                "url": f"https://registry.npmjs.org/-/npm/v1/attestations/@kriswill%2fpi-hand@{VERSION}",
                "provenance": {"predicateType": "https://slsa.dev/provenance/v1"},
            },
        }
        data = {
            "name": META["name"],
            "dist-tags": {"latest": VERSION if s.get("published") else "1.2.2"},
            "versions": {VERSION: {"dist": dist}} if s.get("published") else {},
        }
        if p.endswith(".tgz"):
            shutil.copy(h / "pi-hand.tgz", args[-2])
            return
        if "attestations" in p:
            subject = {
                "name": "pkg:npm/%40kriswill/pi-hand@" + VERSION,
                "digest": {
                    "sha512": hashlib.sha512(
                        (h / "pi-hand.tgz").read_bytes()
                    ).hexdigest()
                },
            }
            definition = {
                "externalParameters": {
                    "workflow": {
                        "ref": REF,
                        "repository": URL,
                        "path": ".github/workflows/release.yml",
                    }
                },
                "resolvedDependencies": [
                    {"uri": "git+" + URL + "@" + REF, "digest": {"gitCommit": SHA}}
                ],
            }
            payload = encode(
                {"subject": [subject], "predicate": {"buildDefinition": definition}}
            )
            data = {
                "attestations": [
                    {
                        "predicateType": "https://slsa.dev/provenance/v1",
                        "bundle": {"dsseEnvelope": {"payload": payload}},
                    }
                ]
            }
        if "-o" in args:
            Path(args[-2]).write_text(json.dumps(data))
        else:
            print(json.dumps(data))
        return
    assert tool == "gh"
    if args[:2] == ["pr", "create"]:
        assert s.get("branch") == TAG and not s.get("pr")
        s["pr"] = True
        effect("pr")
        print(URL + "/pull/57")
        return
    if args[:2] == ["workflow", "run"]:
        s["validated"] = True
        effect("dispatch")
        print(URL + "/actions/runs/72")
        return
    if args[:3] == ["api", "--method", "POST"]:
        assert not s.get("gate") and p == "value=v" + VERSION
        s["gate"] = "v" + VERSION
        effect("reserve")
        return
    if args[:2] == ["variable", "delete"]:
        assert s.pop("gate") == "v" + VERSION
        effect("cleanup")
        return
    if args[:2] == ["release", "create"]:
        assert "--draft" in args and "--verify-tag" in args and not s.get("draft")
        s["draft"] = True
        effect("draft")
        return
    if args[:2] == ["release", "upload"]:
        file = Path(p)
        assert file.name not in s["assets"] and "--clobber" not in args
        s["assets"][file.name] = (
            "sha256:" + hashlib.sha256(file.read_bytes()).hexdigest()
        )
        effect("asset" + str(len(s["assets"])))
        return
    if args[:2] == ["release", "edit"]:
        assert s["draft"] and len(s["assets"]) == 6 and "--draft=false" in args
        s["draft"] = False
        effect("page")
        return
    assert args[0] == "api"
    common = {
        "head_sha": SHA,
        "status": "completed",
        "conclusion": "success",
        "repository": REPO_OBJ,
        "head_repository": REPO_OBJ,
    }
    if os.environ.get("INTERRUPT") == "outage":
        sys.exit(87)
    if "/contents/package.json" in p:
        data = {
            "content": encode(META if s.get("merged") else dict(META, version="1.2.2"))
        }
    elif "/actions/variables" in p:
        data = {"variables": [{"name": "NPM_PUBLISH_ENABLED", "value": "true"}]}
        if s.get("gate"):
            data["variables"].append({"name": "NPM_JS_TAG", "value": s["gate"]})
    elif "/pulls?" in p:
        data = (
            [
                {
                    "number": 57,
                    "head": {"repo": REPO_OBJ, "sha": TAG},
                    "state": "closed" if s.get("merged") else "open",
                    "merged_at": "today" if s.get("merged") else None,
                    "merge_commit_sha": SHA,
                }
            ]
            if s.get("pr")
            else []
        )
    elif "/releases/latest" in p:
        data = {"tag_name": "v" + VERSION}
    elif "/releases?" in p:
        data = (
            []
            if "draft" not in s
            else [
                {
                    "tag_name": "v" + VERSION,
                    "name": VERSION,
                    "draft": s["draft"],
                    "prerelease": False,
                    "body": (h / "notes").read_text(),
                    "assets": [
                        {"name": n, "digest": d} for n, d in s["assets"].items()
                    ],
                }
            ]
        )
    elif "/workflows/ci.yml/" in p:
        data = {
            "workflow_runs": [dict(common, id=71, head_branch="main", event="push")]
        }
    elif "/workflows/release.yml/" in p:
        manual = "event=workflow_dispatch" in p
        ok = s.get("validated" if manual else "remote")
        if manual and os.environ.get("INTERRUPT") == "delayed":
            ok = False
        data = {
            "workflow_runs": (
                [
                    dict(
                        common,
                        id=72 if manual else 73,
                        head_branch="main" if manual else "v" + VERSION,
                        event="workflow_dispatch" if manual else "push",
                    )
                ]
                if ok
                else []
            )
        }
    elif "/jobs" in p:
        names = (
            ["qualified"]
            if "/71/" in p
            else (
                ["validate"]
                if "/72/" in p
                else ["validate", "Publish v1.2.3 to npm (latest)", "verify"]
            )
        )
        data = {"jobs": [dict(common, id=i + 1, name=n) for i, n in enumerate(names)]}
        if len(names) == 3 and not s.get("published"):
            data["jobs"][1]["status"] = "waiting"
            data["jobs"].pop()
    elif "/artifacts?" in p:
        data = {
            "artifacts": [
                {
                    "id": i + 1,
                    "expired": False,
                    "name": "pi-hand-" + k,
                    "digest": "sha256:"
                    + hashlib.sha256((h / (k + ".zip")).read_bytes()).hexdigest(),
                }
                for i, k in enumerate(["npm", "windows"])
            ]
        }
    elif p.endswith("/zip"):
        sys.stdout.buffer.write(
            (h / ("npm.zip" if "/1/" in p else "windows.zip")).read_bytes()
        )
        return
    else:
        raise ValueError(args)
    print(json.dumps([data] if "--slurp" in args else data))


def rehearse(home):
    fixture(home)
    checkout = home / "checkout"
    checkout.mkdir()
    (checkout / "scripts").symlink_to(ROOT / "scripts")
    (checkout / "package.json").write_text(json.dumps(META))
    bun = shutil.which("bun")
    assert bun
    for tool in ["git", "gh", "curl"]:
        path = home / tool
        path.write_text(
            "#!"
            + sys.executable
            + "\nimport runpy,sys\ntool=sys.argv[0]\nrunpy.run_path("
            + repr(str(Path(__file__).resolve()))
            + ',init_globals={"tool":tool},run_name="fixture")\n'
        )
        path.chmod(0o700)
    for tool in [
        "bash",
        "jq",
        "tar",
        "gzip",
        "python3",
        "mkdir",
        "sha256sum",
        "mktemp",
        "rm",
        "node",
        "sleep",
    ]:
        path = shutil.which(tool)
        assert path, tool
        (home / tool).symlink_to(path)
    state = home / "state"

    def read():
        return json.loads(state.read_text())

    def cli(cmd, at="", fail=False, apply=True):
        args = [bun, "--no-env-file", "scripts/release/cli.ts", cmd, VERSION, "--json"]
        if cmd not in ["status", "recover", "audit"]:
            args += [
                "--expect",
                TAG if cmd == "pr" else SHA,
                "--file",
                str(home / "notes"),
            ]
            if apply:
                args += ["--apply"]
        result = subprocess.run(
            args,
            cwd=checkout,
            env={
                "HOME": str(home),
                "XDG_STATE_HOME": str(home),
                "PATH": str(home),
                "FIXTURE": str(home),
                "INTERRUPT": at,
            },
            text=True,
            capture_output=True,
            timeout=45,
        )
        assert (result.returncode != 0) == fail, (cmd, at, result.stdout, result.stderr)
        return json.loads(result.stdout)

    def crash(cmd, at):
        response = cli(cmd, at, True)
        before = read()["writes"]
        assert before and before[-1] == (
            "dispatch" if at == "delayed" else at
        ), response
        assert cli("recover")["action"] == "reconcile"
        cli(cmd, fail=True)
        assert read()["writes"] == before
        # A synthetic operator confirms the write and retires exactly this fence.
        (home / "pi-hand/releases" / VERSION / "pending.json").rename(
            home / (at + ".json")
        )

    cli("pr", "outage", True)
    assert not read()["writes"]
    crash("pr", "branch")
    receipt = json.loads((home / "branch.json").read_text())
    assert (
        receipt["commit"] == receipt["reviewedHead"] == TAG
        and receipt["base"] == "c" * 40
    )
    events = (
        (home / "pi-hand/releases" / VERSION / "events.jsonl").read_text().splitlines()
    )
    assert json.loads(events[0])["commit"] == TAG
    crash("pr", "pr")
    assert cli("recover")["action"] == "review"
    state.write_text(json.dumps(dict(read(), merged=True)))
    cli("validate", apply=False)
    assert read()["writes"] == ["branch", "pr"]
    crash("validate", "delayed")
    assert (
        "dispatched:72"
        in (home / "pi-hand/releases" / VERSION / "events.jsonl").read_text()
    )
    assert cli("status")["action"] == "tag"
    crash("tag", "push")
    assert cli("status")["action"] == "approval"
    # Model an owner-approved deployment without exposing a publisher to the CLI.
    state.write_text(json.dumps(dict(read(), published=True)))
    crash("draft", "draft")
    for i in range(1, 7):
        crash("draft", "asset" + str(i))
    crash("publish-page", "page")
    assert cli("audit")["result"]["missing"] == []
    crash("cleanup", "cleanup")
    assert cli("recover")["action"] == "audit"
    assert cli("audit")["state"] == "COMPLETE"
    assert read()["writes"] == [
        "branch",
        "pr",
        "dispatch",
        "sign",
        "reserve",
        "push",
        "draft",
    ] + ["asset" + str(i) for i in range(1, 7)] + ["page", "cleanup"]
    print(
        "Offline release: lost replies, restart reconciliation and six partial uploads passed; no duplicate writes."
    )


if __name__ == "fixture":
    simulate(Path(tool).name, sys.argv[1:])
if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as root:
        rehearse(Path(root))
