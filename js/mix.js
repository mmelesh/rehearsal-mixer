// Saved mixes. On a device a channel without a chosen version follows the newest one; a saved mix keeps exactly what was heard.

export const newChannel = on => ({ on, version: null, volume: 1, pan: 0, mute: false, solo: false });

/** The settings to save. groups: the channels of the mixer with their versions, newest first; chosen(g): the version that is heard. */
export function exactMix(mix, groups, chosen) {
  return { ...mix, exact: true, channels: Object.fromEntries(groups.map(g => [g.key, { ...newChannel(true), ...mix.channels[g.key], version: chosen(g).id }])) };
}

/**
 * The settings of a saved mix for the tracks there are now: { mix, added, gone }.
 * added: channels that are newer than the mix, they stay off. gone: channels whose version was deleted, the newest one plays instead.
 * Mixes from before versions were kept follow the newest version, as they always did.
 */
export function openMix(settings, groups) {
  const { exact, rate, ...mix } = structuredClone(settings), added = [], gone = []; // rate: the tempo is everybody's own, like the key
  mix.channels ??= {};
  if (exact) for (const g of groups) {
    const c = mix.channels[g.key];
    if (!c) { mix.channels[g.key] = newChannel(false); added.push(g.name); } else if (!g.versions.some(t => t.id === c.version)) { c.version = null; if (c.on) gone.push(g.name); }
  }
  return { mix, added, gone };
}
