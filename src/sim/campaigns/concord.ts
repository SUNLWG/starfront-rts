import type { Mission } from '../campaign';

/**
 * The Concord campaign, in play order.
 *
 * Concord's side of the relay story: a salvage outfit that needs the dead mast
 * to guide its evacuation ships out before the ash storm closes the valley.
 * It runs alongside the Tessellate and Wayfarer campaigns — same events, same
 * order, seen from the launch field.
 */
export const CONCORD_CAMPAIGN: Mission[] = [
  {
    id: 'first-light',
    name: 'Dead Air',
    tagline: 'Make camp under the silent relay',
    faction: 'concord',
    mapType: 'ashfall',
    seed: 1101,
    briefing: [
      'The relay went silent eleven days ago. Without its beacon, the nine evacuation ships waiting at Halden Yard cannot find a way up through the ash ceiling — and a storm building in the west will bury this valley within weeks.',
      'Marshal Oduya is sending you in as the forward detachment. Make camp near the mast and raise an Arsenal so Quartermaster Bek’s technicians can open the housing and find out what killed it.',
      'Half the landing crates went into a sinkhole on the drop, so you start lean. Train drones until you have eight. The Arsenal needs a Forge standing first and 80 lumen, so put a couple of drones on the glowing seams.',
    ],
    objective: { kind: 'build', text: 'Build an Arsenal and keep 8 drones working', defId: 'arsenal', count: 1, workers: 8 },
    firstWaveAt: 150,
    enemies: [{ faction: 'tessellate', difficulty: 'cadet' }],
    startScrap: 0,
    transmissions: [
      { at: 20, from: 'Quartermaster Bek', text: 'Crates two through six are somewhere under us. You have what is on the pallet. Spend it on drones.' },
      { at: 40, from: 'Sergeant Hale', text: 'Mast is dead quiet. No beacon, no carrier wave. Not smashed, either. Just off.' },
      { at: 70, from: 'Quartermaster Bek', text: 'Reminder: no Arsenal without a Forge. Do not ask me why. Ask whoever wrote the manual.' },
      { at: 95, from: 'Unknown signal', text: 'You are standing on someone. Please lift your feet.' },
      { at: 110, from: 'Sergeant Hale', text: 'Crystal on the east ridge that was not there this morning. It is moving toward us.' },
      { at: 122, from: 'Marshal Oduya', text: 'If it walks, it is hostile until it says otherwise. Lancers between it and the drones.' },
    ],
    debrief:
      'Bek’s techs got the housing open before the crystals reached it. The relay is not broken, it is starved: its main cell was pulled out long ago, and it has been running on a reserve that finally ran dry eleven days back. Whatever is growing on the ridge wants the mast as badly as we do.',
  },
  {
    id: 'hold-the-line',
    name: 'Hold the Line',
    tagline: 'Keep the gorge crossing for seven minutes',
    faction: 'concord',
    mapType: 'canyon',
    seed: 1104,
    briefing: [
      'The crystals answered our camp by growing. They call themselves Tessellate, they speak as “we”, and they are pushing through the gorge toward the mast. The only road for Bek’s survey teams runs over the crossing you are sitting on.',
      'A relief column from Halden Yard is seven minutes out. You do not need to win this. You need to still be holding the crossing when it arrives.',
      'You have 600 scrap banked. Get a Forge up, then Bulwarks at the mouth of the crossing (Concord plating takes a quarter less damage) with Lancers behind them. Lattice units heal once they get out of a fight, so do not chase the wounded ones into the open.',
      'Salvage rights apply on the crossing: every lattice body that breaks near your structures pays half its scrap back to the crews. Make the lattice come to your Bulwarks, and let the wreckage pay for the next one.',
    ],
    objective: { kind: 'survive', text: 'Hold the crossing for seven minutes', seconds: 420 },
    enemies: [
      { faction: 'tessellate', difficulty: 'veteran' },
      { faction: 'tessellate', difficulty: 'cadet' },
    ],
    startScrap: 600,
    transmissions: [
      { at: 8, from: 'Marshal Oduya', text: 'Relief column is rolling. Seven minutes. Bulwarks on the crossing, not in the back yard.' },
      { at: 60, from: 'Sergeant Hale', text: 'Crystals fix themselves if you let them limp off. So do not let them limp off.' },
      { at: 115, from: 'Quartermaster Bek', text: 'Old tread marks baked into the mast housing floor. Six axles. Caravan wheels. Somebody drove off with that cell.' },
      { at: 215, from: 'Facet Ninth', text: 'We do not want your bridge. We want you to stop walking on the dead.' },
      { at: 285, from: 'Sergeant Hale', text: 'Big push forming on the far side of the gorge. Everyone on the line, now.' },
      { at: 390, from: 'Marshal Oduya', text: 'Thirty seconds. The column is on the ridge. Do not give it back now.' },
    ],
    debrief:
      'The column made the crossing and the lattice drew back to the mast. Bek traced the tread marks: the Wayfarers pulled the relay’s cell three generations ago and have been running their wagons on it ever since. Their rearguard is camped south of the mast, and the cell is with them.',
  },
  {
    id: 'terms-of-salvage',
    name: 'Terms of Salvage',
    tagline: 'Break the Wayfarer camp holding the cell',
    faction: 'concord',
    mapType: 'ashfall',
    seed: 1105,
    briefing: [
      'The Wayfarer rearguard has dug into a spent seam south of the relay, and the cell is riding in their Caravan. Oduya sent a runner to offer a fair trade. The runner came back with a dented helmet and the word “no”.',
      'The storm is days out now, not weeks. Level every Caravan in that camp and leave them nothing to bargain with except the cell.',
      'Wayfarer ground troops move faster than yours and hit before you are ready. Keep a few Lancers home with the drones, and move your main force as one block. Wardens out-range their Pickets. A Caravan can pack up and drive off, so if one starts moving, catch it before it anchors somewhere new.',
    ],
    objective: { kind: 'destroyHQ', text: 'Level every Wayfarer Caravan' },
    enemies: [{ faction: 'wayfarer', difficulty: 'cadet' }],
    startScrap: 600,
    startLumen: 100,
    transmissions: [
      { at: 8, from: 'Marshal Oduya', text: 'For the record, I asked nicely. Now we ask with Forges.' },
      { at: 55, from: 'Tamsin', text: 'Concord on the south road. Tell Marrow they brought the whole kitchen.' },
      { at: 105, from: 'Quartermaster Bek', text: 'Storm front moved eighteen kilometres since breakfast. Whatever we are doing, do it quicker.' },
      { at: 195, from: 'Sergeant Hale', text: 'Dust plume to the south. Wayfarer column inbound, fast and low. Get the drones covered.' },
      { at: 230, from: 'Old Marrow', text: 'Your Marshal wants the cell so her ships can fly. We want it so our wagons can roll. Funny how nobody asks the cell.' },
      { at: 270, from: 'Sergeant Hale', text: 'Their camp is cracking. Keep pushing. Do not let the Caravan walk.' },
    ],
    debrief:
      'With the camp burning, Old Marrow walked into our lines alone with the cell on his back. His terms: the cell goes into the relay, the beacon guides our ships and his ferry both, and Concord keeps the lattice off the road while his people cross. Oduya took the deal. Hale says she could have had it on day one if she had asked first. Oduya says she did.',
  },
  {
    id: 'storm-front',
    name: 'Storm Front',
    tagline: 'Clear the lattice off the launch road',
    faction: 'concord',
    mapType: 'fortress',
    seed: 1107,
    briefing: [
      'The storm wall is on the western rim. The lattice has grown Seedcores across the only road from Halden Yard to the launch field under the relay, and the transports cannot roll past them.',
      'Destroy every Seedcore: two at last count, more if you give them time to grow. The Wayfarers are carrying the cell up the canyon road behind you. The noise you make here is their cover, so make plenty of it.',
      'Lattice structures heal when they are left alone. Commit to one Seedcore at a time and finish it before you turn. Get an Arsenal up early for Wardens and Juggernauts; Lancers alone will not crack crystal.',
    ],
    objective: { kind: 'destroyHQ', text: 'Destroy every Tessellate Seedcore' },
    enemies: [
      { faction: 'tessellate', difficulty: 'cadet' },
      { faction: 'tessellate', difficulty: 'cadet' },
    ],
    startScrap: 600,
    startLumen: 100,
    transmissions: [
      { at: 6, from: 'Marshal Oduya', text: 'Visibility drops by the hour. Two nodes, one road. Clear it.' },
      { at: 70, from: 'The Archivist-shard', text: 'We have counted what the storm will bury. It is more than you. It is everyone who was ever here.' },
      { at: 115, from: 'Quartermaster Bek', text: 'Arsenal crews swear by Wardens against crystal. Lancer crews swear by Lancers. I say build both.' },
      { at: 155, from: 'Sergeant Hale', text: 'Lattice is massing. Both nodes moving at once, by the look of it. Brace.' },
      { at: 215, from: 'Tamsin', text: 'Cell is through the north cut. Marrow says thanks for the noise. He made the crystals the same promise, by the way. Nothing personal.' },
      { at: 255, from: 'Marshal Oduya', text: 'Storm wall is on the ridge. Whatever is still standing in an hour stays standing forever.' },
    ],
    debrief:
      'The Seedcores went dark and the transports rolled onto the launch field with the storm wall closing behind them. Oduya sent one message on an open channel: her ships need the relay lit, and she will not stand in the way of anyone who lights it. At dawn Tamsin carried the cell up the mast, and the relay spoke for the first time since it went quiet.',
  },
  {
    id: 'wheels-up',
    name: 'Wheels Up',
    tagline: 'Hold the launch field until the last ship climbs',
    faction: 'concord',
    mapType: 'canyon',
    seed: 1105,
    briefing: [
      'The relay is lit. Nine transports need ten minutes on the field to load and climb out along its beacon. The Chorus is copying the relay’s memory and wants nobody near the mast until it is done, and some of our drill crews have stopped taking orders and are cutting at it for scrap. The lattice’s outer facets cannot tell them from us.',
      'The Wayfarers are fighting beside you this time. Old Marrow’s column holds the ferry flank while their last boats cross the canyon.',
      'You do not have to win this, only hold. Bulwarks and Medics keep a line alive longer than a bigger army does. Stay close to home and let the lattice break itself on you.',
    ],
    objective: { kind: 'survive', text: 'Hold the launch field for ten minutes', seconds: 600 },
    enemies: [
      { faction: 'tessellate', difficulty: 'veteran' },
      { faction: 'tessellate', difficulty: 'veteran' },
    ],
    allies: [{ faction: 'wayfarer', difficulty: 'veteran' }],
    transmissions: [
      { at: 8, from: 'Marshal Oduya', text: 'Nine ships, ten minutes, one field. Everyone who can hold a rifle is holding one.' },
      { at: 60, from: 'Old Marrow', text: 'Ferry is running. We will keep the crystals busy on the east bank. Mind where you point those Wardens.' },
      { at: 240, from: 'Marshal Oduya', text: 'Lattice, this is Oduya. Those crews are not mine anymore. My ships are plotting out on your beacon. Keep it lit.' },
      { at: 330, from: 'Sergeant Hale', text: 'Lattice in strength on two fronts. Here it comes.' },
      { at: 360, from: 'Quartermaster Bek', text: 'Four ships away. Five to go. Do not look up, look forward.' },
      { at: 450, from: 'Tamsin', text: 'Last ferry is off the bank. Marrow is on it. He says he will wave.' },
      { at: 530, from: 'The Chorus', text: 'We have finished copying. Everything the mast remembered, we now remember. The outer facets have not heard yet. Forgive them.' },
      { at: 570, from: 'Marshal Oduya', text: 'Last ship is climbing. Thirty seconds, then we are on it too.' },
    ],
    debrief:
      'Nine ships went up through the storm on the relay’s beacon, and the last Concord boots left the field with them. Behind them the Wayfarer ferry reached the far bank, and the lattice let the mast fall quiet again; it already had what it came for. Bek logged it as “evacuation complete, salvage outstanding.”',
  },
];
