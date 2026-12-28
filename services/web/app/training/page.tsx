import Link from "next/link";

/** Phase 4 Trajectory Optimization & Curriculum RL Studio styled in black, Neon Blue (#1F51FF) & Sapphire Blue (#0F52BA). */
export default function TrainingStudioPage() {
  return (
    <div className="mx-auto flex min-h-screen max-w-4xl flex-col gap-4 bg-black p-6 text-neon">
      <header className="flex items-center justify-between rounded-xl border border-sapphire/45 bg-cockpit-panel px-5 py-4">
        <div>
          <h1 className="font-mono text-lg font-bold tracking-wide text-neon">
            TRAJECTORY OPTIMIZATION &amp; RL STUDIO
          </h1>
          <p className="font-mono text-xs text-neon/70">
            Scheduled for Phase 4 — MLflow Tracking, Convex G-FOLD vs. Curriculum PPO/SAC &amp; ONNX
            Residual RL Comparison
          </p>
        </div>
        <Link
          href="/"
          className="rounded-lg border border-neon bg-neon px-3 py-1.5 font-mono text-xs font-bold text-white shadow-[0_0_12px_rgba(31,81,255,0.4)] hover:bg-sapphire"
        >
          ← Back to Cockpit
        </Link>
      </header>

      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-sapphire/45 bg-cockpit-panel p-4">
          <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-neon">
            1. Curriculum &amp; GNC Launcher
          </h2>
          <p className="mt-2 font-mono text-xs text-slate-300/80">
            Launch seeded 4-stage Curriculum PPO/SAC, Convex G-FOLD + Residual RL, and multi-scale
            pad vision jobs from <code>configs/training/</code>.
          </p>
        </div>
        <div className="rounded-xl border border-sapphire/45 bg-cockpit-panel p-4">
          <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-neon">
            2. MLflow Telemetry Board
          </h2>
          <p className="mt-2 font-mono text-xs text-slate-300/80">
            Inspect reward curves, CEP-50/CEP-95 landing dispersion (m), touchdown velocity, and
            promote ONNX policies to the live cockpit.
          </p>
        </div>
        <div className="rounded-xl border border-sapphire/45 bg-cockpit-panel p-4">
          <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-neon">
            3. 3D Dispersion Lab
          </h2>
          <p className="mt-2 font-mono text-xs text-slate-300/80">
            Compare 2–3 policies (e.g., Convex G-FOLD vs. Curriculum PPO vs. Residual RL) on
            identical wind &amp; plasma blackout seeds side-by-side in 3D.
          </p>
        </div>
      </section>
    </div>
  );
}
