import "server-only";
import { tekConnection } from "./db";
import { runWorker } from "./jobs";

const runtime = globalThis as typeof globalThis & { tekWorkerTimer?: ReturnType<typeof setInterval> };

export function startTekScheduler() {
  if (runtime.tekWorkerTimer || process.env.TEK_WORKER_ENABLED === "false" || !tekConnection()) return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runWorker();
    } catch {
      console.error("[tek] scheduled worker failed");
    } finally {
      running = false;
    }
  };
  runtime.tekWorkerTimer = setInterval(() => void tick(), 60_000);
  runtime.tekWorkerTimer.unref();
  void tick();
}
