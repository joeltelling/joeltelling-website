(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const names = { daily: "Daily Squeeze", remix: "Remix Rush", classic: "Classic Sort", memory: "Memory Mix" };
  const labels = ["sort", "switch", "blend"];
  const key = "orangebanana.arcade.v1";
  const number = new Intl.NumberFormat();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const icon = (name) => '<svg class="icon" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  const fruitImage = (fruit) => '<img src="assets/' + fruit + '.png" alt="" width="100" height="100" draggable="false">';
  const timeText = (ms) => (ms / 1000).toFixed(2) + "s";
  const pointText = (value) => number.format(value) + " pts";
  const scoreText = (mode, value) => {
    if (mode === "classic") return timeText(value);
    if (mode === "memory") return value + (value === 1 ? " round" : " rounds");
    return pointText(value);
  };

  let profile = { sound: true, totalHits: 0, dailies: {}, bests: {} };
  let shownDay = Arcade.day();
  const challenge = Arcade.readChallenge(location.search, shownDay);
  let currentChallenge = null;
  let run = null;
  let phase = "home";
  let countdownEnd = 0;
  let lastCount = "";
  let frame = 0;
  let playbackId = 0;
  let toastTimer = 0;
  let drag = null;
  let audioContext;
  let feedbackTimer;
  const flashing = new Map();

  function readProfile() {
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (saved) profile = saved;
    } catch {
      // Browsers can block storage. The current session still works.
    }
    return profile;
  }

  function saveProfile() {
    try {
      localStorage.setItem(key, JSON.stringify(profile));
    } catch {
      // Keep the in-memory profile available if persistence is blocked.
    }
  }

  function updateSoundButton() {
    const label = profile.sound ? "Mute sound" : "Unmute sound";
    $("sound").setAttribute("aria-label", label);
    $("sound").title = label;
    $("sound").innerHTML = icon(profile.sound ? "audio" : "mute");
  }

  function unlockAudio() {
    if (!profile.sound) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      audioContext ||= new Audio();
      if (audioContext.state === "suspended" || audioContext.state === "interrupted") {
        audioContext.resume().catch(() => {});
      }
    } catch {
      // Audio is optional.
    }
  }

  function melody(notes, volume = .065) {
    if (!profile.sound || audioContext?.state !== "running") return;
    for (const [frequency, delay, length] of notes) {
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      const start = audioContext.currentTime + delay;
      oscillator.type = "triangle";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(.001, start);
      gain.gain.exponentialRampToValueAtTime(volume, start + .014);
      gain.gain.exponentialRampToValueAtTime(.001, start + length);
      oscillator.connect(gain).connect(audioContext.destination);
      oscillator.start(start);
      oscillator.stop(start + length);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
    }
  }

  function fruitTone(fruit, combo = 1) {
    const note = [392, 494, 587, 659][Arcade.fruits.indexOf(fruit)] * (1 + (combo - 1) * .12);
    melody([[note, 0, .115]]);
  }

  function showScreen(id, focusId) {
    for (const name of ["home", "game", "result"]) $(name).hidden = id !== name;
    $("footer").hidden = id !== "home";
    window.scrollTo(0, 0);
    if (focusId) $(focusId).focus({ preventScroll: true });
  }

  function updateReset() {
    const now = new Date();
    const today = Arcade.day(now);
    const nextDay = Date.parse(today) + 86400000;
    const minutes = Math.ceil((nextDay - now.getTime()) / 60000);
    const hours = Math.floor(minutes / 60);
    const minuteText = String(minutes % 60).padStart(2, "0");
    $("reset-time").textContent = hours + "h " + minuteText + "m";
    if (today !== shownDay) refreshHome();
  }

  function refreshHome() {
    readProfile();
    shownDay = Arcade.day();
    const todayBest = profile.dailies[shownDay];
    const streak = Arcade.streakFor(profile.dailies, shownDay);
    $("daily-label").textContent = "Daily challenge #" + Arcade.dayNumber(shownDay);
    $("daily-play-label").textContent = todayBest === undefined ? "Play Daily" : "Replay Daily";
    $("daily-streak").textContent = streak + (streak === 1 ? " day" : " days");
    $("daily-best").textContent = todayBest === undefined ? "—" : pointText(todayBest);
    const medal = todayBest === undefined ? null : Arcade.medalFor(todayBest);
    $("medal-goal").textContent = medal
      ? (medal.next ? medal.name + " medal · " + number.format(medal.next - todayBest) + " to " + medal.nextName : "Gold medal earned")
      : "Gold medal at 8,000 pts";
    $("lifetime-fruit").textContent = number.format(profile.totalHits);
    for (const mode of ["remix", "classic", "memory"]) {
      const best = profile.bests[mode];
      $("best-" + mode).textContent = "Personal best · " + (best === undefined ? "—" : scoreText(mode, best));
    }
    $("challenge").hidden = !challenge;
    if (challenge) {
      $("challenge-title").textContent = names[challenge.mode] +
        (challenge.mode === "daily" ? " #" + Arcade.dayNumber(challenge.seed) : "");
      $("challenge-detail").textContent = challenge.target === null
        ? "Play the same course as your friend."
        : "Score to beat · " + scoreText(challenge.mode, challenge.target);
      if (challenge.mode === "classic" && challenge.target !== null) {
        $("challenge-detail").textContent = "Time to beat · " + timeText(challenge.target);
      }
    }
    updateSoundButton();
  }

  function goHome() {
    cancelAnimationFrame(frame);
    playbackId++;
    clearTimeout(feedbackTimer);
    for (const timer of flashing.values()) clearTimeout(timer);
    flashing.clear();
    clearDrag();
    phase = "home";
    run = null;
    currentChallenge = null;
    refreshHome();
    updateReset();
    showScreen("home", "daily-title");
  }

  function requestLeave() {
    if (phase === "countdown") {
      goHome();
      return;
    }
    $("quit-dialog").returnValue = "keep";
    $("quit-dialog").showModal();
  }

  function randomSeed() {
    return Math.floor(Math.random() * 0x100000000).toString(36);
  }

  function start(mode, seed, target = null) {
    const today = Arcade.day();
    seed ||= mode === "daily" ? today : randomSeed();
    run = Arcade.createRun(mode, seed, mode === "daily" && seed === today);
    currentChallenge = target;
    phase = "countdown";
    lastCount = "";
    unlockAudio();
    $("game-title").textContent = names[mode];
    $("game-edition").textContent = mode === "daily" ? "Daily #" + Arcade.dayNumber(seed) : "";
    $("game-edition").hidden = mode !== "daily";
    $("game-combo").parentElement.classList.remove("level-up");
    $("timer-track").hidden = !run.timed;
    $("timer-fill").style.transform = "scaleX(1)";
    $("timer-fill").classList.remove("danger");
    $("stages").hidden = !run.timed;
    $("time-label").textContent = run.timed ? "Time left" : (mode === "classic" ? "Time" : "Round");
    $("score-label").textContent = run.timed ? "Score" : (mode === "classic" ? "Sorted" : "Cleared");
    $("combo-label").textContent = run.timed ? "Combo" : (mode === "classic" ? "Misses" : "Pattern");
    $("game-time").textContent = run.timed ? "40s" : (mode === "classic" ? "0.00s" : "1");
    $("fruit-grid").innerHTML = (mode === "classic" ? Arcade.classicFruits : Arcade.fruits).map((fruit, index) =>
      '<button type="button" class="fruit-btn" data-fruit="' + fruit + '" aria-keyshortcuts="' + (index + 1) +
      '" disabled>' + fruitImage(fruit) + '<span>' + Arcade.capitalize(fruit) +
      '</span><kbd aria-hidden="true">' + (index + 1) + '</kbd></button>'
    ).join("");
    updateHud();
    if (mode === "memory") showMemoryPrompt("Watch the pattern", "Round 1");
    else showPrompt();

    setHint(run.timed ? "Tap the matching fruit." :
      (mode === "classic" ? "Tap a tile or drag the fruit onto it." : "Watch the fruit tiles light up in order."));
    $("countdown").hidden = false;
    showScreen("game", "game-title");
    countdownEnd = performance.now() + 1430;
    tick(performance.now());
  }

  function tick(now) {
    if (!run || run.done) return;
    if (phase === "countdown") {
      const remaining = countdownEnd - now;
      const count = remaining > 1080 ? "3" : remaining > 730 ? "2" : remaining > 380 ? "1" : "Go!";
      if (remaining <= 0) {
        $("countdown").hidden = true;
        Arcade.startRun(run, countdownEnd);
        if (run.mode === "memory") {
          phase = "watch";
          playPattern();
        } else {
          phase = "play";
          enableTiles(true);
        }
      } else if (count !== lastCount) {
        lastCount = count;
        const label = $("countdown-number");
        label.textContent = count;
        label.classList.remove("pop");
        void label.offsetWidth;
        label.classList.add("pop");
        melody([[count === "Go!" ? 880 : 440, 0, .12]]);
      }
    }

    if (phase === "play" && run.timed) {
      const left = Arcade.remaining(run, now);
      const displayed = Math.ceil(left / 1000) + "s";
      if ($("game-time").textContent !== displayed) $("game-time").textContent = displayed;
      $("timer-fill").style.transform = "scaleX(" + (left / Arcade.rushTime) + ")";
      $("timer-fill").classList.toggle("danger", left < 9000);
      if (!left) {
        end(false, now);
        return;
      }
    } else if (phase === "play" && run.mode === "classic") {
      $("game-time").textContent = timeText(Arcade.elapsed(run, now));
    }
    if (phase === "countdown" || (phase === "play" && (run.timed || run.mode === "classic"))) {
      frame = requestAnimationFrame(tick);
    }
  }

  function enableTiles(enabled) {
    for (const tile of $("fruit-grid").children) tile.disabled = !enabled;
  }

  function updateHud() {
    if (run.timed) {
      $("game-score").textContent = number.format(run.score);
      $("game-combo").textContent = "×" + Arcade.multiplier(run.streak);
    } else if (run.mode === "classic") {
      $("game-score").textContent = run.index + "/20";
      $("game-combo").textContent = run.mistakes;
    } else {
      $("game-time").textContent = run.rounds + (phase === "between" ? 0 : 1);
      $("game-score").textContent = run.rounds;
      $("game-combo").textContent = run.memoryStep + "/" + Math.max(1, run.pattern.length);
    }
  }

  function showPrompt() {
    const prompt = run.prompts[run.index];
    $("directive").dataset.stage = labels[prompt.stage];
    $("prompt-visual").removeAttribute("aria-label");
    $("prompt-visual").removeAttribute("role");
    $("prompt-visual").innerHTML = "";
    for (const [index, stage] of Array.from($("stages").children).entries()) {
      stage.classList.toggle("active", index === prompt.stage);
      stage.classList.toggle("cleared", index < prompt.stage);
      if (index === prompt.stage) stage.setAttribute("aria-current", "step");
      else stage.removeAttribute("aria-current");
    }

    if (prompt.stage === 0) {
      $("prompt-label").textContent = run.mode === "classic" ? "Sort " + (run.index + 1) + " of 20" : "Match the fruit · " + (run.index + 1) + "/8";
      $("prompt-title").textContent = Arcade.capitalize(prompt.fruit);
      $("prompt-visual").innerHTML = fruitImage(prompt.fruit);
      if (run.mode === "classic") $("prompt-visual").firstChild.classList.add("classic-sprite");
    } else if (prompt.stage === 1) {
      $("prompt-label").textContent = "Rule switch · " + (run.index - 7) + "/8";
      $("prompt-title").textContent = prompt.text;
    } else {
      $("prompt-label").textContent = "Smoothie " + prompt.order + " of 2";
      $("prompt-title").textContent = "Add " + prompt.accepts[0];
      $("prompt-visual").innerHTML = prompt.recipe.map((fruit, index) => {
        const status = index === prompt.step ? " next" : (index < prompt.step ? " added" : "");
        return '<span class="recipe-fruit' + status + '">' + fruitImage(fruit) + '</span>';
      }).join("");
      $("prompt-visual").setAttribute("role", "img");
      $("prompt-visual").setAttribute("aria-label", "Recipe: " + prompt.recipe.join(", "));
    }
  }

  function showMemoryPrompt(title, label) {
    $("directive").dataset.stage = "memory";
    $("prompt-label").textContent = label;
    $("prompt-title").textContent = title;
    $("prompt-visual").removeAttribute("aria-label");
    $("prompt-visual").removeAttribute("role");
    $("prompt-visual").innerHTML = "";
  }

  async function playPattern() {
    if (!run || run.mode !== "memory") return;
    const id = ++playbackId;
    phase = "watch";
    enableTiles(false);
    updateHud();
    showMemoryPrompt("Watch the pattern", "Round " + (run.rounds + 1));
    setHint("Watch the fruit tiles light up in order.");
    for (const tile of $("fruit-grid").children) tile.classList.remove("lit");
    if (document.hidden) return;
    await sleep(480);
    if (id !== playbackId) return;
    for (const fruit of run.pattern) {
      if (id !== playbackId) return;
      const tile = $("fruit-grid").querySelector('[data-fruit="' + fruit + '"]');
      tile.classList.add("lit");
      setHint(Arcade.capitalize(fruit));
      fruitTone(fruit);
      await sleep(360);
      tile.classList.remove("lit");
      await sleep(135);
    }
    if (id !== playbackId) return;
    phase = "play";
    showMemoryPrompt("Your turn!", "Round " + (run.rounds + 1));
    setHint("Tap the fruits in the same order.");
    enableTiles(true);
  }

  function setHint(text, style = "") {
    $("game-hint").textContent = text;
    $("game-hint").className = "game-hint" + (style ? " " + style : "");
  }

  function flash(tile, style) {
    clearTimeout(flashing.get(tile));
    tile.classList.remove("good", "bad");
    tile.classList.add(style);
    flashing.set(tile, setTimeout(() => {
      tile.classList.remove(style);
      flashing.delete(tile);
    }, 225));
  }

  function choose(tile) {
    if (phase !== "play" || !run || tile.disabled || document.querySelector("dialog[open]")) return;
    const fruit = tile.dataset.fruit;
    const now = performance.now();
    const action = Arcade.hit(run, fruit, now);
    if (action.kind === "ignored") return;
    if (action.kind === "timeout") {
      end(false, now);
      return;
    }
    const missed = action.kind === "miss" || action.kind === "memory-miss";
    flash(tile, missed ? "bad" : "good");
    clearTimeout(feedbackTimer);

    if (missed) {
      melody([[165, 0, .18]]);
      setHint(run.timed ? "Miss · −2 seconds, combo reset" :
        (run.mode === "classic" ? "Miss · +1 second" : "Pattern broken"), "error");
      updateHud();
      if (action.kind === "memory-miss") {
        phase = "between";
        enableTiles(false);
        feedbackTimer = setTimeout(() => end(false, now), 240);
      }
      return;
    }

    fruitTone(fruit, Arcade.multiplier(run.streak));
    if (action.kind === "complete") {
      end(true, now);
      return;
    }
    if (action.kind === "round") {
      phase = "between";
      enableTiles(false);
      updateHud();
      setHint("Round cleared!", "success");
      feedbackTimer = setTimeout(() => {
        Arcade.nextPattern(run);
        playPattern();
      }, 440);
      return;
    }

    updateHud();
    if (run.mode !== "memory") showPrompt();
    if (action.stage) {
      melody([[523, .03, .14], [784, .13, .18]]);
    }
    if (run.timed) {
      const stage = run.prompts[run.index].stage;
      const instruction = ["Match the fruit.", "Any fruit that fits counts.", "Fill the recipe from left to right."][stage];
      const multiplier = Arcade.multiplier(run.streak);
      const leveled = multiplier > Arcade.multiplier(run.streak - 1);
      setHint(leveled ? "×" + multiplier + " combo!" : "+" + action.gain + " · " + instruction, "success");
      if (leveled) {
        const badge = $("game-combo").parentElement;
        badge.classList.remove("level-up");
        void badge.offsetWidth;
        badge.classList.add("level-up");
        melody([[659, .02, .13], [988, .11, .16]]);
      }
    } else if (run.mode === "classic") {
      setHint("Nice! Tap a tile or drag to sort.", "success");
    } else {
      setHint("Keep going!", "success");
    }
  }

  function storeResult(result) {
    readProfile();
    profile.totalHits += result.hits;
    const value = result.mode === "classic" ? result.time : result.score;
    if (result.mode === "daily") {
      const better = Arcade.isBetter("daily", value, profile.dailies[result.seed]);
      if (result.ranked && result.hits > 0 && better) profile.dailies[result.seed] = value;
      saveProfile();
      return result.ranked && result.hits > 0 && better;
    }
    const better = (result.mode !== "memory" || value > 0) && Arcade.isBetter(result.mode, value, profile.bests[result.mode]);
    if (better) profile.bests[result.mode] = value;
    saveProfile();
    return better;
  }

  function end(cleared, now) {
    if (!run) return;
    const result = Arcade.finish(run, now, cleared);
    if (!result) return;
    const best = storeResult(result);
    cancelAnimationFrame(frame);
    playbackId++;
    clearDrag();
    if ($("quit-dialog").open) $("quit-dialog").close("keep");
    if ($("help-dialog").open) $("help-dialog").close();
    melody(cleared ? [[523, 0, .16], [659, .09, .16], [784, .18, .25]] : [[392, 0, .12], [330, .09, .18]]);
    phase = "result";
    showResult(result, best);
  }

  function showResult(result, best) {
    const { mode, seed, score, time, hits, mistakes, bestCombo, cleared, bonus } = result;
    const value = mode === "classic" ? time : score;
    const rush = mode === "daily" || mode === "remix";
    const title = rush ? (cleared ? (mistakes === 0 ? "Perfect squeeze!" : "Order up!") : "Time’s up!") :
      (mode === "classic" ? "All sorted!" : (score ? "Good recall!" : "Fruit scrambled!"));
    const edition = names[mode] + (mode === "daily" ? " #" + Arcade.dayNumber(seed) : "");
    const scoreLabel = mode === "classic" ? timeText(time) : number.format(score) +
      "<span>" + (mode === "memory" ? (score === 1 ? "round" : "rounds") : "pts") + "</span>";
    const medal = rush ? Arcade.medalFor(score) : null;
    const note = [];
    if (medal) note.push(medal.name + " medal");
    if (best) note.push(mode === "daily" ? "New daily best" : "New personal best");
    if (bonus) note.push("+" + number.format(bonus) + " time bonus");
    if (currentChallenge !== null) {
      const beat = Arcade.isBetter(mode, value, currentChallenge);
      note.push(value === currentChallenge ? "Challenge tied" : (beat ? "Challenge beaten!" : "Friend’s score · " + scoreText(mode, currentChallenge)));
    }
    if (mode === "daily" && result.ranked && hits) {
      const streak = Arcade.streakFor(profile.dailies, Arcade.day());
      note.push(streak + (streak === 1 ? "-day streak" : "-day streak"));
    }
    const fruitStat = rush ? hits + "/24" : hits;
    const replayText = mode === "remix" && currentChallenge === null ? "New course" : "Play again";
    $("result").innerHTML =
      '<div class="receipt"><span class="result-icon">' + icon(cleared || medal ? "trophy" : "basket") + '</span>' +
      '<p class="eyebrow">' + edition + '</p><h1 tabindex="-1" id="result-title">' + title + '</h1>' +
      '<p class="receipt-score">' + scoreLabel + '</p><p class="receipt-note">' + note.join(" · ") + '</p>' +
      '<dl class="receipt-detail"><div><dt>Fruit picked</dt><dd>' + fruitStat + '</dd></div>' +
      '<div><dt>Best combo</dt><dd>' + bestCombo + '</dd></div><div><dt>Misses</dt><dd>' + mistakes + '</dd></div></dl></div>' +
      '<div class="result-actions"><button type="button" class="button purple" id="replay">' + icon("play") + replayText + '</button>' +
      '<button type="button" class="button secondary" id="share">' + icon("share") + 'Share score</button>' +
      '<button type="button" class="button secondary home-action" id="back-home">' + icon("home") + 'Arcade</button></div>';
    $("replay").addEventListener("click", () => start(mode, replayText === "New course" ? null : seed, currentChallenge));
    $("share").addEventListener("click", () => shareScore(result, edition, value));
    $("back-home").addEventListener("click", goHome);
    showScreen("result", "result-title");
  }

  async function shareScore(result, edition, value) {
    const published = document.querySelector('meta[property="og:url"]')?.content;
    const url = new URL(published || location.href);
    url.search = new URLSearchParams({ mode: result.mode, seed: result.seed, score: value }).toString();
    url.hash = "";
    const summary = "🍊 OrangeBanana · " + edition + "\n" + scoreText(result.mode, value) +
      " · " + result.hits + " fruit picked\nCan you beat me on the same course?";
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: edition + " · OrangeBanana Arcade", text: summary, url: url.href });
        return;
      } catch (error) {
        if (error.name === "AbortError") return;
      }
    }
    const text = summary + "\n" + url.href;
    try {
      await navigator.clipboard.writeText(text);
      toast("Challenge copied. Send it to a friend!");
    } catch {
      $("share-text").value = text;
      $("share-dialog").showModal();
      $("share-text").select();
    }
  }

  function toast(text) {
    clearTimeout(toastTimer);
    $("toast").textContent = text;
    $("toast").hidden = false;
    toastTimer = setTimeout(() => { $("toast").hidden = true; }, 2800);
  }

  function tileAt(x, y) {
    return document.elementFromPoint(x, y)?.closest(".fruit-btn");
  }

  function moveDrag(event) {
    if (event.pointerId !== drag?.id) return;
    drag.image.style.left = event.clientX + "px";
    drag.image.style.top = event.clientY + "px";
    const tile = tileAt(event.clientX, event.clientY);
    if (tile === drag.tile) return;
    drag.tile?.classList.remove("drag-over");
    drag.tile = tile;
    tile?.classList.add("drag-over");
  }

  function clearDrag() {
    if (!drag) return;
    drag.image.remove();
    drag.tile?.classList.remove("drag-over");
    drag = null;
  }

  $("prompt-visual").addEventListener("pointerdown", (event) => {
    if (phase !== "play" || run.mode !== "classic" || !event.target.matches(".classic-sprite") || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    const image = event.target.cloneNode();
    image.className = "drag-fruit";
    image.setAttribute("aria-hidden", "true");
    document.body.append(image);
    drag = { id: event.pointerId, image, tile: null };
    $("prompt-visual").setPointerCapture(event.pointerId);
    moveDrag(event);
  });
  $("prompt-visual").addEventListener("pointermove", moveDrag);
  $("prompt-visual").addEventListener("pointerup", (event) => {
    if (event.pointerId !== drag?.id) return;
    const tile = tileAt(event.clientX, event.clientY);
    clearDrag();
    if (tile) choose(tile);
  });
  $("prompt-visual").addEventListener("lostpointercapture", clearDrag);
  $("prompt-visual").addEventListener("pointercancel", clearDrag);
  $("fruit-grid").addEventListener("click", (event) => {
    const tile = event.target.closest(".fruit-btn");
    if (tile) choose(tile);
  });
  document.addEventListener("keydown", (event) => {
    if (phase !== "play" || event.repeat || event.altKey || event.ctrlKey || event.metaKey || document.querySelector("dialog[open]")) return;
    if (!/^[1-4]$/.test(event.key)) return;
    const tile = $("fruit-grid").children[Number(event.key) - 1];
    if (tile) {
      event.preventDefault();
      choose(tile);
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (phase === "watch") {
      if (document.hidden) playbackId++;
      else playPattern();
    }
    if (!document.hidden) updateReset();
  });
  window.addEventListener("storage", (event) => {
    if (event.key === key) refreshHome();
  });

  for (const button of document.querySelectorAll("[data-play]")) {
    button.addEventListener("click", () => start(button.dataset.play));
  }
  $("play-challenge").addEventListener("click", () => start(challenge.mode, challenge.seed, challenge.target));
  $("quit").addEventListener("click", requestLeave);
  $("quit-dialog").addEventListener("close", () => {
    if ($("quit-dialog").returnValue === "leave" && phase !== "result") goHome();
  });
  $("brand").addEventListener("click", (event) => {
    event.preventDefault();
    if (phase === "home" || phase === "result") goHome();
    else requestLeave();
  });
  $("help").addEventListener("click", () => $("help-dialog").showModal());
  $("sound").addEventListener("click", () => {
    readProfile();
    profile.sound = !profile.sound;
    if (profile.sound) {
      unlockAudio();
      melody([[660, 0, .13]]);
    }
    saveProfile();
    updateSoundButton();
  });

  refreshHome();
  updateReset();
  setInterval(updateReset, 15000);
})();
