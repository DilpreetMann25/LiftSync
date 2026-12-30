/**
 * Two soft notes when the rest is over.
 *
 * Made with the browser's own synthesiser, so there is no sound file to
 * load. Browsers only allow sound after a tap, which is why prepare() is
 * called from the Done button and not when the rest ends.
 */

let audio = null;

export function prepare() {
  const AudioContext = window.AudioContext ?? window.webkitAudioContext;
  if (!AudioContext) return;
  audio ??= new AudioContext();
  audio.resume().catch(() => {});
}

export function chime() {
  if (audio?.state !== "running") return;
  [660, 880].forEach((pitch, i) => {
    const note = audio.createOscillator();
    const volume = audio.createGain();
    const at = audio.currentTime + i * 0.18;
    note.frequency.value = pitch;
    // Fades out. Stopping a note dead makes a click.
    volume.gain.setValueAtTime(0.15, at);
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.35);
    note.connect(volume).connect(audio.destination);
    note.start(at);
    note.stop(at + 0.4);
  });
}
