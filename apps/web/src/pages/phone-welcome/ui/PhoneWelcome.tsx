import { TESTFLIGHT_APP } from "@/shared/lib";

export function PhoneWelcome({ app, invite, browser }: { app: string | null; invite: string | null; browser: string }) {
  return (
    <main className="phone-welcome">
      <section className="host-card" aria-label="Crew for iPhone">
        <img className="phone-welcome-icon" src="/favicon.svg" alt="" width={56} height={56} />
        <h1>Crew for iPhone</h1>
        {app ? (
          <>
            <a className="btn-primary phone-welcome-open" href={app}>
              Open in Crew
            </a>
            <p className="muted small">
              It opens with <strong>{new URL(browser).host}</strong> filled in; tap Connect.
            </p>
          </>
        ) : (
          <p className="warn small">This page is not on an HTTPS address, so the app cannot connect to it. Open the host at its HTTPS address instead.</p>
        )}
        <h2>Not installed yet?</h2>
        {invite ? (
          <a className="btn phone-welcome-open" href={invite}>
            Install with TestFlight
          </a>
        ) : (
          <ol className="login-steps">
            <li>
              <a href={TESTFLIGHT_APP}>Get TestFlight</a> from the App Store.
            </li>
            <li>
              Open the Crew invitation Apple emailed you and tap <strong>View in TestFlight</strong>, then Install.
            </li>
            <li>Come back to this page and tap Open in Crew.</li>
          </ol>
        )}
        <a className="btn-text phone-welcome-browser" href={browser}>
          Use Crew in Safari instead
        </a>
      </section>
    </main>
  );
}
