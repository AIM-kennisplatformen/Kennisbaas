#!/usr/bin/env python3
"""Privileged SSH worker for deploy-with-migrations.mjs. JSON stdout, no secrets.

No daemon or installation is needed. The workstation sends this reviewed source
for each phase. State and backups live outside Dokploy's replaceable checkout.
"""
from __future__ import annotations

import base64
import fcntl
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import time
from typing import Any
from uuid import uuid4

SERVICES = ("typedb", "backend", "hocuspocus", "frontend")
APPLICATIONS = SERVICES[1:]
ROOT = Path("/var/lib/kennisbaas-releases")
BACKUPS = Path("/var/backups/kennisbaas")


def command(*args: str, data: bytes | None = None, timeout: int = 300) -> str:
    result = subprocess.run(args, input=data, capture_output=True, timeout=timeout)
    if result.returncode:
        # Docker errors can include resolved env. Never echo their output.
        raise RuntimeError(f"{args[0]} {args[1] if len(args) > 1 else ''} failed with exit {result.returncode}")
    return result.stdout.decode()


def docker(*args: str, **kwargs: Any) -> str:
    return command("docker", *args, **kwargs)


def inspect_container(identity: str) -> dict[str, Any]:
    return json.loads(docker("inspect", identity))[0]


def write_json(path: Path, value: Any) -> None:
    temporary = path.with_suffix(path.suffix + ".tmp")
    with temporary.open("w") as stream:
        os.chmod(temporary, 0o600)
        json.dump(value, stream, sort_keys=True)
        stream.flush()
        os.fsync(stream.fileno())
    temporary.replace(path)


def checked_name(value: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}", value):
        raise ValueError("Invalid project or release identifier")
    return value


def project_containers(app: str) -> dict[str, Any]:
    ids = docker("ps", "-aq", "--filter", f"label=com.docker.compose.project={app}").split()
    result = {}
    for identity in ids:
        item = inspect_container(identity)
        labels = item["Config"]["Labels"]
        if labels.get("com.docker.compose.oneoff", "false").lower() == "true":
            raise ValueError("A one-off container is present; settle it before releasing")
        service = labels.get("com.docker.compose.service")
        if service not in SERVICES or service in result:
            raise ValueError("Expected exactly one container for each application service")
        result[service] = item
    if set(result) != set(SERVICES):
        raise ValueError("Expected the existing typedb, backend, hocuspocus and frontend containers")
    return result


def volume_at(container: dict[str, Any], destination: str) -> str:
    mounts = [mount for mount in container["Mounts"] if mount["Destination"] == destination]
    if len(mounts) != 1 or mounts[0]["Type"] != "volume":
        raise ValueError(f"A named persistent volume is required at {destination}")
    return mounts[0]["Name"]


def public_routes(containers: dict[str, Any]) -> list[dict[str, str]]:
    routes = {}
    for service, container in containers.items():
        labels = container["Config"].get("Labels", {})
        for name, rule in labels.items():
            if name.startswith("traefik.http.routers.") and name.endswith(".rule"):
                match = re.fullmatch(r"Host\(`([A-Za-z0-9.-]+)`\)", rule)
                if not match:
                    raise ValueError("Only explicit Host-only Traefik routes are supported")
                host = match[1]
                if host in routes and routes[host] != service:
                    raise ValueError("Ambiguous public host routing")
                routes[host] = service
        for bindings in (container["HostConfig"].get("PortBindings") or {}).values():
            for binding in bindings or []:
                if not binding.get("HostIp") or not ipaddress.ip_address(binding["HostIp"]).is_loopback:
                    raise ValueError("A public published port bypasses the maintenance gate; bind it to loopback first")
    if not {"backend", "hocuspocus", "frontend"}.issubset(set(routes.values())):
        raise ValueError("Public frontend, backend and collaboration Host routes are required")
    return [{"url": f"https://{host}", "service": service} for host, service in sorted(routes.items())]


def proxy_directory() -> str:
    proxy = inspect_container("dokploy-traefik")
    mounts = proxy["Mounts"]
    configuration = next((mount["Source"] for mount in mounts if mount["Destination"] == "/etc/traefik/traefik.yml"), None)
    if configuration is None:
        raise ValueError("Cannot identify Traefik's mounted static configuration")
    text = Path(configuration).read_text()
    match = re.search(r"(?m)^  file:\s*\n((?:[ \t]+[^\n]*\n?)+)", text)
    directory = re.search(r"(?m)^    directory:\s*([^\s#]+)", match[1]) if match else None
    if match is None or directory is None or not re.search(r"(?m)^    watch:\s*true\s*$", match[1]):
        raise ValueError("A watched Traefik file provider is required")
    target = directory[1].strip("\"'")
    for mount in mounts:
        destination = mount["Destination"]
        if mount["Type"] == "bind" and (target == destination or target.startswith(destination + "/")):
            return str(Path(mount["Source"]) / os.path.relpath(target, destination))
    raise ValueError("Cannot locate the file provider's host mount")


def inspect_project(config: dict[str, Any]) -> dict[str, Any]:
    app = checked_name(config["appName"])
    containers = project_containers(app)
    running = [item["State"]["Running"] for item in containers.values()]
    if any(running) and not all(running):
        raise ValueError("The application is partially running; reconcile its state before releasing")
    labels = containers["backend"]["Config"]["Labels"]
    directory = Path(labels["com.docker.compose.project.working_dir"])
    if labels["com.docker.compose.project.config_files"] != str(directory / "docker-compose.yml"):
        raise ValueError("Only the base-only Dokploy Compose configuration is supported")
    if containers["typedb"]["Config"]["Image"] != "typedb/typedb:3.12.3":
        raise ValueError("This release runner requires the pinned TypeDB 3.12.3 server")
    network = f"{app}_default"
    if any(network not in item["NetworkSettings"]["Networks"] for item in containers.values()):
        raise ValueError("The private Compose default network is missing")
    return {
        "appName": app, "codeDir": str(directory),
        "commit": command("git", "-C", str(directory), "rev-parse", "HEAD").strip(),
        "state": "running" if all(running) else "stopped", "network": network,
        "volumes": {"typedb": volume_at(containers["typedb"], "/var/lib/typedb/data"),
                    "hocuspocus": volume_at(containers["hocuspocus"], "/app/data")},
        "publicUrls": public_routes(containers), "proxyDir": proxy_directory(),
        "containers": {service: item["Id"] for service, item in containers.items()},
    }


def extract_source(stream: Any, destination: Path) -> None:
    destination.mkdir(mode=0o700)
    with tarfile.open(fileobj=stream, mode="r|") as archive:
        for member in archive:
            path = Path(member.name)
            if path.is_absolute() or ".." in path.parts or not (member.isfile() or member.isdir()):
                raise ValueError("Release archive contains an unsafe path or non-regular entry")
            archive.extract(member, destination, filter="data")


def maintenance_config(urls: list[dict[str, str]], release: str) -> dict[str, Any]:
    routers = {}
    for index, route in enumerate(urls):
        host = route["url"].removeprefix("https://")
        for entrypoint in ("web", "websecure"):
            router: dict[str, Any] = {"rule": f"Host(`{host}`)", "entryPoints": [entrypoint], "priority": 2147482000,
                      "service": "noop@internal", "middlewares": [f"release-{release}-marker", f"release-{release}-deny"]}
            if entrypoint == "websecure":
                router["tls"] = {}
            routers[f"release-{release}-{index}-{entrypoint}"] = router
    return {"http": {"routers": routers, "middlewares": {
        f"release-{release}-marker": {"headers": {"customResponseHeaders": {"X-Kennisbaas-Maintenance": release}}},
        f"release-{release}-deny": {"ipAllowList": {"sourceRange": ["127.0.0.1/32", "::1/128"]}},
    }}}


def check_journal(connection: sqlite3.Connection, inventory: dict[str, Any]) -> None:
    active = {(kb["kb_id"], kb["checkpoint"]["data_epoch"]): kb for kb in inventory["knowledgebases"]}
    seen = set()
    for kb_id, epoch, slug, accepted, applied in connection.execute(
        "SELECT kb_id,data_epoch,slug,accepted_sequence,applied_sequence FROM streams"
    ):
        if accepted != applied:
            raise ValueError(f"Unapplied journal tail remains for {slug}; do not migrate or roll back")
        seen.add((kb_id, epoch))
        current = active.get((kb_id, epoch))
        if current and (current["slug"] != slug or current["checkpoint"]["applied_sequence"] != accepted):
            raise ValueError("TypeDB checkpoint and collaboration journal disagree")
    if any(kb["checkpoint"]["applied_sequence"] > 0 and identity not in seen for identity, kb in active.items()):
        raise ValueError("A current TypeDB checkpoint has no matching collaboration journal stream")


class Release:
    def __init__(self, config: dict[str, Any]):
        self.config = config
        self.app = checked_name(config["appName"])
        self.release = checked_name(config["releaseId"])
        if not re.fullmatch(r"[0-9a-f]{40}", config["commit"]):
            raise ValueError("A full release commit SHA is required")
        self.parent = ROOT / self.app
        self.root = self.parent / self.release
        self.backup = BACKUPS / self.app / self.release
        self.marker = self.parent / "active.json"
        self.state_path = self.root / "state.json"
        self.state: dict[str, Any] = {}
        if self.state_path.exists():
            self.state = json.loads(self.state_path.read_text())
            if self.state["config"] != config:
                raise ValueError("Release configuration differs from its saved state")

    def save(self, phase: str) -> dict[str, Any]:
        self.state["phase"] = phase
        write_json(self.state_path, self.state)
        return {"phase": phase, "statePath": str(self.state_path), "backupPath": str(self.backup)}

    def require(self, phase: str) -> None:
        if self.state.get("phase") != phase or not self.marker.exists():
            raise ValueError(f"Expected saved phase {phase}; inspect the release state before recovering")
        if json.loads(self.marker.read_text())["releaseId"] != self.release:
            raise ValueError("A different release owns maintenance")

    def prepare(self) -> dict[str, Any]:
        observed = inspect_project(self.config)
        self.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.chmod(self.parent, 0o700)
        self.root.mkdir(mode=0o700)
        with self.marker.open("x") as marker:
            os.chmod(self.marker, 0o600)
            json.dump({"releaseId": self.release, "commit": self.config["commit"]}, marker)
        self.state = {"config": self.config, "original": observed, "leases": []}
        self.save("preparing")
        self.backup.mkdir(parents=True, mode=0o700)
        os.chmod(self.backup.parent, 0o700)
        extract_source(sys.stdin.buffer, self.root / "source")
        source = self.root / "source"
        if not (source / "backend/app/release.py").is_file():
            raise ValueError("The selected commit does not contain the release database helper; commit and push the release tooling first")
        containers = project_containers(self.app)
        write_json(self.root / "original-containers.json", containers)
        directory = Path(observed["codeDir"])
        shutil.copyfile(directory / ".env", self.root / "compose.env")
        os.chmod(self.root / "compose.env", 0o600)
        self.write_backend_env(containers["backend"])
        old_config = json.loads(command("docker", "compose", "-p", self.app, "--env-file", str(directory / ".env"),
                                        "-f", str(directory / "docker-compose.yml"), "config", "--format", "json"))
        write_json(self.root / "original-compose.json", old_config)
        candidate = json.loads(self.compose("config", "--format", "json"))
        self.validate_topology(old_config, candidate)
        self.ensure_backup_space(observed)
        for service in APPLICATIONS:
            docker("tag", containers[service]["Image"], f"kennisbaas-previous/{self.app}-{service}:{self.release}")
        # Only builds: never starts services or loads the local development overlay.
        with (self.root / "build.log").open("wb") as output:
            result = subprocess.run(self.compose_args() + ["build", *APPLICATIONS], stdout=output, stderr=subprocess.STDOUT, timeout=3600)
        if result.returncode:
            raise RuntimeError(f"Image build failed; inspect {self.root / 'build.log'} privately")
        self.state["images"] = {}
        for service in APPLICATIONS:
            image = json.loads(docker("image", "inspect", f"{self.app}-{service}"))[0]["Id"]
            self.state["images"][service] = image
            docker("tag", image, f"kennisbaas-release/{self.app}-{service}:{self.release}")
        return self.save("prepared")

    def write_backend_env(self, backend: dict[str, Any]) -> None:
        lines = backend["Config"]["Env"]
        if any("\n" in line or "\r" in line for line in lines):
            raise ValueError("Multiline container environment values are unsupported")
        path = self.root / "backend.env"
        path.write_text("\n".join(lines) + "\n")
        os.chmod(path, 0o600)

    def compose_args(self) -> list[str]:
        return ["docker", "compose", "-p", self.app, "--env-file", str(self.root / "compose.env"),
                "-f", str(self.root / "source/docker-compose.yml")]

    def compose(self, *args: str) -> str:
        return command(*self.compose_args(), *args)

    @staticmethod
    def validate_topology(before: dict[str, Any], after: dict[str, Any]) -> None:
        if set(after["services"]) != set(SERVICES):
            raise ValueError("Infrastructure/service changes need a separate reviewed release")
        for service in SERVICES:
            for field in ("volumes", "ports"):
                if before["services"][service].get(field, []) != after["services"][service].get(field, []):
                    raise ValueError(f"Changed {service} {field}; this runner does not perform infrastructure migrations")
        if before["services"]["typedb"]["image"] != after["services"]["typedb"]["image"]:
            raise ValueError("TypeDB server upgrades need a separate procedure")
        if before.get("volumes") != after.get("volumes"):
            raise ValueError("Persistent volume definitions changed")
        for service in APPLICATIONS:
            if "image" in after["services"][service] or "build" not in after["services"][service]:
                raise ValueError("Expected locally built application images")

    def ensure_backup_space(self, observed: dict[str, Any]) -> None:
        required = 0
        for volume in observed["volumes"].values():
            mount = json.loads(docker("volume", "inspect", volume))[0]["Mountpoint"]
            required += int(command("du", "-sb", mount).split()[0])
        if shutil.disk_usage(self.backup).free < required * 2 + 2 * 1024 ** 3:
            raise ValueError("Insufficient backup disk space: require twice the data size plus 2 GiB")

    def fence(self) -> dict[str, Any]:
        self.require("prepared")
        original = self.state["original"]
        if inspect_project(self.config) != original:
            raise ValueError("Deployment changed while building; abort before downtime")
        path = Path(original["proxyDir"]) / f"kennisbaas-release-{self.app}.yml"
        if path.exists():
            raise ValueError("A maintenance routing file already exists; inspect it before continuing")
        self.state["gate"] = str(path)
        self.save("fencing")
        write_json(path, maintenance_config(original["publicUrls"], self.release))
        return {**self.save("fenced"), "publicUrls": original["publicUrls"], "marker": self.release}

    def container_health(self, identity: str, timeout: int = 180) -> None:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            state = inspect_container(identity)["State"]
            if not state["Running"]:
                raise ValueError("A required container exited during startup")
            if state.get("Health", {}).get("Status") == "healthy":
                return
            time.sleep(2)
        raise TimeoutError("Container did not become healthy before its deadline")

    def helper(self, action: str, image: str, baseline: Any = None) -> dict[str, Any]:
        helper = str(self.root / "source/backend/app/release.py")
        arguments = ["run", "--rm", "-i", "--network", self.state["original"]["network"],
                     "--env-file", str(self.root / "backend.env"), "-e", "PYTHONPATH=/app",
                     "--mount", f"type=bind,src={helper},dst=/release.py,readonly",
                     "--entrypoint", "/app/.venv/bin/python", image, "/release.py", action]
        result = docker(*arguments, data=json.dumps(baseline).encode() if baseline is not None else b"", timeout=1800)
        return json.loads(result)

    def control(self, path: str, payload: Any = None, *, backend: str | None = None) -> dict[str, Any]:
        # Token stays inside the backend container and never appears in argv.
        code = """import json,sys,urllib.request
from app.config import get_settings
s=get_settings(); path,payload=json.load(sys.stdin)
r=urllib.request.Request(s.hocuspocus_control_url.rstrip('/')+path, data=None if payload is None else json.dumps(payload).encode(), headers={'Authorization':'Bearer '+s.hocuspocus_service_token,'Content-Type':'application/json'})
with urllib.request.urlopen(r,timeout=s.hocuspocus_maintenance_timeout_seconds) as response: print(response.read().decode())
"""
        identity = backend or self.state["original"]["containers"]["backend"]
        return json.loads(docker("exec", "-i", identity, "/app/.venv/bin/python", "-c", code,
                                 data=json.dumps([path, payload]).encode(), timeout=200))

    def stop(self, identity: str, *, clean: bool = False) -> None:
        if inspect_container(identity)["State"]["Running"]:
            docker("stop", "-t", "180", identity, timeout=200)
        state = inspect_container(identity)["State"]
        if state["Running"] or state["OOMKilled"] or state["ExitCode"] == 137 or (clean and state["ExitCode"] != 0):
            raise ValueError("Container shutdown was not clean; preserve storage and inspect its logs")

    def quiesce(self) -> dict[str, Any]:
        self.require("fenced")
        original = self.state["original"]
        ids = original["containers"]
        old = json.loads((self.root / "original-containers.json").read_text())
        if original["state"] == "stopped":
            # First preserve the untouched cold stores before starting recovery.
            self.cold_backups("before-recovery")
            for service in ("typedb", "backend", "hocuspocus"):
                docker("start", ids[service])
                self.container_health(ids[service])
        if self.control("/maintenance").get("leases") != []:
            raise ValueError("Existing maintenance ownership needs explicit reconciliation")
        preliminary = self.helper("inventory", old["backend"]["Image"])
        for kb in preliminary["knowledgebases"]:
            lease = {"kb_id": kb["kb_id"], "slug": kb["slug"], "ownership_id": str(uuid4())}
            self.state["leases"].append(lease)
            self.save("fenced")  # Record the exact owner before the request can land.
            receipt = self.control(f"/maintenance/kb-{kb['slug']}/acquire", {key: lease[key] for key in ("kb_id", "ownership_id")})
            if receipt.get("ownership_id") != lease["ownership_id"]:
                raise ValueError("Maintenance ownership was not confirmed")
        self.stop(ids["frontend"])
        # Graceful API shutdown waits for mutations admitted before the proxy fence.
        # HP's leases have already drained projection; its final shutdown must be clean.
        self.stop(ids["hocuspocus"], clean=True)
        self.stop(ids["backend"])
        baseline = self.helper("inventory", old["backend"]["Image"])
        def identities(value: dict[str, Any]) -> list[tuple[str, str, str, str]]:
            return sorted((kb["kb_id"], kb["slug"], kb["workspace"], kb["database"]) for kb in value["knowledgebases"])
        if identities(baseline) != identities(preliminary):
            raise ValueError("Knowledgebase inventory changed during drain; keep maintenance enabled")
        self.state["inventory"] = baseline
        self.save("drained")
        self.stop(ids["typedb"], clean=True)
        journal_mount = next(mount["Source"] for mount in old["hocuspocus"]["Mounts"] if mount["Destination"] == "/app/data")
        path = Path(journal_mount) / "journal.sqlite"
        with sqlite3.connect(f"file:{path}?mode=ro", uri=True) as connection:
            check_journal(connection, baseline)
        self.cold_backups("drained")
        return self.save("quiesced")

    def cold_backups(self, name: str) -> None:
        ids = self.state["original"]["containers"]
        if any(inspect_container(identity)["State"]["Running"] for identity in ids.values()):
            raise ValueError("Cold backup requires all four application containers stopped")
        self.ensure_backup_space(self.state["original"])
        destination = self.backup / name
        destination.mkdir(mode=0o700)
        checksums = {}
        for service, source in (("typedb", "/var/lib/typedb/data/."), ("hocuspocus", "/app/data/.")):
            archive = destination / f"{service}.tar"
            with archive.open("wb") as output:
                result = subprocess.run(["docker", "cp", f"{ids[service]}:{source}", "-"], stdout=output, stderr=subprocess.PIPE, timeout=1800)
            if result.returncode:
                raise RuntimeError("Cold data backup failed")
            with tarfile.open(archive) as contents:
                if not contents.getmembers():
                    raise ValueError("Cold data backup is empty")
            with archive.open("rb") as stream:
                checksums[archive.name] = hashlib.file_digest(stream, "sha256").hexdigest()
        write_json(destination / "sha256.json", checksums)
        for filename in ("state.json", "original-containers.json", "original-compose.json", "compose.env", "backend.env"):
            shutil.copyfile(self.root / filename, destination / filename)
            os.chmod(destination / filename, 0o600)

    def migrate(self) -> dict[str, Any]:
        self.require("quiesced")
        ids = self.state["original"]["containers"]
        docker("start", ids["typedb"])
        self.container_health(ids["typedb"])
        self.helper("migrate", self.state["images"]["backend"], self.state["inventory"])
        return self.save("migrated")

    def verify(self) -> dict[str, Any]:
        self.require("migrated")
        current = project_containers(self.app)
        original = self.state["original"]
        head = command("git", "-C", original["codeDir"], "rev-parse", "HEAD").strip()
        if head != self.config["commit"]:
            raise ValueError("Dokploy checked out a different release commit")
        for service in SERVICES:
            self.container_health(current[service]["Id"])
        for service in APPLICATIONS:
            if current[service]["Image"] != self.state["images"][service]:
                raise ValueError(f"Dokploy's {service} image differs from the prepared release; keep maintenance enabled")
        if volume_at(current["typedb"], "/var/lib/typedb/data") != original["volumes"]["typedb"] or volume_at(current["hocuspocus"], "/app/data") != original["volumes"]["hocuspocus"]:
            raise ValueError("Persistent volumes changed during deployment")
        self.helper("verify", current["backend"]["Image"], self.state["inventory"])
        self.state["deployedContainers"] = {key: value["Id"] for key, value in current.items()}
        return self.save("verified")

    def reopen(self) -> dict[str, Any]:
        self.require("verified")
        backend = self.state["deployedContainers"]["backend"]
        expected = sorted(self.state["leases"], key=lambda lease: lease["ownership_id"])
        actual = self.control("/maintenance", backend=backend).get("leases")
        if not isinstance(actual, list) or sorted(actual, key=lambda lease: lease["ownership_id"]) != expected:
            raise ValueError("Surviving maintenance owners differ from the recorded leases")
        for lease in expected:
            self.control(f"/maintenance/kb-{lease['slug']}/release", {key: lease[key] for key in ("kb_id", "ownership_id")}, backend=backend)
        # Authorized public-path-equivalent startup reads, with writes still fenced.
        code = """import json,sys,urllib.request
from app.config import get_settings
from app.routers.graph_v2 import ACTIVITY_CAPTURE_FORMAT
s=get_settings()
for kb in json.load(sys.stdin)['knowledgebases']:
 r=urllib.request.Request('http://127.0.0.1:8000/internal/knowledgebases/'+kb['slug']+'/startup-status?activity_capture_format='+str(ACTIVITY_CAPTURE_FORMAT),headers={'Authorization':'Bearer '+s.hocuspocus_service_token})
 with urllib.request.urlopen(r,timeout=120) as response: value=json.load(response)
 if value.get('status')!='ok' or not value.get('has_graph_database'): raise RuntimeError('Startup check failed')
print('{}')
"""
        docker("exec", "-i", backend, "/app/.venv/bin/python", "-c", code,
               data=json.dumps(self.state["inventory"]).encode(), timeout=1800)
        gate = Path(self.state["gate"])
        if json.loads(gate.read_text()) != maintenance_config(self.state["original"]["publicUrls"], self.release):
            raise ValueError("Maintenance routing was changed by another operator")
        gate.unlink()
        result = self.save("complete")
        self.marker.unlink()
        return result

    def hold(self) -> dict[str, Any]:
        """Reassert only this release's gate after an uncertain SSH/API result."""
        if not self.state.get("gate"):
            raise ValueError("No recorded maintenance gate; inspect the stopped release privately")
        if self.marker.exists() and json.loads(self.marker.read_text())["releaseId"] != self.release:
            raise ValueError("Another release owns maintenance")
        gate = Path(self.state["gate"])
        expected = maintenance_config(self.state["original"]["publicUrls"], self.release)
        if gate.exists() and json.loads(gate.read_text()) != expected:
            raise ValueError("Maintenance file belongs to another operator")
        write_json(gate, expected)
        write_json(self.marker, {"releaseId": self.release, "commit": self.config["commit"]})
        if self.state.get("phase") != "held":
            self.state["heldAtPhase"] = self.state.get("phase")
        return self.save("held")

    def status(self) -> dict[str, Any]:
        return {"phase": self.state.get("phase", "unknown"), "statePath": str(self.state_path),
                "backupPath": str(self.backup), "gate": self.state.get("gate"), "leases": self.state.get("leases", [])}


def main() -> None:
    os.umask(0o077)
    action = sys.argv[1]
    config = json.loads(base64.b64decode(sys.argv[2], validate=True))
    if action == "inspect":
        result = inspect_project(config)
    else:
        if action not in {"prepare", "fence", "quiesce", "migrate", "verify", "reopen", "hold", "status"}:
            raise ValueError("Unknown release operation")
        if action == "status":
            result = Release(config).status()
        else:
            # An SSH response can disappear while its operation is still running.
            # A corrective hold must wait, then read the final state, or an
            # overlapping reopen could remove the gate after hold restored it.
            parent = ROOT / checked_name(config["appName"])
            parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            with (parent / "operation.lock").open("a") as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)
                result = getattr(Release(config), action)()
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"Release stopped: {error}. No automatic unfence, rollback or data deletion was attempted.", file=sys.stderr)
        sys.exit(1)
