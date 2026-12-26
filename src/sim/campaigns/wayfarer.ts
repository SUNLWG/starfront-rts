import type { Mission } from '../campaign';

/**
 * The Wayfarer campaign, in play order.
 *
 * Five missions on the road: walk off a spent seam, raid for stores, bargain
 * the relay's power cell, outrun the storm, and hold the last ferry. Concord
 * and Tessellate tell the same days from their own sides.
 */
export const WAYFARER_CAMPAIGN: Mission[] = [
  {
    id: 'nothing-is-home',
    name: 'Nothing Is Home',
    tagline: 'Walk the Caravan off the spent seam',
    faction: 'wayfarer',
    mapType: 'ashfall',
    seed: 1317,
    briefing: [
      'The Low Spoon seam is finished. It has been finished for a week, and everyone has been pretending otherwise, because the relay on the ridge went quiet eleven days ago and nobody wanted to be the one to say we are on our own.',
      'Old Marrow has said it. Pack the Caravan and walk it to fresh ground at least twelve tiles out. Something glassy has started growing up through the old cuts, and it does not like the sound of our drills.',
      'Packing up costs 75 lumen and you start with none, so put a porter on the lumen vent first; our porters haul more per trip than anyone else’s, so it will not take long. Then select the Caravan, press P to fold it up, and right-click fresh ground; it anchors itself when it arrives (P plants it early). A walking Caravan trains nothing and takes no cargo, so the trip is the dangerous part. Keep it short and keep a few guns beside it.',
    ],
    // The first enemy wave launches here, just after the radio warns of it.
    firstWaveAt: 120,
    objective: { kind: 'relocate', text: 'Anchor the Caravan 12 tiles from the spent seam', tiles: 12 },
    enemies: [{ faction: 'tessellate', difficulty: 'cadet' }],
    transmissions: [
      { at: 5, from: 'Old Marrow', text: 'Nobody cries over a hole in the ground. Load up. We have walked away from better seams than this.' },
      { at: 40, from: 'Tamsin', text: 'Fresh scrap glinting past the ridge. Twelve, thirteen tiles out. Bring the kettle.' },
      { at: 115, from: 'Tamsin', text: 'Something’s growing out of the old cuts. Glass, Marrow. Humming glass. And it’s coming this way.' },
      { at: 150, from: 'The Chorus', text: 'Small loud ones. You are drilling through a street we remember. Please stop.' },
      { at: 210, from: 'Old Marrow', text: 'Don’t bleed for a hole we’ve already emptied. Get the wheels turning.' },
      { at: 300, from: 'Tamsin', text: 'Relay on the ridge is still dark. Whoever used to talk on it isn’t talking.' },
      { at: 420, from: 'Old Marrow', text: 'If you’re still sitting on that seam, you’re sitting on nothing. Walk.' },
    ],
    debrief:
      'The Caravan creaked onto new ground and the porters were mining before the wheels stopped. That night the Ferryman’s word came up the canyon: an ash storm is building in the west, big enough to bury the valley, and his ferry is the only way out. Marrow counted the stores and did not like the number.',
  },
  {
    id: 'lean-pickings',
    name: 'Lean Pickings',
    tagline: 'Raid two Concord depots for stores',
    faction: 'wayfarer',
    mapType: 'ashfall',
    seed: 1321,
    briefing: [
      'Forty wagons, a long walk to the ferry, and food for half of it. Concord salvage crews have set up two forward depots on the old tram line, and their stacks are fat with rations, coolant and tyres.',
      'Marrow’s rule is that we do not take from people who are short. Concord is not short. Level both depots and the stores are ours to carry off. The Kettle clan’s caravan is riding with us; they are hungrier than we are and twice as loud.',
      'Concord structures shrug off a quarter of every hit, so pinpricks will not bring a depot down. Raise a Workshop, mass Drifters and Ramblers, and use your quicker wheels to hit one depot with everything before the other can send help.',
    ],
    // The first enemy wave launches here, just after the radio warns of it.
    firstWaveAt: 230,
    objective: { kind: 'destroyHQ', text: 'Level both Concord salvage depots' },
    enemies: [
      { faction: 'concord', difficulty: 'cadet' },
      { faction: 'concord', difficulty: 'cadet' },
    ],
    allies: [{ faction: 'wayfarer', difficulty: 'cadet' }],
    transmissions: [
      { at: 6, from: 'Old Marrow', text: 'Two depots, both full, both guarded by people who think a fence is a wall. Mind the ones with rifles.' },
      { at: 60, from: 'Tamsin', text: 'Counted their stacks. Rations, coolant, tyres. Tyres, Marrow.' },
      { at: 120, from: 'Tamsin', text: 'Their radios keep asking about a power cell. Asking very specifically.' },
      { at: 180, from: 'Quartermaster Bek', text: 'Bek to Marshal: forward depots reporting losses to “locals”. Requesting permission to stop being polite.' },
      { at: 205, from: 'Sergeant Hale', text: 'Hale to depot two. Dust on the tram line, low and fast. If that’s a caravan, I want it stopped.' },
      { at: 225, from: 'Tamsin', text: 'That was their channel. Lancers forming up at both depots. Pull the porters in.' },
      { at: 268, from: 'Tamsin', text: 'The Kettle clan went in early, as always. Somebody help them before they make it a point of pride.' },
      { at: 300, from: 'Old Marrow', text: 'Pick one wall and keep hitting it. A building that shrugs still falls if you don’t stop.' },
    ],
    debrief:
      'We left the tram line with three wagons of rations and a stack of Concord tyres. We also left Marshal Oduya two burning depots and a good look at our wheel tracks. Her quartermaster has worked out what hums in the lead Caravan: the power cell their relay has been missing for three generations.',
  },
  {
    id: 'two-buyers',
    name: 'Two Buyers',
    tagline: 'Show both bidders an escort worth fearing',
    faction: 'wayfarer',
    mapType: 'fortress',
    seed: 1330,
    briefing: [
      'Everybody wants the cell now. Concord sent a runner with a fair offer; he went home with a dented helmet and the word “no”, which is a shame, because Marrow was going to say yes eventually. The lattice sent something stranger: an Archivist-shard that sat by our fire all night asking for names.',
      'You do not sell to people who think they can simply take it. Before Marrow sits down with either of them, draw up an escort big enough to make both sides do arithmetic.',
      'An army only counts while it is alive. Build two Workshops and keep a Bivouac ahead of your supply, and keep the escort at home behind a Picket or two instead of spending it on the first fight that comes along.',
    ],
    // The first enemy wave launches here, just after the radio warns of it.
    firstWaveAt: 175,
    objective: { kind: 'army', text: 'Field an escort of 64 army supply', supply: 64 },
    enemies: [
      { faction: 'concord', difficulty: 'veteran' },
      { faction: 'tessellate', difficulty: 'cadet' },
    ],
    transmissions: [
      { at: 6, from: 'Old Marrow', text: 'Two buyers, one cell. The trick is to look like you’d cost more than it’s worth.' },
      { at: 50, from: 'Archivist-shard', text: 'We do not wish to buy. We wish to listen. The cell remembers how the mast sounded. So do we.' },
      { at: 110, from: 'Marshal Oduya', text: 'Oduya to the caravan elder. My offer stands. My patience is a separate line item, and it is running low.' },
      { at: 175, from: 'Tamsin', text: 'Concord out of the south gate. Lancers, a lot of them. They are not coming to haggle.' },
      { at: 215, from: 'Facet Ninth', text: 'Our outer edge is drifting toward your workshops. It is young. It mistakes noise for threat.' },
      { at: 240, from: 'Tamsin', text: 'Concord hit the rearguard camp on the south seam. Everyone got out. The wagons didn’t.' },
      { at: 255, from: 'Old Marrow', text: 'Bigger. When they look at us I want them counting.' },
    ],
    debrief:
      'Concord burned the rearguard camp, but nobody could get past the escort on the road, so both buyers had to sit down. Marrow walked into Oduya’s lines alone with the cell on his back and walked out with a deal; that evening he poured tea for the Archivist-shard and made it the same deal. The cell goes into the relay, and its beacon guides Concord’s ships out, sings the city back to the lattice, and gives the Ferryman a light to steer by. Everyone wins, Marrow says, provided everyone outlives the storm.',
  },
  {
    id: 'where-the-road-was',
    name: 'Where the Road Was',
    tagline: 'Hold the road head while the column squeezes through',
    faction: 'wayfarer',
    mapType: 'canyon',
    seed: 1340,
    briefing: [
      'The storm wall moved faster than the Ferryman promised. Ash is filling the canyon road, and forty wagons have to pass a gap made for twelve, one at a time. Tamsin is carrying the cell up the north cut to the mast while Concord makes noise on the launch road.',
      'Not everyone heard about the deal. A Concord drill company has stopped answering Oduya’s calls, and the lattice’s outer facets are still growing toward anything that hums. Both are coming for the road head.',
      'Hold it for seven minutes. You do not have to win, only stand. Put Pickets at the narrows, keep your troops just behind them with a Tinker or two to patch the wounded, and do not chase anything past your own line.',
    ],
    objective: { kind: 'survive', text: 'Hold the road head for 7 minutes', seconds: 420 },
    enemies: [
      { faction: 'concord', difficulty: 'warlord' },
      { faction: 'tessellate', difficulty: 'veteran' },
    ],
    startScrap: 800,
    startLumen: 200,
    transmissions: [
      { at: 6, from: 'Old Marrow', text: 'Seven minutes to get forty wagons through a gap made for twelve. Nobody panics, nobody stops.' },
      { at: 70, from: 'Tamsin', text: 'I’ve got the cell. Going up the north cut while Concord makes a racket on the launch road. Don’t wait for me.' },
      { at: 160, from: 'The Ferryman', text: 'Storm’s on the western rim. Every wagon you get through, I take across. Every one you don’t, I can’t.' },
      { at: 270, from: 'Facet Ninth', text: 'The Chorus has made its peace with you. Our outer facets have not heard it yet. We are sorry for what reaches you.' },
      { at: 320, from: 'Tamsin', text: 'Drill rigs coming down the ridge. Concord colours, but they aren’t answering Oduya. Glass coming up behind them.' },
      { at: 365, from: 'Old Marrow', text: 'Most of the column is through. Hold the line where it is. Nobody chases.' },
      { at: 400, from: 'Tamsin', text: 'Cell’s seated. Hear that? The relay’s talking again.' },
    ],
    debrief:
      'The last wagon scraped through as the ash buried the road behind it. Up on the ridge the relay is speaking for the first time since it went quiet, and its beacon points three ways at once: Concord’s launch field, the lattice’s archive, and the Ferryman’s landing at the canyon mouth. One crossing left.',
  },
  {
    id: 'last-ferry',
    name: 'Last Ferry',
    tagline: 'Clear the landing so the last caravan can cross',
    faction: 'wayfarer',
    mapType: 'canyon',
    seed: 1352,
    briefing: [
      'The ferry is cabled and the relay’s light is good. The Ferryman can take every caravan across before the storm lands, but not while anyone is fighting over the bank he is loading from.',
      'The rogue drill company, with every rig it walked off with, wants the landing for scrap, and the lattice’s outer facets are swarming toward the beacon. Marshal Oduya has lent us Sergeant Hale’s detachment to hold the flank while her ships load. Drive both enemies off the canyon for good.',
      'This is the last fight, so spend everything. Get a Loomworks up early for Lofters and Bracebacks, and finish one enemy before turning on the other. Once you start on the lattice, do not let up: crystal mends when it is left alone.',
    ],
    objective: { kind: 'destroyAll', text: 'Clear the landing of every enemy' },
    enemies: [
      { faction: 'concord', difficulty: 'warlord' },
      { faction: 'tessellate', difficulty: 'veteran' },
    ],
    allies: [{ faction: 'concord', difficulty: 'veteran' }],
    startScrap: 600,
    startLumen: 150,
    transmissions: [
      { at: 6, from: 'The Ferryman', text: 'Cable’s tight, deck’s clear, light’s good. I’ll take them across as fast as you clear the bank.' },
      { at: 50, from: 'Sergeant Hale', text: 'Hale here. The Marshal says your flank is our flank until the ships are up. Don’t make me regret the paperwork.' },
      { at: 160, from: 'The Chorus', text: 'We are copying the city out of the mast, shelf by shelf. The ones fighting you have not heard us. Break them gently.' },
      { at: 230, from: 'Quartermaster Bek', text: 'First ships climbing on the beacon. Whoever lent us that cell, thank you. I’d like a receipt.' },
      { at: 290, from: 'Tamsin', text: 'Drill rigs on the landing road, glass behind the mast. Both of them want the bank we’re standing on.' },
      { at: 340, from: 'Old Marrow', text: 'I go on the last boat. That’s how it’s done. Clear the bank and I’ll wave from the middle of the river.' },
      { at: 390, from: 'The Ferryman', text: 'Storm’s on the water. Whatever’s still on this bank soon stays on it.' },
    ],
    debrief:
      'The bank went quiet, and the last caravan rolled onto the ferry with Old Marrow on the tailgate, waving at nobody in particular. Behind them Concord’s ships climbed out on the beacon, and later, from the far bank, they watched the mast go dark: the lattice had finished copying the city and had no more need of it. The storm took the valley that night. By then the Wayfarers were on the far bank, arguing about where to walk next.',
  },
];
