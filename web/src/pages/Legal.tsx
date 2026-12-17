import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useConfig, type Operator } from "../config";
import { Spinner } from "../components/ui";

function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="mx-auto max-w-[70ch] px-4 py-10 text-[0.95rem] leading-relaxed text-ink-2 [&_h2]:mt-8 [&_h2]:mb-2 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-ink [&_li]:mb-1 [&_p]:mb-3 [&_ul]:mb-3 [&_ul]:list-disc [&_ul]:pl-5">
      <Link to="/" className="text-sm text-accent">← Lactate</Link>
      <h1 className="mt-4 mb-4 text-2xl font-semibold tracking-tight text-ink">{title}</h1>
      {children}
    </article>
  );
}

function Contact({ op }: { op: Operator }) {
  return (
    <p>
      {op.name}<br />
      {op.address.map((line) => <span key={line}>{line}<br /></span>)}
      E-mail: <a className="text-accent" href={`mailto:${op.email}`}>{op.email}</a>
    </p>
  );
}

export function Imprint() {
  const { data, isLoading } = useConfig();
  const full = (data?.operator?.address.length ?? 0) > 0;
  if (isLoading) return <Page title="Contact"><Spinner /></Page>;
  return (
    <Page title={full ? "Imprint" : "Contact"}>
      {data?.operator ? (
        <>
          {full && <p>Information according to § 5 DDG (German Digital Services Act):</p>}
          <Contact op={data.operator} />
          {full && <p>Responsible for the content according to § 18 (2) MStV: {data.operator.name}, address as above.</p>}
          <p>This is a private, non-commercial project. The source code is public at{" "}
            <a className="text-accent" href="https://github.com/Lxkasmehl/lactate-analysis">github.com/Lxkasmehl/lactate-analysis</a>.</p>
        </>
      ) : <p>The operator details haven't been set up yet.</p>}
    </Page>
  );
}

export function Privacy() {
  const { data, isLoading } = useConfig();
  if (isLoading) return <Page title="Privacy policy"><Spinner /></Page>;
  const op = data?.operator;
  const mail = data?.mailProvider;
  return (
    <Page title="Privacy policy">
      <p>Last updated: December 2026. This page explains which personal data the Lactate app stores, why, and what you can do about it.</p>

      <h2>Who is responsible</h2>
      {op ? <Contact op={op} /> : <p>The operator details haven't been set up yet.</p>}

      <h2>What we store and why</h2>
      <ul>
        <li><strong>Your account:</strong> e-mail address, name, unit preference, password (only as a salted Argon2 hash), passkeys (only the public key). Needed to run your account (Art. 6 (1) (b) GDPR).</li>
        <li><strong>Your training data:</strong> workouts, reps, times, rest, heart rate, lactate values, conditions (surface, temperature, humidity), shoes and notes you enter or send, and the analyses computed from them. Lactate and heart rate are health data. We store and analyze them only with your explicit consent (Art. 9 (2) (a) GDPR), which you give in the app and can withdraw at any time by deleting your account.</li>
        <li><strong>Coach connections:</strong> who coaches whom. A coach can read your data only after you invited them or accepted their request, and only until you end the connection. Coaches can't change your data.</li>
        <li><strong>Athletes without an account:</strong> a coach can keep a profile for an athlete who doesn't use the app (name, unit preference and the training data the coach enters). The coach confirms that the athlete agreed and is responsible for that consent, and for answering the athlete's requests about their data. Only that coach can see and change the profile; it is deleted when the coach deletes it or their own account.</li>
        <li><strong>Research (only if you choose it):</strong> when you delete your account, you can let us keep your sessions anonymously for research on lactate and training. The copy holds reps, paces, rest, heart rate, lactate, conditions and shoe model, with only the month instead of the date and under a random number. Your name, e-mail, exact dates, notes and Strava IDs are not kept, and the copy can't be linked back to your account. Anonymous data is no longer personal data (Recital 26 GDPR); since nobody can tell which copy is yours, it can't be deleted on request later.</li>
        <li><strong>Breaks and seasons:</strong> breaks, stretches of easy running only and seasons you enter (dates, kind, optional note), used to estimate how much fitness you lost around a break. Part of your training data.</li>
        <li><strong>Watch files:</strong> a .fit file you choose when logging a session is read on our server to fill in the form (laps, times, heart rate, start time and place) and is not stored; only what you then save becomes part of your training data. The GPS track is never stored.</li>
        <li><strong>Feedback (only if you send it):</strong> your message, its category, the page and block it's about, and your screen size, input (touch or mouse), light or dark mode and browser. Kept with your account (it's in your data export and is deleted with your account) to improve the app (Art. 6 (1) (f) GDPR). If you allow a reply, we may answer by e-mail. Please don't put more about your health into it than the question needs.</li>
        <li><strong>Usage statistics:</strong> we count visits ourselves, on our own server, without cookies and without any third party, to see how many people use the app, which parts they use and where it needs work (Art. 6 (1) (f) GDPR). For each page you open we store the page (without ids, and of anything after "?" in the address only campaign tags like "utm_source"), the website you came from (only its name), the kind of device, browser and operating system, the language and time zone your browser reports, the screen width, the time, and the country and city your internet connection belongs to (looked up on our server in a local database from DB-IP; the IP address itself is not stored). We also record a few steps inside the app without their content, such as how far you got in the form for a new session and how long it took, and technical errors your browser reports, to find what doesn't work. To count visitors, a code is formed from your IP address and browser with a random value that is replaced every day; neither the IP address nor the full browser details are stored, and since the value of the day before is deleted, visits on different days can't be linked. While the app is open it tells our server once a minute that it still is, for a view of who is online right now; this is kept only in memory for five minutes. While you are signed in, page views, those steps and the changes you make (for example "logged a session" or "added a passkey", never their content) are stored with your account. The operator sees them together with your account details and counts of your data (number of sessions and measurements, coach connections), but not your training values or notes. Kept for 12 months, deleted with your account; after that only daily totals without any person remain. You can object at any time by writing to us.</li>
        <li><strong>Security:</strong> a sign-in cookie (only its hash is stored on the server, valid for up to 90 days or until you sign out), the IP address of failed sign-ins and sign-up attempts for 15 minutes to stop password guessing (Art. 6 (1) (f) GDPR), and single-use links from our e-mails (only their hash).</li>
      </ul>
      <p>The analysis runs on our own server. Your data is never sold, never used for advertising and never shared with anyone except the coaches you approve (and the rounded position and date of a watch file for the weather, and feedback you send, see below). There is no advertising and no tracking by third parties; the only statistics are our own (see "Usage statistics" above). The app uses only the cookies it needs to keep you signed in; your theme choice is kept in your browser's local storage.</p>

      <h2>Where the data is processed</h2>
      <ul>
        <li><strong>Hosting:</strong> Hetzner Online GmbH, Industriestr. 25, 91710 Gunzenhausen, Germany. Server in Nuremberg, Germany. Processing on our behalf under a data processing agreement (Art. 28 GDPR).</li>
        <li><strong>E-mail:</strong> {mail ? <>{mail} sends our e-mails (address confirmation, password reset, coach requests). It receives your e-mail address and the message.</> : <>e-mails (address confirmation, password reset, coach requests) are sent through an e-mail provider, which receives your e-mail address and the message.</>}</li>
        <li><strong>Weather:</strong> when a watch file has a start position, we ask Open-Meteo (open-meteo.com) for the temperature and humidity at that place and time. It receives only the position rounded to about 1 km and the date, without your name, e-mail or anything else about you.</li>
        <li><strong>Feedback board:</strong> a copy of your feedback goes to a private project board at GitHub Inc., USA, that only we can see, so we can work through it. The copy names you only by the first characters of your account's random id, plus your name and e-mail address if you allowed a reply. GitHub is certified under the EU-U.S. Data Privacy Framework (Art. 45 GDPR). The copy is deleted when you delete your account.</li>
        <li><strong>Backups:</strong> a daily database backup is kept on the server for 14 days. An encrypted copy (AES-256, the key never leaves us) is stored in a private repository at GitHub Inc., USA; GitHub can't read it. Data you delete can remain in older encrypted backups; we open them only to restore the service after data loss.</li>
      </ul>

      <h2>How long</h2>
      <p>As long as your account exists; usage statistics for 12 months at most. When you delete your account in the app, your account, training data, analyses, usage statistics and coach connections are deleted at once (backups as described above), except the anonymous research copy if you chose it.</p>

      <h2>Your rights</h2>
      <p>You can get a copy of all your data (Account → Download my data, as JSON), correct it in the app, and delete your account and all data (Account → Delete account). You also have the right to restriction of processing and to object, and to withdraw your consent at any time without affecting what was done before. For anything else write to {op ? <a className="text-accent" href={`mailto:${op.email}`}>{op.email}</a> : "the operator"}. You may also complain to a data protection supervisory authority.</p>
    </Page>
  );
}
