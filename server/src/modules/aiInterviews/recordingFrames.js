// Still pictures from an AI interview recording, for the PDF report. Uses the ffmpeg program (installed in the server images; set
// FFMPEG_PATH when it is not on the PATH). The moments are random but seeded by the interview, so the same report shows the same pictures
// each time, and one comes from each equal slice of the recording so they cover the whole interview, not one lucky minute.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const FRAME_COUNT = 10;
const ffmpegPath = () => process.env.FFMPEG_PATH || 'ffmpeg';

const run = (args, timeout) => new Promise((resolve, reject) => {
  execFile(ffmpegPath(), args, { timeout, maxBuffer: 20 * 1024 * 1024, encoding: 'buffer', windowsHide: true }, (err, stdout, stderr) => {
    if (err) reject(Object.assign(err, { stderr: String(stderr).slice(-500) }));
    else resolve({ stdout, stderr: String(stderr) });
  });
});

// A browser recording has no length written in it, so it is read through once (copying, not decoding) and the last time stamp is taken.
async function durationOf(file) {
  const { stderr } = await run(['-hide_banner', '-nostdin', '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'], 120000);
  const times = [...stderr.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
  if (!times.length) return 0;
  const [, h, m, s] = times[times.length - 1];
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
}

async function grab(file, seconds) {
  const { stdout } = await run(['-hide_banner', '-loglevel', 'error', '-nostdin', '-threads', '1', '-ss', seconds.toFixed(2), '-i', file,
    '-frames:v', '1', '-vf', "scale='min(960,iw)':-2", '-q:v', '4', '-f', 'image2pipe', '-c:v', 'mjpeg', 'pipe:1'], 60000);
  return stdout.length ? stdout : null;
}

// 0..1, the same for the same seed and index
const seeded = (seed, i) => crypto.createHash('sha256').update(`${seed}:${i}`).digest().readUInt32BE(0) / 2 ** 32;

/** `count` moments over parts of the given lengths: [{ part, at }], one at a random place in each equal slice of the whole. */
function pickMoments(durations, count, seed) {
  const total = durations.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return [];
  const n = Math.min(count, Math.max(1, Math.floor(total))); // a very short recording gives at most one picture a second
  const slice = total / n;
  return Array.from({ length: n }, (_, i) => {
    let at = (i + seeded(seed, i)) * slice;
    let part = 0;
    while (part < durations.length - 1 && at >= durations[part]) { at -= durations[part]; part += 1; }
    return { part, at: Math.min(at, Math.max(0, durations[part] - 0.5)) };
  });
}

// Recordings moved to SharePoint are fetched to a temporary folder first: seeking over the network in a file with no index is very slow.
async function fetchTo(url, file) {
  const res = await fetch(url, { signal: AbortSignal.timeout(180000) });
  if (!res.ok || !res.body) throw new Error(`recording_download_failed ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(file));
}

/**
 * `sources`: one per recording part, { file } on this server or { url } to download. Returns [{ part, at, jpeg }] in time order.
 * A part that cannot be read is left out; ffmpeg being absent throws.
 */
async function extractFrames(sources, { seed, count = FRAME_COUNT }) {
  await run(['-version'], 15000);
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ai-frames-'));
  try {
    const files = [];
    const durations = [];
    for (const [i, source] of sources.entries()) {
      try {
        let { file } = source;
        if (!file) {
          file = path.join(dir, `part-${i}`);
          await fetchTo(source.url, file);
        }
        files[i] = file;
        durations[i] = await durationOf(file);
      } catch {
        durations[i] = 0; // an unreadable part must not take the others with it
      }
    }
    const frames = [];
    for (const m of pickMoments(durations, count, seed)) {
      const jpeg = await grab(files[m.part], m.at).catch(() => null);
      if (jpeg) frames.push({ ...m, jpeg });
    }
    return frames;
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// ffmpeg is heavy for a small server: one report's pictures are taken at a time.
let queue = Promise.resolve();
let extractor = extractFrames;
function framesFor(sources, options) {
  const next = queue.then(() => extractor(sources, options));
  queue = next.catch(() => {});
  return next;
}
const setExtractorForTests = (fn) => { extractor = fn || extractFrames; };

module.exports = { framesFor, pickMoments, setExtractorForTests, FRAME_COUNT };
