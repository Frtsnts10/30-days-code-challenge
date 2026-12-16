"""Background conversion jobs held in memory, with files in a work dir."""
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path

from .engines import EngineError
from .textutil import chunk_text

JOB_TTL = 3600  # seconds a finished job is kept


@dataclass
class Job:
    id: str
    title: str
    engine: object
    status: str = "queued"  # queued | running | done | error
    done_chunks: int = 0
    total_chunks: int = 0
    error: str = ""
    path: Path | None = None
    created: float = field(default_factory=time.time)

    def public(self) -> dict:
        pct = round(100 * self.done_chunks / self.total_chunks) if self.total_chunks else 0
        return {
            "id": self.id, "status": self.status, "progress": pct,
            "chunks": self.total_chunks, "done_chunks": self.done_chunks,
            "error": self.error, "title": self.title,
            "extension": self.engine.extension,
        }


class JobManager:
    def __init__(self, work_dir: Path):
        self.work_dir = Path(work_dir)
        self.work_dir.mkdir(parents=True, exist_ok=True)
        self.jobs: dict[str, Job] = {}
        self.lock = threading.Lock()

    def cleanup(self):
        now = time.time()
        with self.lock:
            old = [j for j in self.jobs.values()
                   if now - j.created > JOB_TTL and j.status in ("done", "error")]
            for j in old:
                if j.path:
                    j.path.unlink(missing_ok=True)
                del self.jobs[j.id]

    def start(self, text: str, title: str, engine, lang: str, slow: bool, sync=False) -> Job:
        self.cleanup()
        job = Job(id=uuid.uuid4().hex, title=title, engine=engine)
        job.total_chunks = len(chunk_text(text))
        with self.lock:
            self.jobs[job.id] = job
        args = (job, text, lang, slow)
        if sync:
            self._run(*args)
        else:
            threading.Thread(target=self._run, args=args, daemon=True).start()
        return job

    def get(self, job_id: str) -> Job | None:
        with self.lock:
            return self.jobs.get(job_id)

    def _run(self, job: Job, text: str, lang: str, slow: bool):
        job.status = "running"
        out = self.work_dir / f"{job.id}.{job.engine.extension}"

        def progress(done, total):
            job.done_chunks, job.total_chunks = done, total

        try:
            job.engine.synthesize(chunk_text(text), lang, out, slow, progress)
            job.path, job.status = out, "done"
            job.done_chunks = job.total_chunks
        except EngineError as exc:
            job.status, job.error = "error", str(exc)
        except Exception as exc:  # never let a worker thread die silently
            job.status, job.error = "error", f"Unexpected error: {exc}"
        if job.status == "error":
            out.unlink(missing_ok=True)
