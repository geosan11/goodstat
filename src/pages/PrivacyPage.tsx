import type { ReactNode } from 'react'
import { BrandLockup } from '../components/BrandMark'
import { BackButton } from '../components/BackButton'

const CONTACT_EMAIL = 'geoflashsanni@gmail.com'

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-black">{title}</h2>
      <div className="space-y-2 text-sm leading-relaxed text-fg">{children}</div>
    </section>
  )
}

/** Public privacy policy. Must stay reachable without signing in (Google OAuth branding links here). */
export function PrivacyPage() {
  return (
    <article className="mx-auto max-w-xl space-y-6 px-3.5 pb-8 pt-3 lg:max-w-5xl lg:px-6">
      <header className="space-y-3">
        <BrandLockup variant="stacked" className="mx-auto h-24 w-auto" />
        <h1 className="page-title">Privacy Policy</h1>
        <p className="text-sm text-muted">Last updated: 23 December 2026</p>
        <p className="text-sm leading-relaxed">
          goodStat is a basketball stats app operated by Geosan NexGen Innovations. This page explains, in plain
          language, what information goodStat collects, where it is stored, and how you can have it deleted.
        </p>
      </header>

      <Section title="Information we collect">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>Account information.</strong> If you create an account with email or sign in with Google, our
            authentication provider (Supabase Auth) stores your email address and, when you sign in with Google, basic
            profile details Google shares such as your name and profile picture.
          </li>
          <li>
            <strong>Player profile.</strong> Details you choose to add, such as your display name, handle, position,
            jersey number, height, bio and an optional profile photo.
          </li>
          <li>
            <strong>Basketball data.</strong> The games, teams, rosters, line-ups and stats you or your record keepers
            log in goodStat.
          </li>
          <li>
            <strong>Feedback.</strong> Messages you send through the in-app feedback form, together with the page you
            sent them from and a random device ID.
          </li>
          <li>
            <strong>Basic usage and error data.</strong> To fix bugs and understand how the app is used, goodStat records
            simple in-app events (such as a game being started or completed) and error reports (the error message, the
            page it happened on and whether you were online). These are linked to a random ID stored on your device and,
            when you are signed in, to your account. We do not use third-party advertising or analytics trackers.
          </li>
          <li>
            <strong>Payments.</strong> If you upgrade to Pro, checkout is handled by Paystack. Your email address is
            shared with Paystack to process the payment; card details are entered with Paystack, not stored by goodStat.
          </li>
        </ul>
      </Section>

      <Section title="Where your data is stored">
        <p>
          goodStat works offline first. Your profile, games and stats are saved in your browser's local storage
          (IndexedDB) on your device. When you are signed in and online, this data syncs to our Supabase database so it
          is backed up and available across your devices. Theme and similar preferences are also kept locally in your
          browser.
        </p>
        <p>
          Data you keep only on your device without signing in stays in that browser and is removed if you clear the
          browser's site data.
        </p>
      </Section>

      <Section title="How we use your information">
        <p>
          We use your information only to run goodStat: to sign you in, save and sync your stats, share team data with
          the people you invite, respond to feedback, process upgrades, and keep the app working. We do not sell your
          personal data, and we do not use it for third-party advertising.
        </p>
      </Section>

      <Section title="Sign in with Google">
        <p>
          When you choose Continue with Google, Google confirms your identity and shares your email address, name and
          profile picture with goodStat through Supabase Auth. goodStat does not get access to your Google password,
          Gmail, contacts or any other Google data.
        </p>
      </Section>

      <Section title="Deleting your data">
        <p>
          To request a copy of your data or delete your account and the data linked to it, email{' '}
          <a className="font-semibold underline" href={'mailto:' + CONTACT_EMAIL}>{CONTACT_EMAIL}</a> from the email
          address on your account. You can also clear data stored on your device by clearing this site's data in your
          browser.
        </p>
      </Section>

      <Section title="Contact">
        <p>
          Questions about this policy can be sent to{' '}
          <a className="font-semibold underline" href={'mailto:' + CONTACT_EMAIL}>{CONTACT_EMAIL}</a>. If we change this
          policy, we will update this page and the date above.
        </p>
      </Section>

      <p className="pt-2 text-sm">
        <BackButton to="/" label="Back to goodStat" />
      </p>
    </article>
  )
}
