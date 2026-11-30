import type { ReactNode } from 'react';
import { SiteNav, SiteFooter, type Theme } from './SiteNav';

/** Plain-English legal pages: /privacy and /terms. Rendered inside AuthProvider like every other page. */
export function LegalPage({ page, theme, toggle }: { page: 'privacy' | 'terms'; theme: Theme; toggle: () => void }) {
  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SiteNav theme={theme} toggle={toggle} />
      <main className="container-page py-14 md:py-20">
        <div className="mx-auto w-full max-w-[760px]">
        <p className="eyebrow mb-3">{page === 'privacy' ? 'Privacy' : 'Terms'}</p>
        <h1 className="font-[var(--font-display)] text-4xl font-bold tracking-[-0.02em] md:text-5xl">
          {page === 'privacy' ? 'What we keep, and what we don’t.' : 'The short version of the rules.'}
        </h1>
        <p className="mt-4 text-base leading-relaxed text-[var(--text-muted)]">
          Last updated 30 November 2026. Written to be read, not to be quoted at you.
        </p>
        <div className="mt-10 flex flex-col gap-9">
          {(page === 'privacy' ? PRIVACY : TERMS).map(([title, body]) => (
            <section key={title}>
              <h2 className="font-[var(--font-display)] text-2xl font-bold tracking-[-0.01em]">{title}</h2>
              <div className="mt-3 flex flex-col gap-3 text-[15px] leading-relaxed text-[var(--text-muted)]">{body}</div>
            </section>
          ))}
        </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

type Block = [title: string, body: ReactNode];

const PRIVACY: Block[] = [
  ['Your account', 'If you sign in, we store your email address and the handle you claim. That is the whole account — there is no password. We use it to sign you in, to show your contributions under your handle, and for nothing else.'],
  ['Sign-in links', 'Sign-in emails are delivered by Resend and the account database is hosted by Supabase. Both see the email address; neither gets anything else about you from us.'],
  ['Votes, proposals and contributions', 'Votes, project proposals, donated widgets and their review history are public by design — they are the point of the site. They are tied to your handle, not shown with your email.'],
  ['On-chain anchors', 'When a contribution ships, its provenance hash is anchored on Bitcoin SV. That record is public and permanent and cannot be deleted. It contains the hash and the handle you published under — no email, no personal details.'],
  ['Widgets', 'Community widgets run on a separate origin inside sandboxed frames with no access to the site’s cookies or storage. A hostile widget cannot read your session — that is the thing the “Live proof” section demonstrates.'],
  ['Cookies and tracking', 'One session cookie for sign-in, a theme preference in your browser’s local storage. No advertising, no analytics scripts, no third-party trackers.'],
  ['Deleting your data', 'Open an issue on the GitHub repository or contact the maintainers and we will remove your account, handle, votes and proposals. On-chain anchors stay, because they cannot be changed — but they hold nothing personal beyond the handle you chose.'],
];

const TERMS: Block[] = [
  ['What this is', 'Coffeestain is a community shipyard: people propose open-source projects, members vote them into the build queue, and anyone can donate AI-built widgets or tokens toward building them. Everything here is provided as-is, by volunteers, with no warranty of any kind.'],
  ['Tokens are not an investment', 'Backing a project with tokens is a voluntary contribution to getting it built. It does not give you ownership, a share of anything, or a promise of delivery or refund. Give what you are glad to have spent either way.'],
  ['Contributions', 'Anything you submit — widgets, code, prompts, proposals — is offered under the project’s open-source license and may be used, modified and shipped by the project. Keep the rights to do that before you hit submit.'],
  ['Conduct', 'Be decent. No harassment, no spam, no malware, no attempts to break out of the widget sandbox or the bridge. Contributions that try get rejected; handles that keep trying get removed.'],
  ['Proof, not assertion', 'Provenance anchors are immutable records on Bitcoin SV. If a shipped contribution turns out to be wrong, we ship a fix and a new anchor — we do not rewrite history.'],
];
