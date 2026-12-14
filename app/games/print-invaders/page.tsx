import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Print Invaders - Joel Telling",
  description:
    "Print Invaders is a Space Invaders-style arcade shooter starring Joelbot: blast filament spools, nozzle crawlers and rogue Benchy boats to defend the build plate.",
};

const GAME_URL = "/games/print-invaders/play/index.html";

const howTo: [string, string][] = [
  [
    "Move and fire",
    "Drag anywhere in the play field to steer Joelbot and auto-fire. Or use the on-screen arrows and the big FIRE button. You can hold FIRE while you steer.",
  ],
  [
    "The invaders",
    "Filament spools are worth 30, nozzle crawlers 20 and Benchy boats 10. Shoot the bonus saucer that sweeps across the top for up to 300.",
  ],
  [
    "Brick bunkers",
    "The Lego bunkers soak up hits, but they crumble from both sides. Your bolts also pop incoming filament bombs.",
  ],
  [
    "Speed-up",
    "The fewer invaders left, the faster they march. Each new wave starts lower, fires more and rebuilds your bunkers.",
  ],
  [
    "Lives",
    "Joelbot starts with three lives and earns another every 2,500 points. If the invaders reach the print bed, it's game over.",
  ],
  [
    "Keyboard",
    "On a computer: left and right arrows (or A and D) to move, space to fire, P to pause.",
  ],
];

export default function PrintInvadersPage() {
  return (
    <div className="min-h-screen">
      <section className="px-6 pt-12 pb-6 sm:px-8 lg:px-12">
        <div className="mx-auto max-w-5xl">
          <Link
            href="/games"
            className="font-mono text-xs uppercase tracking-widest text-slate-500 transition-colors hover:text-slate-300"
          >
            &larr; All games
          </Link>
          <h1 className="mt-6 font-heading text-5xl text-white sm:text-6xl">Print Invaders</h1>
          <p className="mt-3 max-w-2xl text-base text-slate-400">
            Defend the build plate! Pilot Joelbot&apos;s filament-cannon tank against waves of spool
            drones, nozzle crawlers and rogue Benchy boats. A Space Invaders-style arcade shooter
            built for phones. This is an early prototype.
          </p>
        </div>
      </section>

      <section className="px-6 py-4 sm:px-8 lg:px-12">
        <div className="mx-auto max-w-5xl">
          <a
            href={GAME_URL}
            className="mb-4 flex items-center justify-center rounded-2xl bg-accent-blue px-6 py-5 text-lg font-bold text-white transition-all hover:brightness-110 sm:hidden"
          >
            Play full screen
          </a>
          <div className="mx-auto hidden max-w-[390px] overflow-hidden rounded-3xl border border-border-subtle bg-black sm:block">
            <iframe
              src={GAME_URL}
              title="Print Invaders"
              className="block aspect-[9/16] w-full"
              allow="autoplay; fullscreen"
              allowFullScreen
            />
          </div>
          <div className="mx-auto mt-3 flex max-w-[390px] flex-wrap items-center justify-between gap-3">
            <p className="font-mono text-xs text-slate-500">Touch or keyboard. Turn your sound on.</p>
            <a
              href={GAME_URL}
              className="inline-flex items-center rounded-lg border border-border-subtle px-4 py-2 text-xs font-semibold text-white transition-all hover:border-slate-600"
            >
              Open full screen
            </a>
          </div>
        </div>
      </section>

      <section className="px-6 py-10 sm:px-8 lg:px-12">
        <div className="mx-auto max-w-5xl">
          <h2 className="font-mono text-base font-semibold uppercase tracking-widest text-white">
            How to play
          </h2>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {howTo.map(([title, what]) => (
              <div
                key={title}
                className="rounded-xl border border-border-subtle bg-bg-surface p-4"
              >
                <p className="font-mono text-xs text-accent-blue-light">{title}</p>
                <p className="mt-1 text-sm text-slate-400">{what}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <footer className="border-t border-border-subtle px-6 py-10 text-center sm:px-8">
        <p className="font-heading text-lg tracking-widest text-slate-600">JOEL TELLING</p>
        <p className="mt-2 text-sm italic text-slate-500">As always, high five!</p>
      </footer>
    </div>
  );
}
