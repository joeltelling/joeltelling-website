/* Pure game rules. Keep the v1 course streams stable for shared links. */
const Arcade = (() => {
  const fruits = ["orange", "apple", "banana", "strawberry"];
  const emojis = { orange: "🍊", apple: "🍎", banana: "🍌", strawberry: "🍓" };
  const classicFruits = ["orange", "banana"];
  const dayMs = 86400000;
  const firstDay = "2026-12-18";
  const rushTime = 40000;
  const rules = [
    { text: "Tap a red fruit", accepts: ["apple", "strawberry"] },
    { text: "Tap a fruit with a peel", accepts: ["orange", "banana"] },
    { text: "Tap the top row", accepts: ["orange", "apple"] },
    { text: "Tap the bottom row", accepts: ["banana", "strawberry"] },
    { text: "Tap the left side", accepts: ["orange", "banana"] },
    { text: "Tap the right side", accepts: ["apple", "strawberry"] },
    { text: "Tap anything but orange", accepts: ["apple", "banana", "strawberry"] },
    { text: "Tap anything but banana", accepts: ["orange", "apple", "strawberry"] },
    { text: "Tap the citrus", accepts: ["orange"] },
    { text: "Tap the fruit with seeds outside", accepts: ["strawberry"] },
  ];
  const capitalize = (value) => value[0].toUpperCase() + value.slice(1);
  const day = (date = new Date()) => date.toISOString().slice(0, 10);
  const dayNumber = (date) => Math.max(1, Math.round((Date.parse(date) - Date.parse(firstDay)) / dayMs) + 1);
  const previousDay = (date) => day(new Date(Date.parse(date) - dayMs));

  function isDay(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) && day(new Date(timestamp)) === value;
  }

  function randomFor(key) {
    let state = 2166136261;
    for (const char of key) state = Math.imul(state ^ char.charCodeAt(0), 16777619) >>> 0;
    return (length) => {
      state = (state + 0x6d2b79f5) >>> 0;
      let value = Math.imul(state ^ (state >>> 15), 1 | state);
      value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
      return Math.floor(((value ^ (value >>> 14)) >>> 0) / 4294967296 * length);
    };
  }

  function sequence(options, length, pick) {
    const result = [];
    while (result.length < length) {
      const last = result.at(-1);
      const choices = result.length >= 2 && last === result.at(-2)
        ? options.filter((option) => option !== last)
        : options;
      result.push(choices[pick(choices.length)]);
    }
    return result;
  }

  function course(mode, seed) {
    const pick = randomFor("ob-v1/" + mode + "/" + seed);
    if (mode === "memory") return { pick };
    if (mode === "classic") {
      return { prompts: sequence(classicFruits, 20, pick).map((fruit) => ({
        stage: 0, fruit, accepts: [fruit],
      })) };
    }

    const sort = sequence(fruits, 8, pick).map((fruit) => ({ stage: 0, fruit, accepts: [fruit] }));
    const shuffledRules = [...rules];
    const switches = Array.from({ length: 8 }, () => {
      const [rule] = shuffledRules.splice(pick(shuffledRules.length), 1);
      return { stage: 1, ...rule };
    });
    const recipes = Array.from({ length: 2 }, (_, index) => {
      const recipe = sequence(fruits, 4, pick);
      return recipe.map((fruit, step) => ({
        stage: 2, recipe, step, order: index + 1, accepts: [fruit],
      }));
    }).flat();
    return { prompts: [...sort, ...switches, ...recipes] };
  }

  function createRun(mode, seed, ranked = false) {
    const { prompts = [], pick } = course(mode, seed);
    return {
      mode, seed, ranked, prompts, pick, index: 0, score: 0, streak: 0, bestCombo: 0,
      mistakes: 0, hits: 0, rounds: 0, pattern: [], memoryStep: 0, done: false,
      timed: mode === "daily" || mode === "remix", startedAt: 0,
    };
  }

  function startRun(run, now) {
    run.startedAt = now;
    run.deadline = now + rushTime;
    if (run.mode === "memory") nextPattern(run);
  }

  function nextPattern(run) {
    run.memoryStep = 0;
    run.pattern.push(fruits[run.pick(fruits.length)]);
  }

  const remaining = (run, now) => Math.max(0, run.deadline - now);
  const elapsed = (run, now) => Math.max(0, now - run.startedAt) + run.mistakes * 1000;

  function multiplier(streak) {
    if (streak >= 15) return 4;
    if (streak >= 10) return 3;
    if (streak >= 5) return 2;
    return 1;
  }

  function hit(run, fruit, now) {
    if (run.done) return { kind: "ignored" };
    if (run.timed && !remaining(run, now)) return { kind: "timeout" };

    const isMemory = run.mode === "memory";
    const current = run.prompts[run.index];
    const correct = isMemory
      ? run.pattern[run.memoryStep] === fruit
      : current.accepts.includes(fruit);
    if (!correct) {
      run.mistakes++;
      run.streak = 0;
      if (isMemory) return { kind: "memory-miss" };
      if (run.timed) run.deadline -= 2000;
      return { kind: "miss" };
    }

    run.hits++;
    run.streak++;
    run.bestCombo = Math.max(run.streak, run.bestCombo);
    if (isMemory) {
      run.memoryStep++;
      if (run.memoryStep !== run.pattern.length) return { kind: "hit" };
      run.rounds++;
      run.score = run.rounds;
      return { kind: "round" };
    }

    const gain = run.timed ? 100 * multiplier(run.streak) : 0;
    run.score += gain;
    run.index++;
    if (run.index === run.prompts.length) return { kind: "complete", gain };
    return { kind: "hit", gain, stage: run.prompts[run.index].stage !== current.stage };
  }

  function finish(run, now, cleared = false) {
    if (run.done) return null;
    run.done = true;
    const remainingMs = run.timed ? remaining(run, now) : 0;
    const bonus = cleared && run.timed ? Math.floor(remainingMs / 100) * 5 : 0;
    const time = run.mode === "classic" ? Math.round(elapsed(run, now)) : 0;
    return {
      mode: run.mode, seed: run.seed, ranked: run.ranked, cleared,
      score: run.score + bonus, bonus, time, remainingMs,
      hits: run.hits, mistakes: run.mistakes, bestCombo: run.bestCombo,
    };
  }

  function medalFor(score) {
    if (score >= 8000) return { name: "Gold" };
    if (score >= 6000) return { name: "Silver", next: 8000, nextName: "gold" };
    if (score >= 3500) return { name: "Bronze", next: 6000, nextName: "silver" };
    return null;
  }

  function streakFor(dailies, today) {
    let date = Object.hasOwn(dailies, today) ? today : previousDay(today);
    let count = 0;
    while (Object.hasOwn(dailies, date)) {
      count++;
      date = previousDay(date);
    }
    return count;
  }

  function readChallenge(search, today) {
    const params = new URLSearchParams(search);
    const mode = params.get("mode");
    const seed = params.get("seed");
    const target = params.get("score");
    if (!["daily", "remix", "classic", "memory"].includes(mode)) return null;
    const validSeed = mode === "daily"
      ? isDay(seed) && seed >= firstDay && seed <= today
      : seed !== null && /^[a-z0-9]{1,12}$/.test(seed);
    if (!validSeed || (target !== null && !/^\d{1,7}$/.test(target))) return null;
    return { mode, seed, target: target === null ? null : Number(target) };
  }

  function isBetter(mode, value, prior) {
    return prior === undefined || (mode === "classic" ? value < prior : value > prior);
  }

  return {
    fruits, emojis, classicFruits, rushTime, capitalize, day, dayNumber, course,
    createRun, startRun, nextPattern, remaining, elapsed, multiplier, hit, finish,
    medalFor, streakFor, readChallenge, isBetter,
  };
})();

if (typeof module !== "undefined") module.exports = Arcade;
