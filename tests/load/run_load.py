"""Запускает 4 сценария Locust подряд и параллельно пишет CPU/RAM процесса сервера (psutil).
Использование: python tests/load/run_load.py <PID сервера> [множитель длительности]"""
import csv
import subprocess
import sys
import threading
import time
from pathlib import Path

import os

import psutil

OUT = Path("docs/testing")
SCENARIOS = [(5, "1m"), (20, "2m"), (50, "3m"), (100, "3m")]
ONLY = os.getenv("ONLY")      # например ONLY=100 — запустить один сценарий
SUFFIX = os.getenv("SUFFIX", "")  # например SUFFIX=_after — повторный прогон после исправления


def sample(proc: psutil.Process, path: Path, stop: threading.Event):
    with path.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["t", "cpu_percent", "rss_mb"])
        t0 = time.time()
        proc.cpu_percent(None)
        while not stop.is_set():
            time.sleep(1)
            w.writerow([round(time.time() - t0), proc.cpu_percent(None), round(proc.memory_info().rss / 2**20, 1)])
            f.flush()


def main():
    proc = psutil.Process(int(sys.argv[1]))
    for users, dur in SCENARIOS:
        if ONLY and str(users) not in ONLY.split(","):
            continue
        stop = threading.Event()
        th = threading.Thread(target=sample, args=(proc, OUT / f"res_{users}{SUFFIX}.csv", stop))
        th.start()
        subprocess.run(["locust", "-f", "tests/load/locustfile.py", "--host", "http://127.0.0.1:8000", "--headless",
                        "-u", str(users), "-r", str(max(1, users // 10)), "-t", dur, "--csv", str(OUT / f"load_{users}{SUFFIX}"),
                        "--only-summary"], check=False)
        stop.set()
        th.join()
        print(f"сценарий {users} пользователей завершён", flush=True)
        time.sleep(5)


if __name__ == "__main__":
    main()
