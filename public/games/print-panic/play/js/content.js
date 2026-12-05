/* Print Panic: all the words. Add jokes freely. */
(function (g) {
  'use strict';
  const PP = (g.PP = g.PP || {});

  // The calm instructor who explains each move the first time you meet it.
  const MOVES = {
    poke: { name: 'THE POKE', how: 'Tap the screen.', lore: 'Extend one finger. Any finger. We are not picky. Jab with quiet confidence.' },
    flick: { name: 'THE FLICK', how: 'Swipe through things.', lore: 'Imagine a crumb on your shirt. Now imagine the crumb owes you money.' },
    drag: { name: 'THE DRAG', how: 'Press and slide, anywhere.', lore: 'Place your thumb gently. Slide it like you are returning a library book at 2 a.m.' },
    yank: { name: 'THE YANK', how: 'Pull down, then let go.', lore: 'Grip an invisible steel sheet. Bend it. Believe in it. Release at the perfect moment.' },
    scrub: { name: 'THE SCRUB', how: 'Rub back and forth.', lore: 'Think of every greasy fingerprint you have ever left. Atone.' },
    twirl: { name: 'THE TWIRL', how: 'Draw circles.', lore: 'Stir a tiny, invisible soup. The soup is mechanical. The soup must be level.' },
    squeeze: { name: 'THE SQUEEZE', how: 'Hold. Then let go in time.', lore: 'Press and hold, as if keeping a lid on a bad idea. Know when to walk away.' },
    shake: { name: 'THE SHAKE', how: 'Shake your phone, or rub like mad.', lore: 'Hold your phone firmly. FIRMLY. We will not be buying you a new one.' },
  };

  const QUIPS = {
    load: { win: ['Mmm. Spaghetti. I mean filament.', 'Click. Whirr. Bliss.', 'It went in first try. Suspicious.'], lose: ['The extruder is chewing air.', 'Filament: 1. You: 0.', 'You fed the table.'] },
    supports: { win: ['Smooth as a peeled egg.', 'Only lost a little skin!', 'The supports never saw it coming.'], lose: ['The supports are family now.', 'That was structural. Emotionally.', 'It still looks like a scaffolding accident.'] },
    pop: { win: ['POP! Chef\'s kiss.', 'Airborne and loving it.', 'The satisfying one. Savor it.'], lose: ['Welded to the plate. Forever.', 'Your print has left the atmosphere.', 'Time to get the scary scraper.'] },
    level: { win: ['Level! Frame this moment.', 'The paper drags just right.', 'Bedward weeps with joy.'], lose: ['Printing in mid-air. Bold.', 'The nozzle is ploughing the bed.', 'It was level yesterday!'] },
    unclog: { win: ['SPLORT! Beautiful.', 'Flow restored. Dignity pending.', 'Acupuncture works.'], lose: ['Still constipated.', 'You stabbed everything but the hole.', 'The clog has tenure.'] },
    scrub: { win: ['So clean you could print on it.', 'Sparkle! Adhesion! Hope!', 'Who touched it? We know it was you.'], lose: ['Still smells like pizza.', 'That corner is going to lift.', 'Greasy. Tragically greasy.'] },
    spaghetti: { win: ['Saved 300g of noodles.', 'Reflexes of a paranoid parent.', 'Crisis averted!'], lose: ['Dinner is served.', 'It printed a whole wig.', 'Al dente.'], early: ['You cancelled a PERFECT print!', 'It was fine! IT WAS FINE!'] },
    strings: { win: ['De-cobwebbed.', 'Crisp. Clean. Barbershop.', 'The spider is unemployed.'], lose: ['Congrats on your haunted house.', 'Dry your filament, they said.', 'So. Much. Hair.'] },
    preheat: { win: ['Toasty perfection.', 'Goldilocks would approve.', 'Heat creep who?'], lose: ['Cold extrusion. Cold, cold shame.', 'It is on fire. Cool. Cool cool.', 'Smells like melting decisions.'] },
    dry: { win: ['Crispy dry!', 'No more popping noises.', 'The spool feels ten years younger.'], lose: ['Still a sponge.', 'Snap, crackle, string.', 'It needs a towel and therapy.'] },
    cat: { win: ['The cat will remember this.', 'Print defended!', 'Not today, Sir Knocksalot.'], lose: ['It looked you in the eye while doing it.', 'Gravity test: passed.', 'The cat has opinions about your vase.'] },
    color: { win: ['Excellent taste.', 'Bedward is fabulous.', 'Exactly the shade of panic requested.'], lose: ['"I SAID what I said."', 'Bedward is not mad, just disappointed.', 'That one clashes with everything.'] },
    rewind: { win: ['No tangles. A miracle.', 'Spool tamed.', 'Wound tighter than your schedule.'], lose: ['A bird has moved into it.', 'Knot a chance.', 'That is a macrame project now.'] },
    firstlayer: { win: ['THAT FIRST LAYER. Look at it.', 'Art. Pure art.', 'Strangers online will upvote this.'], lose: ['Abstract. Very abstract.', 'The first layer is a suggestion now.', 'Back to the glue stick.'] },
    monster: { win: ['The monster has been al-dented.', 'Your Benchy lives!', 'Marinara in peace.'], lose: ['It took the boat.', 'You are one with the noodle.', 'Bon appetit, monster.'] },
  };

  Object.assign(QUIPS, {
    snooze: { win: ['Nine more minutes. Glorious.', 'The clock has been silenced.', 'Future you can deal with it.'], lose: ['You are up. Violently.', 'The neighbors are up too.', 'BRRRRRRRING.'] },
    teeth: { win: ['Minty! Dazzling!', 'The dentist weeps with pride.', 'You could blind a pilot.'], lose: ['Fuzzy teeth. Brave choice.', 'Breath: weaponized.', 'Something is still living in there.'] },
    potty: { win: ['Flawless aim. Flushed with pride.', 'Not a drop! Marry this person.', 'WHOOOOSH.'], lose: ['You forgot to flush. Animal.', 'Still sitting there. Waiting.', 'The handle misses you.'], puddle: ['The floor did not need that.', 'Aim is a suggestion, apparently.', 'Someone has to mop that. It is you.'] },
    pants: { win: ['Pants! On the first try-ish!', 'One leg at a time, like a champion.', 'Zipped and legal.'], lose: ['Pantsless in the hallway.', 'You are wearing one pant.', 'Shorts weather, then. In January.'] },
    socks: { win: ['A MATCHING PAIR. Call the news.', 'The dryer is furious.', 'Cozy symmetry.'], lose: ['Mismatched. People will talk.', 'The other one is in another dimension.', 'Barefoot it is.'], mismatch: ['Those are not even friends.', 'Close. Horribly close.', 'Your feet are confused.'] },
    shirt: { win: ['RADICAL.', 'So rad it should be illegal.', 'Instant +10 charisma.'], lose: ['Still shirtless. Bold.', 'Too many options. Froze up.', 'The closet wins.'], lame: ['You wore THAT? On purpose?', 'Instantly 40 years older.', 'The coolness has left your body.'] },
    shoes: { win: ['Left is left! Right is right!', 'Laced and ready.', 'Those feet are going places.'], lose: ['Crocs of shame.', 'Socks in the driveway today.', 'One shoe. Very mysterious.'] },
    fiber: { win: ['Down the hatch. Regularity achieved.', 'Smooth operator.', 'Your colon sends its regards.'], lose: ['Lumpy. So lumpy.', 'You forgot your fiber. Consequences loom.', 'That is a glass of sand.'], cement: ['It is a brick now.', 'You can build a house with that.', 'Spoon is permanent.'] },
    ignition: { win: ['VROOM VROOM, baby.', 'She purrs!', 'First try-ish.'], lose: ['Click. Click. Nothing.', 'The car chose to sleep in.', 'Did you leave the lights on?'], grind: ['SKRRRRRKKK!', 'That noise cost four hundred dollars.', 'The starter has resigned.'] },
    backout: { win: ['Out clean! The gnomes cheer.', 'Like a professional valet.', 'Not even a scratch.'], lose: ['Trash day is ruined.', 'The mailbox had a family.', 'That is coming out of the deductible.'] },
    drive: { win: ['Smooth commute!', 'Every duck survived.', 'Blinkers and everything.'], lose: ['Fender, meet bender.', 'The ducks are pressing charges.', 'Traffic: now caused by you.'] },
    drivethru: { win: ['COFFEE SECURED. You are unstoppable.', 'Not one drop. Legendary.', 'The day may now begin.'], lose: ['No coffee. Only suffering.', 'Out of time at the window. Awkward.', 'The car behind is honking.'], order: ['"Ma\'am, sir, this is a drive-thru."', 'You got a pickle smoothie.', 'The barista gave up on you.'], spill: ['Your lap is now a latte.', 'The floor mats are caffeinated.', 'It is everywhere. It is hot.'] },
  });

  const BOSS_INTRO = {
    firstlayer: 'THE FIRST LAYER',
    monster: 'THE SPAGHETTI MONSTER',
    drivethru: 'THE DRIVE-THRU',
  };

  // "My Day" runs
  const DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
  const dayName = (day) => DAYS[(day - 1) % 7] + (day > 7 ? ' AGAIN' : '');
  const MORNING_LINES = ['Your alarm has opinions.', 'You have to do ALL of that again.', 'Hump day. Brace yourself.', 'So close. So tired.', 'Fri-yay! Allegedly.', 'You work weekends now.', 'Rest day is a myth.'];
  const WORK_LINE = 'Coffee in hand. Now print.';

  const RANKS = [
    [0, 'Unboxer'],
    [4, 'Benchy Botcher'],
    [8, 'Spaghetti Chef'],
    [13, 'Glue Stick Enjoyer'],
    [18, 'Support Wrangler'],
    [25, 'Layer Whisperer'],
    [33, 'Nozzle Wizard'],
    [45, 'THE PRINTFATHER'],
  ];
  const rankFor = (score) => RANKS.filter((r) => score >= r[0]).pop()[1];

  const OVER_LINES = [
    'Bedward needs a lie down.',
    'Have you tried turning your thumbs off and on again?',
    'Out of spools. Out of excuses.',
    'The print farm has revoked your key card.',
    'Somewhere, a forum post is being written about you.',
    '97% complete. Emotionally.',
  ];

  const FASTER = ['FEED RATE UP!', 'SPEEDY BOI!', 'SILENT MODE: OFF', 'LUDICROUS MODE!'];

  // Shown under the difficulty selector on the menu
  const DIFFICULTY_TAGS = {
    newb: '5 spools. A gentle feed rate. Bedward believes in you.',
    normal: '4 spools. It gets mean, then it gets weird.',
    ultra: '3 spools. Starts fast. Mistakes cost extra. Why.',
  };

  const TWISTS = {
    flip: { name: 'UPSIDE DOWN', how: 'Somebody mounted the printer wrong.' },
    sway: { name: 'BED SLINGER', how: 'The whole bench is rocking.' },
    spin: { name: 'LOOSE BOLT', how: 'Everything is wobbling in circles.' },
    tiny: { name: 'MINI PRINTER', how: 'It shrank, and it will not hold still.' },
    smoke: { name: 'SOMETHING IS BURNING', how: 'Peek through the smoke.' },
    flicker: { name: 'POWER FLICKER', how: 'Remember where things were.' },
    paw: { name: 'HELPFUL CAT', how: 'Tap the paw to shove it off.' },
  };

  // Announced on the round where a penalty rule switches on
  const STAKES = {
    flawless: 'Boss spools now need a flawless round',
    bossDouble: 'Failing a boss now costs 2 spools',
    allDouble: 'EVERY miss now costs 2 spools',
  };

  PP.content = { MOVES, QUIPS, BOSS_INTRO, RANKS, rankFor, OVER_LINES, FASTER, DIFFICULTY_TAGS, TWISTS, STAKES, dayName, MORNING_LINES, WORK_LINE };
})(typeof window !== 'undefined' ? window : globalThis);
