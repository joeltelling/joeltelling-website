import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Print Panic - Joel Telling",
  description:
    "Print Panic is a rapid-fire microgame gauntlet: survive your morning routine, get to work, load the filament, pop the print off the plate, bonk the cat.",
};

const GAME_URL = "/games/print-panic/play/index.html";

const howTo: [string, string][] = [
  [
    "One word, one job",
    "A big word slams onto the screen and you have a few seconds to do it. Load the filament, flick off the supports, pop the print, shoo the cat.",
  ],
  [
    "My Day",
    "Hit snooze, brush your teeth, find your socks, drink your fiber, drive to work, grab a coffee, then start printing. Repeat until it all falls apart. Or pick Print Shop for printing jobs only.",
  ],
  [
    "New moves",
    "The first time a new gesture shows up, the game pauses to teach it: poke, flick, drag, yank, scrub, twirl, squeeze and shake.",
  ],
  [
    "Spools",
    "Spools are your lives. A failed job costs one, and the deeper you get, the more mistakes cost. Run out and the print has failed.",
  ],
  [
    "Feed rate",
    "It keeps getting faster and tighter, and it never stops. Every round ends in a boss.",
  ],
  [
    "Difficulty",
    "Pick Newb, Normal or Ultra-Stress on the menu. Each run type and difficulty keeps its own best score.",
  ],
  [
    "Twists",
    "Survive long enough and the printer gets weird: upside down, shrinking, smoke, power cuts and a very helpful cat.",
  ],
  [
    "Shaking",
    "Some jobs want you to shake the phone. Allow motion access if your phone asks. Rubbing the screen works too.",
  ],
  ["Parts Bin", "Practise any single job at any level, with nothing at stake."],
];

export default function PrintPanicPage() {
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
          <h1 className="mt-6 font-heading text-5xl text-white sm:text-6xl">Print Panic</h1>
          <p className="mt-3 max-w-2xl text-base text-slate-400">
            Tiny printer jobs. Zero patience. So much spaghetti. A rapid-fire microgame gauntlet
            about surviving your morning and everything that goes wrong with a 3D printer. Built for
            phones. This is an early prototype.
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
              title="Print Panic"
              className="block aspect-[9/19] w-full"
              allow="autoplay; fullscreen; accelerometer; gyroscope"
              allowFullScreen
            />
          </div>
          <div className="mx-auto mt-3 flex max-w-[390px] flex-wrap items-center justify-between gap-3">
            <p className="font-mono text-xs text-slate-500">Touch or mouse. Turn your sound on.</p>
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
