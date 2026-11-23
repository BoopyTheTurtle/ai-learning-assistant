"""A pool of worker processes that run checks under a hard time limit.

Each check runs in a separate process. When a check exceeds the limit, the
pool kills that process and starts a fresh one, so a pathological expression
costs one worker for the length of the limit and nothing more.
"""

import multiprocessing
import queue
import threading

STARTUP_SECONDS = 60.0
DEFAULT_MEMORY_BYTES = 1024 ** 3


class Busy(Exception):
    """No worker became free in time."""


class TimedOut(Exception):
    """The check exceeded the time limit, or its worker died."""


def _limit_memory(memory_bytes):
    try:
        import resource  # POSIX only
    except ImportError:
        return
    try:
        resource.setrlimit(resource.RLIMIT_AS, (memory_bytes, memory_bytes))
    except (ValueError, OSError):
        pass


def _worker_main(connection, memory_bytes):
    from .equivalence import check  # imports SymPy once per worker

    _limit_memory(memory_bytes)
    connection.send("ready")
    while True:
        try:
            student, expected = connection.recv()
        except (EOFError, OSError):
            return
        try:
            result = check(student, expected)
        except Exception:  # e.g. RecursionError deep inside SymPy: no verdict
            result = {"outcome": "timeout"}
        connection.send(result)


class _Worker:
    def __init__(self, context, memory_bytes):
        self.connection, child = context.Pipe()
        self.process = context.Process(
            target=_worker_main, args=(child, memory_bytes), daemon=True
        )
        self.process.start()
        child.close()
        self.ready = False

    def wait_until_ready(self):
        if self.ready:
            return
        if not self.connection.poll(STARTUP_SECONDS):
            raise TimedOut()
        self.connection.recv()
        self.ready = True

    def kill(self):
        try:
            self.process.kill()
            self.process.join(5)
        finally:
            self.connection.close()


class WorkerPool:
    def __init__(self, size, timeout_seconds, queue_seconds, memory_bytes=DEFAULT_MEMORY_BYTES):
        self.size = size
        self.timeout_seconds = timeout_seconds
        self.queue_seconds = queue_seconds
        self.memory_bytes = memory_bytes
        self._context = multiprocessing.get_context("spawn")
        self._idle = queue.Queue()
        self._lock = threading.Lock()
        self._workers = set()
        self._stopped = False

    def start(self):
        workers = [self._spawn() for _ in range(self.size)]
        for worker in workers:
            worker.wait_until_ready()
            self._idle.put(worker)

    def stop(self):
        with self._lock:
            self._stopped = True
            workers, self._workers = self._workers, set()
        for worker in workers:
            worker.kill()

    def _spawn(self):
        worker = _Worker(self._context, self.memory_bytes)
        with self._lock:
            self._workers.add(worker)
        return worker

    def _replace(self, worker):
        with self._lock:
            self._workers.discard(worker)
            stopped = self._stopped
        worker.kill()
        if not stopped:
            # The replacement imports SymPy in the background; the request that
            # picks it up waits for "ready" before its own clock starts.
            self._idle.put(self._spawn())

    def run(self, student, expected):
        """Return the check's result. Raise TimedOut or Busy."""
        try:
            worker = self._idle.get(timeout=self.queue_seconds)
        except queue.Empty:
            raise Busy() from None
        try:
            worker.wait_until_ready()
            worker.connection.send((student, expected))
            if not worker.connection.poll(self.timeout_seconds):
                raise TimedOut()
            result = worker.connection.recv()
        except (TimedOut, EOFError, OSError):
            self._replace(worker)
            raise TimedOut() from None
        self._idle.put(worker)
        return result
