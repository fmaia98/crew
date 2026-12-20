# Privacy

Crew runs on computers you own. It has no Crew server, account,
analytics or advertising, and collects no data about you.

## Crew for iPhone and iPad

- **What it connects to.** Only the Crew host whose address you enter (or
  scan), usually over your own private network such as Tailscale. Your
  sessions, messages, files and attachments go between the phone and that host,
  and nowhere else.
- **What it stores on the phone.** The addresses of hosts you connected to and
  your settings. No passwords or engine credentials: those stay on your host.
- **Speech.** Dictation and voice mode use Apple's speech recognition and
  synthesis. Depending on your device and language, Apple may process the audio
  on its servers under [Apple's privacy policy](https://www.apple.com/legal/privacy/).
  Only the transcribed text you send reaches your host. Recording stops when
  the app leaves the screen.
- **Notifications** are optional for each host. If you enable Background alerts
  on a host with Apple push, it stores your device token and a random
  registration ID. It sends Apple the token, registration ID, a session ID
  hash and a generic alert. Chat content and server addresses stay private.
  Turning alerts off tells iOS to unregister and removes the registration
  from the host when connected. Other hosts use local alerts.
- **No tracking.** The app contains no analytics, crash reporting or third-party
  tracking SDKs.

## The desktop app and the daemon

They run on your machines and talk to the AI services you sign in to (such as
Claude, Codex or Grok) under those services' own terms. Crew also checks GitHub for app updates
and can send alerts through Apple as described above.

## Contact

Open an issue at https://github.com/giovaniif/crew/issues.
