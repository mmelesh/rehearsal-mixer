/**
 * Rehearsal Mixer: storage backend for one band.
 *
 * Runs as the owner of the Google Drive and keeps everything in one folder.
 * With the drive.file scope it can only see files that it created itself.
 *
 * First run: choose "setup" in the toolbar and press Run. The log prints the band key.
 * The band name and the people are set in the app itself, on the Band page.
 */

var NEW_BAND_NAME = 'My Band';
var DB_NAME = 'band-data.json';
var MAX_FILE_BYTES = 34 * 1024 * 1024;

/* ---------- Run these by hand from the editor ---------- */

/** Creates the Drive folder and the database. Safe to run again: it keeps what exists. */
function setup() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('FOLDER_ID')) {
    var folder = createMeta_({ name: folderName_(NEW_BAND_NAME), mimeType: 'application/vnd.google-apps.folder' });
    props.setProperty('FOLDER_ID', folder.id);
  }
  if (!props.getProperty('DB_ID')) {
    var db = { rev: 1, band: NEW_BAND_NAME, members: [], songs: [], setlists: [] };
    var file = createMeta_({ name: DB_NAME, mimeType: 'application/json', parents: [props.getProperty('FOLDER_ID')] });
    putContent_(file.id, JSON.stringify(db), 'application/json');
    props.setProperty('DB_ID', file.id);
  }
  if (!props.getProperty('BAND_KEY')) props.setProperty('BAND_KEY', newKey_());
  showKey();
}

function showKey() {
  Logger.log('Band key: ' + PropertiesService.getScriptProperties().getProperty('BAND_KEY'));
}

/** Use if the link leaked: old links stop working, everybody needs the new one. */
function replaceKey() {
  PropertiesService.getScriptProperties().setProperty('BAND_KEY', newKey_());
  showKey();
}

/* ---------- Web app ---------- */

function doGet() {
  return json_({ ok: true, app: 'rehearsal-mixer' });
}

function doPost(e) {
  try {
    var req = JSON.parse(e.postData.contents);
    var key = PropertiesService.getScriptProperties().getProperty('BAND_KEY');
    if (!key) throw fail_('not_set_up', 'The script is not set up yet. Run "setup" in the Apps Script editor.');
    if (typeof req.key !== 'string' || req.key !== key) throw fail_('bad_key', 'This link is not valid any more. Ask for a new one.');
    var action = ACTIONS[req.action];
    if (!action) throw fail_('bad_request', 'Unknown action');
    return json_({ ok: true, result: action(req.args || {}) });
  } catch (err) {
    return json_({ ok: false, code: err.code || 'error', error: String(err.message || err) });
  }
}

var ACTIONS = {
  state: function () { return loadDb_(); },

  file: function (a) {
    var found = findTrackByFile_(loadDb_(), a.fileId); // only files listed in the database can be read
    return { data: Utilities.base64Encode(getContent_(found.track.fileId).getContent()) };
  },

  saveBand: function (a) {
    return change_(function (db) {
      db.band = text_(a.name, 60, 'Band name');
      patchMeta_(PropertiesService.getScriptProperties().getProperty('FOLDER_ID'), { name: folderName_(db.band) });
    });
  },

  saveMember: function (a) {
    return change_(function (db) {
      var m = upsert_(db.members, a.id);
      m.name = text_(a.name, 40, 'Name');
      m.instrument = text_(a.instrument, 120);
      m.color = text_(a.color, 12);
    });
  },

  saveSong: function (a) {
    return change_(function (db) {
      var isNew = !a.id;
      var s = upsert_(db.songs, a.id);
      var oldTitle = s.title, old = { bpm: s.bpm, beats: s.beats, countBars: s.countBars };
      s.title = text_(a.title, 100, 'Title');
      s.key = text_(a.key, 20);
      s.notes = text_(a.notes, 4000);
      s.bpm = num_(a.bpm, 30, 300, 100);
      s.beats = Math.round(num_(a.beats, 1, 12, 4));
      s.countBars = Math.round(num_(a.countBars, 0, 8, 4));
      s.click = ['all', 'count', 'off'].indexOf(a.click) >= 0 ? a.click : 'all';
      if (isNew) {
        s.tracks = []; s.mixes = []; s.createdAt = now_(); s.createdBy = by_(a);
        s.arrangements = [newArrangement_('Arrangement 1', [], a)]; s.main = s.arrangements[0].id;
      }
      // Every track knows the tempo it was played at, and its offset and cut are seconds at that tempo. So a new tempo of the song moves nothing.
      s.tracks.forEach(function (t) { if (!t.bpm) t.bpm = old.bpm || s.bpm; });
      if (!isNew && old.beats === s.beats && old.countBars !== s.countBars) {
        s.tracks.forEach(function (t) { // a longer count-in: the music starts later, so do the tracks
          var later = (s.countBars - old.countBars) * s.beats * 60 / t.bpm;
          t.offset += later;
          t.cut = t.cut ? Math.max(0, t.cut + later) : 0;
        });
      }
      var moved = Math.round(num_(a.moveBy, -11, 11, 0));
      if (moved) { // the band plays the song in a new key: recordings and personal keys keep their real pitch
        s.tracks.forEach(function (t) { t.shift = shift_((t.shift || 0) - moved); });
        Object.keys(s.keys || {}).forEach(function (id) { s.keys[id] = shift_(s.keys[id] - moved); });
      }
      if (s.folderId && oldTitle !== s.title) patchMeta_(s.folderId, { name: fileName_(s.title) });
    });
  },

  /** The key one member likes to hear the song in: semitones from the key of the song. */
  saveKey: function (a) {
    return change_(function (db) {
      var s = find_(db.songs, a.songId, 'Song'), m = find_(db.members, a.memberId, 'Band member');
      if (!s.keys) s.keys = {};
      s.keys[m.id] = shift_(a.shift);
    });
  },

  /** The tempo one member likes to hear the song at. Without one the member hears the tempo of the song. */
  saveTempo: function (a) {
    return change_(function (db) {
      var s = find_(db.songs, a.songId, 'Song'), m = find_(db.members, a.memberId, 'Band member'), bpm = num_(a.bpm, 15, 450, 0);
      if (!s.tempos) s.tempos = {};
      if (bpm) s.tempos[m.id] = bpm; else delete s.tempos[m.id];
    });
  },

  /** The harmony of a song, read by the page from a Jazzbook or iReal Pro link. Without a chart the chords are removed. */
  saveChart: function (a) {
    return change_(function (db) {
      var s = find_(db.songs, a.songId, 'Song'), c = a.chart;
      if (!c) { delete s.chart; return; }
      var edits = {};
      Object.keys(c.edits || {}).slice(0, 500).forEach(function (i) {
        var text = text_(c.edits[i], 80);
        if (/^\d{1,4}$/.test(i) && text) edits[i] = text;
      });
      s.chart = {
        title: text_(c.title, 120), composer: text_(c.composer, 120), style: text_(c.style, 60),
        key: text_(c.key, 4), music: String(c.music || '').slice(0, 12000),
        barScale: [0.5, 1, 2].indexOf(Number(c.barScale)) >= 0 ? Number(c.barScale) : 1, edits: edits
      };
      if (!s.chart.music) throw fail_('bad_request', 'The chart is empty');
      if (!s.key) s.key = text_(a.key, 20);
    });
  },

  /**
   * One arrangement: which part of the chords, for how many bars, who leads, and a note.
   * With newName the plan becomes a new arrangement and the old one stays as it was.
   * The page checks whether the tracks still fit other bars. A page from before arrangements cannot, so for it the bars and
   * the tempo and meter marks of an arrangement with tracks stay as they are.
   */
  savePlan: function (a) {
    var made;
    var db = change_(function (db) {
      var s = find_(db.songs, a.songId, 'Song'), r = arrangement_(s, a.arrangementId), old = r.plan || [];
      var plan = (a.plan || []).slice(0, 200).map(function (b, i) {
        var p = { part: text_(b.part, 12), bars: num_(b.bars, 0.5, 400, 8), note: text_(b.note, 80), memberId: text_(b.memberId, 40), chords: text_(b.chords, 6000), key: text_(b.key, 20) };
        // A page that was opened before the app had lyrics does not send them: they stay with the same part.
        var lyrics = text_(b.lyrics === undefined && old[i] && old[i].note === p.note && old[i].bars === p.bars ? old[i].lyrics : b.lyrics, 6000);
        if (lyrics) p.lyrics = lyrics;
        // The same for the tempo marks: "4:150 9:140", the bar inside the part and the tempo from there on.
        var tempos = text_(b.tempos === undefined && old[i] && old[i].note === p.note && old[i].bars === p.bars ? old[i].tempos : b.tempos, 2000);
        if (tempos) p.tempos = tempos;
        var meters = text_(b.meters === undefined && old[i] && old[i].note === p.note && old[i].bars === p.bars ? old[i].meters : b.meters, 2000);
        if (meters) p.meters = meters;
        return p;
      });
      if (a.newName !== undefined) {
        if (s.arrangements.length >= 30) throw fail_('bad_request', 'This song has too many arrangements. Delete one first.');
        made = newArrangement_(text_(a.newName, 60, 'Name'), plan, a);
        s.arrangements.push(made);
        return;
      }
      if (!a.arrangementId && old.length && timing_(old) !== timing_(plan) && hasTracks_(s, r.id)) throw fail_('has_tracks', 'Tracks were recorded to this arrangement and would not fit the new bars. Save the change as a new arrangement.');
      if (JSON.stringify(old) === JSON.stringify(plan)) return;
      r.plan = plan;
      r.changedAt = now_();
      r.changedBy = by_(a);
    });
    return made ? { db: db, arrangementId: made.id } : db;
  },

  /** Renames an arrangement or makes it the main one, which opens for everybody who has not chosen another. */
  saveArrangement: function (a) {
    return change_(function (db) {
      var s = find_(db.songs, a.songId, 'Song'), r = find_(s.arrangements, a.id, 'Arrangement');
      if (a.name !== undefined) r.name = text_(a.name, 60, 'Name');
      if (a.main) s.main = r.id;
    });
  },

  /** Only an arrangement without tracks can go; its mixes go with it. */
  deleteArrangement: function (a) {
    return change_(function (db) {
      var s = find_(db.songs, a.songId, 'Song'), r = find_(s.arrangements, a.id, 'Arrangement');
      if (s.arrangements.length < 2) throw fail_('bad_request', 'A song keeps at least one arrangement.');
      if (hasTracks_(s, r.id)) throw fail_('has_tracks', 'Tracks were recorded to this arrangement. Delete them first.');
      s.arrangements.splice(s.arrangements.indexOf(r), 1);
      s.mixes = s.mixes.filter(function (m) { return m.arrangementId !== r.id; });
      if (s.main === r.id) s.main = s.arrangements[0].id;
    });
  },

  /** The words: the plain text, and the same words laid over the bars of every part of the arrangement. Either can be left out. */
  saveLyrics: function (a) {
    return change_(function (db) {
      var s = find_(db.songs, a.songId, 'Song'), plan = arrangement_(s, a.arrangementId).plan, text = text_(a.text, 20000);
      var before = JSON.stringify([s.lyrics, plan.map(function (p) { return p.lyrics; })]);
      if (a.parts && (a.parts.length !== plan.length || a.parts.some(function (p, i) { return Number(p.bars) !== plan[i].bars; }))) throw fail_('changed', 'Somebody has changed the arrangement. Open the song again and lay out the lyrics once more.');
      if (a.text !== undefined) { if (text) s.lyrics = text; else delete s.lyrics; }
      (a.parts || []).forEach(function (p, i) {
        var lyrics = text_(p.lyrics, 6000);
        if (lyrics) plan[i].lyrics = lyrics; else delete plan[i].lyrics;
      });
      if (JSON.stringify([s.lyrics, plan.map(function (p) { return p.lyrics; })]) !== before) { s.lyricsAt = now_(); s.lyricsBy = by_(a); }
    });
  },

  deleteSong: function (a) {
    return change_(function (db) {
      var s = find_(db.songs, a.id, 'Song');
      if (s.folderId) trash_(s.folderId);
      db.songs.splice(db.songs.indexOf(s), 1);
      db.setlists.forEach(function (l) {
        l.songIds = l.songIds.filter(function (id) { return id !== s.id; });
      });
    });
  },

  addTrack: function (a) {
    var bytes = Utilities.base64Decode(String(a.data || ''));
    if (!bytes.length) throw fail_('bad_request', 'The file is empty');
    if (bytes.length > MAX_FILE_BYTES) throw fail_('too_big', 'The recording is too long');
    var part = text_(a.part, 40, 'Part');

    var folderId = ensureSongFolder_(a.songId);
    var file = createMeta_({ name: 'uploading.mp3', mimeType: 'audio/mpeg', parents: [folderId] });
    var fileId = file.id;
    var trackId = newId_();
    try {
      putContent_(fileId, Utilities.newBlob(bytes, 'audio/mpeg'), 'audio/mpeg');
      var db = change_(function (db) {
        var s = find_(db.songs, a.songId, 'Song');
        var m = find_(db.members, a.memberId, 'Band member');
        var r = arrangement_(s, a.arrangementId);
        var version = 1;
        s.tracks.forEach(function (t) {
          if (t.memberId === m.id && t.part === part) version = Math.max(version, t.version + 1);
        });
        s.tracks.push({
          id: trackId, fileId: fileId, arrangementId: r.id, memberId: m.id, part: part, version: version,
          notes: text_(a.notes, 500), duration: num_(a.duration, 0, 36000, 0),
          offset: num_(a.offset, -3600, 3600, 0), cut: num_(a.cut, 0, 3600, 0),
          shift: shift_(a.shift), fixed: !!a.fixed, bpm: num_(a.bpm, 15, 450, s.bpm),
          stereo: !!a.stereo, createdAt: now_()
        });
        patchMeta_(fileId, {
          name: fileName_(part + ' - ' + m.name + ' - v' + version + ' - ' + now_().slice(0, 10)) + '.mp3'
        });
      });
      return { db: db, trackId: trackId, fileId: fileId };
    } catch (err) {
      try { trash_(fileId); } catch (ignored) {}
      throw err;
    }
  },

  saveTrack: function (a) {
    return change_(function (db) {
      var t = find_(find_(db.songs, a.songId, 'Song').tracks, a.id, 'Track');
      if ('offset' in a) t.offset = num_(a.offset, -3600, 3600, 0);
      if ('cut' in a) t.cut = num_(a.cut, 0, 3600, 0);
      if ('shift' in a) t.shift = shift_(a.shift);
      if ('bpm' in a) t.bpm = num_(a.bpm, 15, 450, t.bpm || 100);
      if ('fixed' in a) t.fixed = !!a.fixed;
      if ('notes' in a) t.notes = text_(a.notes, 500);
    });
  },

  deleteTrack: function (a) {
    return change_(function (db) {
      var s = find_(db.songs, a.songId, 'Song');
      var t = find_(s.tracks, a.id, 'Track');
      trash_(t.fileId);
      s.tracks.splice(s.tracks.indexOf(t), 1);
    });
  },

  saveMix: function (a) {
    return change_(function (db) {
      var s = find_(db.songs, a.songId, 'Song');
      var settings = JSON.stringify(a.settings || {});
      if (settings.length > 20000) throw fail_('bad_request', 'The mix is too big');
      var name = text_(a.name, 60, 'Mix name'), r = arrangement_(s, a.arrangementId);
      var mix = s.mixes.filter(function (m) { return m.name === name && m.memberId === a.memberId && m.arrangementId === r.id; })[0];
      if (!mix) { mix = { id: newId_(), name: name, memberId: text_(a.memberId, 40), arrangementId: r.id, createdAt: now_() }; s.mixes.push(mix); }
      mix.settings = JSON.parse(settings);
      mix.savedAt = now_();
    });
  },

  deleteMix: function (a) {
    return change_(function (db) {
      var s = find_(db.songs, a.songId, 'Song');
      s.mixes.splice(s.mixes.indexOf(find_(s.mixes, a.id, 'Mix')), 1);
    });
  },

  saveSetlist: function (a) {
    return change_(function (db) {
      var l = upsert_(db.setlists, a.id);
      l.name = text_(a.name, 100, 'Name');
      l.date = text_(a.date, 10);
      var known = {};
      db.songs.forEach(function (s) { known[s.id] = true; });
      l.songIds = (a.songIds || []).filter(function (id) { return known[id]; }).slice(0, 200);
    });
  },

  deleteSetlist: function (a) {
    return change_(function (db) {
      db.setlists.splice(db.setlists.indexOf(find_(db.setlists, a.id, 'Set list')), 1);
    });
  }
};

/* ---------- Database ---------- */

function loadDb_() {
  return upgrade_(JSON.parse(getContent_(PropertiesService.getScriptProperties().getProperty('DB_ID')).getContentText('UTF-8')));
}

/** Songs from before arrangements: their one plan becomes the first arrangement, with all the tracks and mixes. */
function upgrade_(db) {
  db.songs.forEach(function (s) {
    if (!s.arrangements) {
      s.arrangements = [{ id: 'a1', name: 'Arrangement 1', plan: s.plan || [], createdAt: s.createdAt || '' }];
      s.main = 'a1';
      delete s.plan;
    }
    s.tracks.forEach(function (t) { if (!t.arrangementId) t.arrangementId = s.main; });
    (s.mixes || []).forEach(function (m) { if (!m.arrangementId) m.arrangementId = s.main; });
  });
  return db;
}

/* ---------- Arrangements ---------- */

/** The arrangement with this id, or the main one when the page did not say. */
function arrangement_(s, id) { return find_(s.arrangements, id || s.main, 'Arrangement'); }
function newArrangement_(name, plan, a) { return { id: newId_(), name: name, plan: plan, createdAt: now_(), createdBy: by_(a) }; }
function hasTracks_(s, id) { return s.tracks.some(function (t) { return t.arrangementId === id; }); }
/** What tracks depend on: the bars of every part and the tempo and meter marks in them. */
function timing_(plan) { return plan.map(function (p) { return [p.bars, p.tempos || '', p.meters || ''].join('/'); }).join(';'); }
/** Who made a change, for the news on the Songs page. */
function by_(a) { return text_(a.by, 40); }

/** Read, change and write under a lock, so two people saving at once do not erase each other's work. */
function change_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw fail_('busy', 'Somebody else is saving right now. Try again.');
  try {
    var db = loadDb_();
    fn(db);
    db.rev = (db.rev || 0) + 1;
    putContent_(PropertiesService.getScriptProperties().getProperty('DB_ID'), JSON.stringify(db), 'application/json');
    return db;
  } finally {
    lock.releaseLock();
  }
}

function ensureSongFolder_(songId) {
  var song = find_(loadDb_().songs, songId, 'Song');
  if (song.folderId) return song.folderId;
  var id;
  change_(function (db) {
    var s = find_(db.songs, songId, 'Song');
    if (!s.folderId) {
      s.folderId = createMeta_({
        name: fileName_(s.title), mimeType: 'application/vnd.google-apps.folder',
        parents: [PropertiesService.getScriptProperties().getProperty('FOLDER_ID')]
      }).id;
    }
    id = s.folderId;
  });
  return id;
}

function find_(list, id, what) {
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  throw fail_('not_found', what + ' not found. Somebody may have deleted it.');
}

function findTrackByFile_(db, fileId) {
  for (var i = 0; i < db.songs.length; i++) {
    for (var j = 0; j < db.songs[i].tracks.length; j++) {
      if (db.songs[i].tracks[j].fileId === fileId) return { song: db.songs[i], track: db.songs[i].tracks[j] };
    }
  }
  throw fail_('not_found', 'Track not found. Somebody may have deleted it.');
}

function upsert_(list, id) {
  if (id) return find_(list, id, 'Item');
  var item = { id: newId_() };
  list.push(item);
  return item;
}

/* ---------- Google Drive ---------- */

function drive_(method, path, payload, contentType) {
  var options = {
    method: method,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  };
  if (payload !== undefined) { options.payload = payload; options.contentType = contentType || 'application/json'; }
  var res = UrlFetchApp.fetch('https://www.googleapis.com/' + path, options);
  if (res.getResponseCode() >= 300) {
    throw fail_('drive', 'Google Drive error ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 300));
  }
  return res;
}

function createMeta_(meta) {
  return JSON.parse(drive_('post', 'drive/v3/files?fields=id', JSON.stringify(meta)).getContentText());
}
function patchMeta_(id, meta) { drive_('patch', 'drive/v3/files/' + encodeURIComponent(id), JSON.stringify(meta)); }
function trash_(id) { patchMeta_(id, { trashed: true }); }
function getContent_(id) { return drive_('get', 'drive/v3/files/' + encodeURIComponent(id) + '?alt=media'); }
function putContent_(id, content, type) {
  drive_('patch', 'upload/drive/v3/files/' + encodeURIComponent(id) + '?uploadType=media', content, type);
}

/* ---------- Small helpers ---------- */

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function fail_(code, message) { var e = new Error(message); e.code = code; return e; }
function newId_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 12); }
function newKey_() { return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 40); }
function now_() { return new Date().toISOString(); }
function fileName_(s) { return String(s).replace(/[\\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled'; }
/** Semitones from the key of the song, folded into one octave: −6…+6. */
function shift_(v) {
  var n = Math.round(num_(v, -24, 24, 0));
  while (n > 6) n -= 12;
  while (n < -6) n += 12;
  return n;
}
function folderName_(band) { return fileName_(band) + ' Songs'; }
function text_(v, max, required) {
  var s = String(v === undefined || v === null ? '' : v).trim().slice(0, max);
  if (required && !s) throw fail_('bad_request', required + ' is required');
  return s;
}
function num_(v, min, max, fallback) {
  var n = Number(v);
  return isFinite(n) && v !== null && v !== '' ? Math.min(max, Math.max(min, n)) : fallback;
}
