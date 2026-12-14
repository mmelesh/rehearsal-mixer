importScripts('../vendor/lamejs.iife.js');
onmessage = ({ data: { channels, sampleRate, kbps } }) => {
  const enc = new lamejs.Mp3Encoder(channels.length, sampleRate, kbps), out = [], n = 1152 * 40, total = channels[0].length;
  const int16 = (f, i) => {
    const part = f.subarray(i, i + n), r = new Int16Array(part.length);
    for (let j = 0; j < part.length; j++) r[j] = Math.max(-1, Math.min(1, part[j])) * 32767;
    return r;
  };
  for (let i = 0; i < total; i += n) {
    const chunk = enc.encodeBuffer(...channels.map(c => int16(c, i)));
    if (chunk.length) out.push(new Uint8Array(chunk));
    postMessage({ progress: Math.min(1, (i + n) / total) });
  }
  const tail = enc.flush();
  if (tail.length) out.push(new Uint8Array(tail));
  postMessage({ done: new Blob(out, { type: 'audio/mpeg' }) });
};
