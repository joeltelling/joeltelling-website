import type { Metadata } from "next";
import Link from "next/link";

const description =
  "Which one is the better deal? Compare grocery prices per ounce, per item, or per pack - 3 for $5 vs $1.89 each, or a 12-pack of cans vs a 2-liter.";

export const metadata: Metadata = {
  title: "PriceCheck - Joel Telling",
  description,
};

// Built from the PriceCheck app by scripts/sync-pricecheck.mjs.
const APP_URL = "/games/pricecheck/play/compare";

const howTo: [string, string][] = [
  [
    "Enter each option",
    "Type the price and how many you get for it: 1 for $2, 3 for $5, or $1.89 each. Add up to six options.",
  ],
  [
    "Sizes and packs",
    "For drinks and groceries, add the pack and size: a 12-pack of 12 fl oz cans, a 2 liter, a 1 lb 8 oz bag. Mixed units are converted for you.",
  ],
  [
    "The answer",
    "The best deal gets a badge, and every option shows its price per fl oz, per oz or per item, and how much more it costs than the winner.",
  ],
  [
    "Apples to apples",
    "PriceCheck tells you when two options can't be compared, like a weight against a volume, instead of guessing.",
  ],
  [
    "Stays on your phone",
    "No account and nothing to download. Your comparison is saved in your browser until you start a new one.",
  ],
  [
    "Add to Home Screen",
    "Tap Open PriceCheck, then in Safari tap Share and Add to Home Screen. It opens like an app the next time you're in the store.",
  ],
];

export default function PriceCheckPage() {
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
          <h1 className="mt-6 font-heading text-5xl text-white sm:text-6xl">PriceCheck</h1>
          <p className="mt-3 max-w-2xl text-base text-slate-400">
            {description} Built for standing in the grocery aisle, so it&apos;s best on a phone.
          </p>
        </div>
      </section>

      <section className="px-6 py-4 sm:px-8 lg:px-12">
        <div className="mx-auto max-w-5xl">
          <a
            href={APP_URL}
            className="mb-4 flex items-center justify-center rounded-2xl bg-accent-green px-6 py-5 text-lg font-bold text-bg-primary transition-all hover:brightness-110 sm:hidden"
          >
            Open PriceCheck
          </a>
          <div className="mx-auto hidden max-w-[390px] overflow-hidden rounded-3xl border border-border-subtle bg-white sm:block">
            <iframe src={APP_URL} title="PriceCheck" loading="lazy" className="block aspect-[9/19] w-full" />
          </div>
          <div className="mx-auto mt-3 flex max-w-[390px] flex-wrap items-center justify-between gap-3">
            <p className="font-mono text-xs text-slate-500">Free. No sign-up. Nothing leaves your phone.</p>
            <a
              href={APP_URL}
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
            How it works
          </h2>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {howTo.map(([title, what]) => (
              <div key={title} className="rounded-xl border border-border-subtle bg-bg-surface p-4">
                <p className="font-mono text-xs text-accent-green">{title}</p>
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
