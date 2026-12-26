import type { Mission } from '../campaign';

/**
 * The Tessellate campaign, in play order.
 *
 * The same eleven days as the Concord and Wayfarer campaigns, seen from the
 * lattice that grew out of the buried city's archive. It does not want the
 * relay for navigation or for power. It wants it because the relay is the
 * last place the city's people are remembered.
 */
export const TESSELLATE_CAMPAIGN: Mission[] = [
  {
    id: 'the-lattice-wakes',
    name: 'The Lattice Wakes',
    tagline: 'Grow before the silence is noticed',
    faction: 'tessellate',
    mapType: 'ashfall',
    seed: 1201,
    briefing: [
      'For four hundred years the relay has sung the same thing down into the ash: the names of the people who lived here, on a loop, eleven seconds long. Eleven days ago it stopped. We noticed on the first day. We have been deciding what to do for the other ten.',
      'We are not large enough to decide anything. Grow. Raise a Crucible to shape defenders, then a Conflux to think with, and keep eight motes working to feed them both.',
      'Concord drill teams are already on the surface above the archive. They do not know we are here, but they will find us within minutes. When they come, Shards hit from just beyond the reach of their Lancers.',
    ],
    // The first enemy wave launches here, just after the radio warns of it.
    firstWaveAt: 200,
    objective: {
      kind: 'build',
      text: 'Grow a Conflux and have 8 motes',
      defId: 'conflux',
      count: 1,
      workers: 8,
    },
    enemies: [{ faction: 'concord', difficulty: 'cadet' }],
    startScrap: 200,
    transmissions: [
      { at: 6, from: 'The Chorus', text: 'Listen. Under the wind. Nothing. There should be names there, and there is nothing.' },
      { at: 30, from: 'Facet Ninth', text: 'Motes are slow, but they do not tire. Most on scrap; two or three on lumen, or the Conflux will never set.' },
      { at: 60, from: 'Archivist-shard', text: 'Surface vibration, regular, mechanical. Concord drills, coring for scrap one layer above the reading rooms.' },
      { at: 85, from: 'The Chorus', text: 'Their radio is very loud. A woman named Oduya wants the relay to guide ships out before a storm. She calls it a beacon. It is the last place the names are kept.' },
      { at: 190, from: 'Facet Ninth', text: 'A Concord patrol is walking toward our seam, looking at the crystal like it is ore. Have Shards out of the Crucible before they arrive.' },
    ],
    debrief:
      'The Conflux hums. For the first time in four hundred years we can think in more than one place at once — and the first thing we think is that the Concord drills are a single wall away from the archive.',
  },
  {
    id: 'drills-in-the-archive',
    name: 'Drills in the Archive',
    tagline: 'Break the Concord Forges',
    faction: 'tessellate',
    mapType: 'canyon',
    seed: 1214,
    briefing: [
      'The Concord drill line has reached the archive’s upper stacks. Every core they pull is a shelf of names ground into scrap and loaded onto a hauler. They have no idea what they are mining. That does not make it stop.',
      'We will not chase them off the valley. We will take away their ability to protect the drills. Destroy every Forge in the gorge and the rest of their line will pull back to the Depot on its own.',
      'Shards outrange Lancers, and we mend out of combat. Fight, step back, let the lattice close, fight again. Bulwarks will slow us — go around them, not through them. And every Shard bolt refracts on into a second soldier standing close to the first, so let their columns bunch up before you open fire.',
    ],
    // The first enemy wave launches here, just after the radio warns of it.
    firstWaveAt: 145,
    objective: { kind: 'destroyRole', text: 'Destroy every Concord Forge', role: 'Military' },
    enemies: [{ faction: 'concord', difficulty: 'cadet' }],
    startScrap: 600,
    transmissions: [
      { at: 8, from: 'Archivist-shard', text: 'Shelf 4,112 lost. It held a bakery’s accounts and a child’s letter to a grandmother. We had not finished reading it.' },
      { at: 60, from: 'The Chorus', text: 'Concord call us “the crystal problem” on their command net. Quartermaster Bek is asking how much we weigh.' },
      { at: 135, from: 'Facet Ninth', text: 'Their first column is forming at the Forge. Spikes at the gorge mouth will thin it before it reaches the motes.' },
      { at: 180, from: 'Facet Ninth', text: 'Pull wounded Shards back past the Spikes. Give them a moment out of the fire and they will be whole again.' },
      { at: 230, from: 'Archivist-shard', text: 'Western instruments report pressure falling. A storm wall, three hundred metres of ash, moving east. The Concord were right about that.' },
      { at: 300, from: 'The Chorus', text: 'The drilling has not stopped. Somewhere there is still a Forge. Find it.' },
    ],
    debrief:
      'The Forges are slag and the drill line has gone silent above the stacks. Marshal Oduya has pulled her people back to the Depot to plan an evacuation. The storm wall has moved eleven kilometres closer, and the relay still says nothing.',
  },
  {
    id: 'shardfall',
    name: 'Shardfall',
    tagline: 'Harvest the seam before it is buried',
    faction: 'tessellate',
    mapType: 'archipelago',
    seed: 1229,
    briefing: [
      'To hold a copy of the archive we need more of ourselves than we have ever been, and the lattice grows on metal. The richest scrap left in the valley is an old foundry district on the shelf islands, under the edge of the coming storm.',
      'Concord wants the same islands to build their evacuation ships, and they are no longer pretending to be polite about it. Mine 6,000 scrap before they can stop you.',
      'Spread out. One Seedcore cannot mine this much ground. A second Seedcore on another island doubles the harvest and halves what a single raid can take from you.',
    ],
    // The first enemy wave launches here, just after the radio warns of it.
    firstWaveAt: 115,
    objective: { kind: 'gather', text: 'Mine 6,000 scrap', scrap: 6000 },
    enemies: [{ faction: 'concord', difficulty: 'warlord' }],
    transmissions: [
      { at: 10, from: 'Facet Ninth', text: 'The islands taste of old foundries. Good scrap, deep down. Start the motes.' },
      { at: 60, from: 'Archivist-shard', text: 'Ash is already falling on the western bridges. We have less time here than the numbers say.' },
      { at: 110, from: 'The Chorus', text: 'Concord raiders on the near bridge. They are not coming for the Seedcore. They are coming for the motes.' },
      { at: 160, from: 'Facet Ninth', text: 'The lattice is heavier now. We can feel ourselves thinking in places we have never been.' },
      { at: 210, from: 'The Chorus', text: 'Caravan smoke to the south, moving fast. Wayfarers. They are carrying something that hums at the relay’s frequency.' },
      { at: 260, from: 'Archivist-shard', text: 'Do not chase raiders across the bridges. Wounded crystal mends. A buried seam does not.' },
    ],
    debrief:
      'The seam is stripped and the lattice is three times the size it was. Facet Ninth has traced the humming: the Wayfarers are carrying a power cell, old and warm, exactly the shape the relay is missing.',
  },
  {
    id: 'the-ferrymans-terms',
    name: 'The Ferryman’s Terms',
    tagline: 'Stand with the caravans against Concord',
    faction: 'tessellate',
    mapType: 'fortress',
    seed: 1237,
    briefing: [
      'The Wayfarers will not sell the cell. Old Marrow says it has carried the caravans for three generations, and their last crossing is the canyon ferry, before the storm closes it.',
      'So we asked a different question. The Ferryman cannot cross the canyon blind once the ash comes in; he needs a light to steer by. Put the cell in the mast and the relay sings again: a beacon for his ferry, and the names for us. His price is that we keep Concord off the caravans until the road to the mast is clear.',
      'Concord has decided to take the cell by force: two companies, one dug in on each side of the fortress road. Level their Depots and there is no one left to take it. The caravans will fight beside you, but they are not soldiers. Do not let them carry this alone.',
    ],
    // The first enemy wave launches here, just after the radio warns of it.
    firstWaveAt: 115,
    objective: { kind: 'destroyHQ', text: 'Destroy every Concord Depot' },
    enemies: [
      { faction: 'concord', difficulty: 'veteran' },
      { faction: 'concord', difficulty: 'veteran' },
    ],
    allies: [{ faction: 'wayfarer', difficulty: 'veteran' }],
    transmissions: [
      { at: 8, from: 'Old Marrow', text: 'Never thought I’d share a fire with a rock that talks. Keep your edges off my porters and we’ll get along.' },
      { at: 75, from: 'Tamsin', text: 'Scouted their line. Kestrels over the Arsenal, Juggernauts behind the Bulwarks. They mean it this time.' },
      { at: 105, from: 'Facet Ninth', text: 'Concord’s first column is gathering at their Forges. The caravans are closer to it than we are.' },
      { at: 160, from: 'The Chorus', text: 'Marrow’s people sing while they fight. They do not know the relay song. We are teaching them a little of it.' },
      { at: 210, from: 'The Ferryman', text: 'Ferry’s cabled. Cell goes up the mast the minute that road is clear, and I steer home by its light. That was the deal, and I keep deals.' },
      { at: 270, from: 'Archivist-shard', text: 'Ash on every sensor. The storm is at the western rim. End this.' },
    ],
    debrief:
      'The Depots are broken and Concord has stopped asking for the cell. Marshal Oduya has sent one message on an open channel: her ships need the relay lit to find a way out, and she will not stand in the way of anyone who lights it. Tamsin has carried the cell up the mast.',
  },
  {
    id: 'what-the-relay-remembers',
    name: 'What the Relay Remembers',
    tagline: 'Hold the mast while the archive is copied',
    faction: 'tessellate',
    mapType: 'ashfall',
    seed: 1252,
    briefing: [
      'The cell is in the mast. The relay is singing again — the names, eleven seconds long, over and over — and we are copying all of it, every shelf the drills did not reach, into ourselves. It will take nine minutes.',
      'Not every Concord crew got the Marshal’s message, or believes it. Rogue drill companies want the mast torn down for scrap before the storm, and they are coming from both sides of the valley.',
      'Do not go out to meet them. Build Spikes, keep Obelisks behind them, and let the lattice mend between waves. Nine minutes. Then the city lives somewhere the ash cannot reach.',
    ],
    // The first enemy wave launches here, just after the radio warns of it.
    firstWaveAt: 95,
    objective: { kind: 'survive', text: 'Hold the mast for 9 minutes while the archive is copied', seconds: 540 },
    enemies: [
      { faction: 'concord', difficulty: 'veteran' },
      { faction: 'concord', difficulty: 'veteran' },
    ],
    startScrap: 600,
    startLumen: 150,
    transmissions: [
      { at: 5, from: 'The Chorus', text: 'There. Do you hear it? Shelf one. A man named Halloran Vey, who kept bees on a roof.' },
      { at: 90, from: 'Facet Ninth', text: 'Two drill companies converging. The first will reach the outer Spikes in under a minute.' },
      { at: 180, from: 'Archivist-shard', text: 'One third copied. The schools, the tram schedules, a quarrel about a fountain that lasted sixty years.' },
      { at: 240, from: 'Marshal Oduya', text: 'Lattice, this is Oduya. Those crews aren’t mine anymore. My ships are plotting out on your beacon. Keep it lit.' },
      { at: 290, from: 'Facet Ninth', text: 'Juggernauts in the second wave. Keep the Obelisks behind the Spikes and let them break on the line.' },
      { at: 420, from: 'The Ferryman', text: 'Light’s good. Last caravan’s on the deck and we’re casting off. Whatever you’re saving in there, rock, save it well.' },
      { at: 500, from: 'The Chorus', text: 'The last shelf. We are reading it now. We will not let it stop in the middle.' },
    ],
    debrief:
      'Nine minutes, and the archive is ours to carry. Concord’s ships climb out on the relay’s beacon; the last ferry clears the canyon as the storm closes behind it. The valley goes under the ash, and somewhere inside the lattice a man named Halloran Vey is keeping bees on a roof, eleven seconds at a time, forever.',
  },
];
