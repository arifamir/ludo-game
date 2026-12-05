# Optional sound files

The game ships with **fully synthesized** audio (Web Audio API) — it works
with zero files. If you want higher-quality sounds, drop any of these files
here and the game picks them up automatically (synth fallback stays otherwise):

| File name      | Used for                                   | Suggested free sources                                                                                   |
| -------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `piano-c4.mp3` | First note of each hop (real piano sample) | https://uxtone.dev ("Salamander Grand Piano" C4), https://mit.edu (Community Audio archives)             |
| `clack.mp3`    | Dice hitting the board (wooden clack)      | https://kenney.nl/assets (impact sounds), https://freesound.org search "wooden click short"              |
| `applause.mp3` | Victory applause                           | https://freesound.org search "short applause" (CC0), https://pixabay.com/sound-effects search "applause" |

Notes:

- Keep total size under ~2 MB; short (<1 s) and lightly compressed MP3s are ideal.
- Voice callouts intentionally use the browser's SpeechSynthesis (names are
  dynamic and can't be pre-recorded).
- Files are loaded lazily after the first user gesture; missing files are
  silently ignored.
