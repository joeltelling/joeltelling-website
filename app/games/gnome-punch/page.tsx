import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Gnome Punch Galaxy - Joel Telling",
  description:
    "The Gnome Syndicate is stealing the Christmas cookies. Punch their faces across the galaxy, grab power-ups, and survive Aaron Donald, the boss who never quite goes down.",
};

const GAME_URL = "/games/gnome-punch/play/index.html";

const howTo: [string, string][] = [
  [
    "Tap to punch",
    "Tap a gnome's face. Your fists only reach so far (see the dashed arc), and each limb needs a moment to recover. Taps near a face snap to it.",
  ],
  [
    "Guard the cookies",
    "Gnomes march to the plate and grab a cookie. Punch the thief before it runs off to win the cookie back. Lose them all and the stage is lost.",
  ],
  [
    "Combos and strikes",
    "Chain hits for bonus crumbs. Punched gnomes fly like bowling balls, so knock them into their friends. A whiff breaks your combo.",
  ],
  [
    "Power-ups",
    "Punch the glowing orbs gnomes drop: Turbo Fists, Long Arms, Both Hands, Hands & Feet, and the Rudolph Nose boop that hits everything nearby.",
  ],
  [
    "The shop",
    "Spend crumbs on permanent upgrades: speed, reach, power, power-up time, lucky drops and a bigger plate.",
  ],
  [
    "Boss: Aaron Donald",
    "Every sixth stage. He charges the plate, so land enough hits to stop him and he's sacked for double damage. His health never reaches zero, and he always comes back.",
  ],
  [
    "Harder each boss",
    "Beat a boss and the next sector begins: faster gnomes, bigger quotas and a tougher Aaron.",
  ],
  [
    "Punch Ledger",
    "The Stats screen tracks faces punched today, this week and all-time, faces per minute, accuracy, and charts over time. Saved on this device.",
  ],
];

export default function GnomePunchPage() {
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
          <h1 className="mt-6 font-heading text-5xl text-white sm:text-6xl">Gnome Punch Galaxy</h1>
          <p className="mt-3 max-w-2xl text-base text-slate-400">
            The Gnome Syndicate is after your Christmas cookies, and its kingpin is a helmeted
            Aaron Donald with a tiny gnome hat. Punch your way across the galaxy, stack power-ups
            and survive the boss who never quite goes down. Built for phones.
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
              title="Gnome Punch Galaxy"
              className="block aspect-[9/19] w-full"
              allow="autoplay; fullscreen"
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
