import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";

const gameUrl = "/games/orangebanana/play/index.html";
const description = "Sort, switch, and blend in a 40-second daily fruit challenge. Play the same course as your friends.";

export const metadata: Metadata = {
  title: "OrangeBanana Arcade - Joel Telling",
  description,
};

export default function OrangeBananaPage() {
  return (
    <main className="min-h-screen px-6 py-12 sm:px-8 lg:px-12">
      <div className="mx-auto max-w-5xl">
        <Link
          href="/games"
          className="font-mono text-xs uppercase tracking-widest text-slate-500 transition-colors hover:text-slate-300"
        >
          &larr; All games
        </Link>
        <div className="mt-8 grid items-center gap-8 rounded-3xl border border-accent-orange/30 bg-gradient-to-br from-accent-orange/15 to-bg-surface p-6 sm:grid-cols-[1fr_220px] sm:p-10">
          <div>
            <h1 className="font-heading text-5xl text-white sm:text-6xl">OrangeBanana Arcade</h1>
            <p className="mt-4 max-w-lg text-base text-slate-300">{description}</p>
            <a
              href={gameUrl}
              className="mt-6 inline-flex min-h-12 items-center rounded-xl bg-accent-amber px-6 py-3 font-bold text-bg-primary transition-colors hover:bg-amber-300"
            >
              Play OrangeBanana
            </a>
            <p className="mt-4 max-w-lg text-sm text-slate-400">
              Also includes Remix Rush, Classic Sort, and Memory Mix. Play with touch, mouse, or keyboard.
            </p>
          </div>
          <Image
            src="/games/orangebanana/play/assets/cover.webp"
            alt=""
            width={220}
            height={220}
            priority
            className="mx-auto hidden rounded-3xl sm:block"
          />
        </div>
      </div>
    </main>
  );
}
