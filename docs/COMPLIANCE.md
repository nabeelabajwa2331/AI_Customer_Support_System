# Website compliance and quality checklist

Last reviewed: 2 December 2026. Each item says what the site does and where.

## Legal pages

| Item | Status |
|---|---|
| Privacy Policy | `/privacy`. Covers WhatsApp, campaign source, children, self-service deletion. |
| Terms of Service | `/terms`. States the service is free, minimum age 16, open-source licences. |
| Refund Policy | `/refunds`. The service takes no payments; store refunds are handled by people. |
| Cookie Policy | `/cookies`. Lists every storage key, its purpose and how long it is kept. |
| Dates | All four pages show "Last updated 2 December 2026". |

## Consent and personal data

| Item | Status |
|---|---|
| Cookie consent banner | Shown until the visitor chooses. "Essential only" and "Allow optional" are the same size and style; nothing is pre-selected. "Cookie settings" in every public footer reopens it. |
| What needs consent | Only remembering campaign (utm_) parameters. The site sets no advertising, analytics or tracking cookies. |
| UTM tracking | `client/src/lib/utm.ts`. Parameters are held for the tab only, kept for 30 days after "Allow optional", sent once with sign-up, deleted on "Essential only". Stored as `users.signup_source`; admins see it in Users. Unknown keys are rejected by the API. |
| Form consent | Registration has two unticked, required boxes (Terms and Privacy; age). The API refuses registration without both (`acceptTerms`, `ageConfirmed`) and records `users.terms_accepted_at`. Google sign-up is shown only after both boxes are ticked; the sign-in page states that continuing with Google accepts the Terms. |
| Age consent for children | Minimum age 16 (the highest age of digital consent in the GDPR), stated in the Terms and Privacy Policy and confirmed at sign-up. No data is knowingly collected from younger users. |
| No unnecessary data | Sign-up asks only for name, email and password. No phone number (unless the user links WhatsApp), address, birth date, location or IP history is stored. Linked WhatsApp numbers are masked in Settings. |
| Data deletion requests | Self-service: Settings → Security → Delete account (type your email to confirm). Removes the account, sessions, WhatsApp link, orders, conversations and tickets; question history stays without the name. API: `DELETE /api/auth/me`. The last administrator cannot delete themselves. |
| Unsubscribe in emails | The app sends no emails. WhatsApp messages from the team end with "Reply STOP to stop messages from us"; STOP, UNSUBSCRIBE and UNLINK disconnect the number. |

## Honest content

| Item | Status |
|---|---|
| Dark patterns | None: equal cookie choices, unticked consent boxes, no confirm-shaming, no forced continuity, account deletion in two clicks plus a typed confirmation. |
| Hidden fees | None. The service is free; this is stated on the Terms, Refund Policy and FAQ. |
| Fake reviews | None. The site has no testimonials, ratings or customer logos. |
| Unsupported claims | Fixed: the evaluation figures now show the latest run (41/50, 11/12, 15/15) instead of the best run (45/50, 12/12). "Never uses general knowledge" and "says I don't know" were reworded as what the assistant is *instructed* to do. The hero chat is labelled "Example". |

## Third-party code

| Where | What | Notes |
|---|---|---|
| Browser | React, React Router, Lucide icons, Inter font | Bundled with the site; the font is self-hosted (no Google Fonts request). |
| Browser | Google Identity Services (`accounts.google.com/gsi/client`) | Loaded only on the sign-in and sign-up pages, and only when Google sign-in is configured. Disclosed in the Cookie Policy. |
| Browser | Analytics, ads, chat widgets, session recorders | None. |
| Server | express, helmet, express-rate-limit, zod, jose, bcryptjs, prisma, multer, pdf-parse, mammoth, gpt-tokenizer, openai | The `openai` SDK only talks to the configured AI provider (Groq and Cloudflare Workers AI). |
| Server | Outgoing services | Groq, Cloudflare Workers AI, Meta WhatsApp (if configured), Google (sign-in verification). All listed in the Privacy Policy. |

## Licences

Inter (SIL Open Font License 1.1), Lucide (ISC), React and React Router (MIT). The site uses no stock photos or paid images. Credits are in the Terms of Service.

## Accessibility

| Item | Status |
|---|---|
| Alt text | The site has no `<img>` elements. Icons are decorative and hidden from screen readers (Lucide sets `aria-hidden`); icon-only buttons have `aria-label`. The animated hero demo has `role="img"` and a label. |
| Colour contrast | All text tokens meet WCAG AA (4.5:1) in both themes. Fixed: subtle text, muted sidebar text, warning text, and button text on the accent colour (dark text on teal in dark mode). |
| Keyboard | Skip-to-content link on every page; visible focus outlines; dialogs trap focus, close with Escape and return focus; Ctrl+K opens search; menus close with Escape. |
| Reduced motion | Animations are disabled under `prefers-reduced-motion`; back-to-top scrolls instantly. |

## Interface features

Site search (Ctrl+K, signed in), FAQ search, dark mode toggle, Contact page and links, loading spinners and skeletons, sticky headers, hover states, progress bars (page scroll, password strength, match scores), password show/hide, mobile menus (app and landing), copy buttons, FAQ, back to top, confirm dialogs, error page for crashes, success and error messages, and a print stylesheet that prints content only.
