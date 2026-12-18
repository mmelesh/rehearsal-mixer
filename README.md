# Rehearsal Mixer

A small free app for bands that rehearse at a distance. Everybody records a part on a phone to the same click, uploads it, and plays along with any mix of the others.

- Songs, set lists, and several versions of every part
- Mixer with volume, pan, mute, solo and shared mixes
- Everybody can listen and record at their own tempo; the click and all tracks follow it without a change of pitch. Looping
- Everybody can listen and record in their own key; the app transposes each track for each listener
- Arrangement: the parts in order with their bars, chords, notes and who leads, lit up bar by bar while you play, in the key you hear
- Chords from a [Jazzbook](https://jazzbook.app) or iReal Pro link as ready parts, or your own
- Tempo changes and other meters from any bar on (a ritardando, a waltz in the middle); the click, the bars and the tracks follow
- Lyrics laid over the bars, shown line by line while the song plays
- Click with tempo, count-in and its own volume
- Takes audio and video files; only the sound is kept
- Clap along with the count-in and the app lines your track up by itself

There is no server to pay for. The page runs in the browser, and each band keeps its recordings on the Google Drive of one of its members.

**App:** https://mmelesh.github.io/rehearsal-mixer/

## Set it up for your band

One person does this once. It takes about five minutes.

1. Open https://script.google.com with the Google account that will hold the songs and press **New project**.
2. Replace everything in `Code.gs` with [apps-script/Code.gs](apps-script/Code.gs).
3. In **Project Settings**, turn on **Show "appsscript.json" manifest file in editor**. Back in the editor, replace `appsscript.json` with [apps-script/appsscript.json](apps-script/appsscript.json). Save both files.
4. Open `Code.gs`, choose the function **setup** and press **Run**. Google asks for permission. The script can only see files that it creates itself, not the rest of your Drive. If Google warns that the app is not verified, that is normal for a script of your own: press **Advanced** and continue.
5. Copy the **band key** from the execution log.
6. Press **Deploy → New deployment → Web app**. Execute as: **Me**. Who has access: **Anyone**. Press **Deploy** and copy the web app address.
7. Open the [app](https://mmelesh.github.io/rehearsal-mixer/), choose **Set the app up for my band**, paste the address and the key.
8. On the **Band** page, set the band name, add the people, and send them the **invite link**.

Anyone who has the invite link can listen, add and delete tracks. If it leaks, run **replaceKey** in Apps Script and send the new link.

You can also fork this repository and host the page yourself with GitHub Pages.

## Third-party code

Chord chart parsing from [Jazzbook](https://github.com/ytkimirti/jazzbook) (MIT), [Signalsmith Stretch](https://www.npmjs.com/package/signalsmith-stretch) (MIT), [lamejs](https://www.npmjs.com/package/@breezystack/lamejs) (LGPL-3.0), [Sofia Sans Condensed](https://www.npmjs.com/package/@fontsource-variable/sofia-sans-condensed) (OFL-1.1).
