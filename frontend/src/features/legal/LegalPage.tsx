import { ArrowLeft, Mail, MapPin, Phone, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";

import { APP_NAME } from "../../lib/brand";
import { LEGAL } from "../../lib/legal";

export type LegalKind = "privacy" | "terms" | "refund" | "shipping" | "contact";

const NAV: Array<{ kind: LegalKind; label: string; to: string }> = [
  { kind: "privacy", label: "Privacy", to: "/privacy" },
  { kind: "terms", label: "Terms", to: "/terms" },
  { kind: "refund", label: "Refunds", to: "/refund-policy" },
  { kind: "shipping", label: "Delivery", to: "/shipping-policy" },
  { kind: "contact", label: "Contact", to: "/contact" },
];

interface DocSection {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
}

interface Doc {
  title: string;
  summary: string;
  sections: DocSection[];
}

const DOCS: Record<LegalKind, Doc> = {
  privacy: {
    title: "Privacy Policy",
    summary:
      `How ${APP_NAME} collects, uses and protects your data - for shop owners, their staff and the customers who visit a shop page.`,
    sections: [
      {
        heading: "1. Who we are",
        paragraphs: [
          `${APP_NAME} is a shop-management service operated by ${LEGAL.entityName}, with its registered office at ${LEGAL.address}. In this policy, "we", "us" and "our" mean ${LEGAL.entityName}; "you" means the person using the service.`,
          `For personal data of shop owners and staff, we act as the data fiduciary. For the customer details you add to your shop (names, phone numbers, addresses, orders and khata entries), you decide why and how the data is used and we process it only on your instructions - you are the fiduciary and we are the processor.`,
        ],
      },
      {
        heading: "2. What we collect",
        bullets: [
          "Account details: your name, email address, phone number, password (stored only as a salted hash), and a Google account identifier if you choose Google sign-in.",
          "Shop and business data you enter: shop name, public link, address, catalogue, photos, orders, bookings, Khata entries, expenses, tasks and team members.",
          "Customer details you add: names, phone numbers, delivery addresses, order history and payment notes. You are responsible for having a lawful reason to add them.",
          "Subscription payment data: Razorpay order, payment and subscription identifiers, amount, status, method label (for example UPI) and GST invoice details. Card numbers, UPI IDs and PINs are handled by Razorpay and are never stored by us.",
          "Technical data: IP address, browser and device information, request logs, push-notification subscription details, and data stored on your device (local storage, IndexedDB and the service-worker cache).",
          "Messages you send us for support or feedback.",
        ],
      },
      {
        heading: "3. Why we use it",
        bullets: [
          "To provide the service: run your shop page, save your data, sync devices and show your dashboard.",
          "To process subscription payments and issue GST invoices through Razorpay.",
          "To secure the service: detect abuse, prevent fraud, keep audit logs and enforce tenant isolation.",
          "To support you: answer questions and fix problems you report.",
          "To meet legal obligations: tax, accounting and lawful requests from authorities.",
          "To improve the product using aggregated, de-identified usage - never by selling your data.",
        ],
      },
      {
        heading: "4. Legal bases",
        paragraphs: [
          "Under India's Digital Personal Data Protection Act, 2023 (DPDP Act), we process personal data on the basis of your consent, the performance of our contract with you, legitimate uses permitted by law, and compliance with legal obligations. You can withdraw consent at any time, though that may mean you can no longer use parts of the service.",
        ],
      },
      {
        heading: "5. Payments",
        paragraphs: [
          `Subscription payments are processed by Razorpay Software Private Limited ("Razorpay"), an RBI-regulated payment aggregator. When you pay, you share your payment details with Razorpay and your bank - not with us. Razorpay's own privacy policy and terms apply to that processing. We receive only the payment status and identifiers needed to activate your plan and issue an invoice.`,
        ],
      },
      {
        heading: "6. Sharing",
        bullets: [
          "We do not sell personal data.",
          "Service providers: Razorpay (payments), our cloud and database hosting, object storage for images, push-notification services, and email/SMS tools - each only receives what it needs to do its job.",
          "Your team: people you invite can see the shop data your role allows.",
          "Legal: courts, regulators or law enforcement when required by law, or to protect people's rights and safety.",
          "Business transfer: if the business is sold or merged, data may transfer to the successor, which must honour this policy.",
        ],
      },
      {
        heading: "7. Storage, location and retention",
        paragraphs: [
          "Data is stored on servers and object storage we configure for the service. We keep shop data while your account is active. Billing and tax records are kept for the period required by Indian law even after account closure. When you delete your account, active systems remove your data promptly, backups roll off on their normal schedule (up to 30 days), and legally required records are retained separately.",
          "You can export your shop data any time from Billing - it is always free, on every plan.",
        ],
      },
      {
        heading: "8. Your rights",
        bullets: [
          "Access and portability: see and export the data we hold about you.",
          "Correction: fix inaccurate details in the app or by writing to us.",
          "Erasure: delete your account by contacting us; we will remove what we are not legally required to keep.",
          "Withdraw consent: change optional settings or stop using the service.",
          "Nomination: you may ask us to record a nominee for exercising your rights in case of death or incapacity.",
          "Grievance: contact our Grievance Officer - details below. We aim to respond within 30 days.",
        ],
      },
      {
        heading: "9. Security",
        paragraphs: [
          "Passwords are hashed with a memory-hard algorithm, traffic is encrypted in transit (HTTPS), database access is tenant-isolated with row-level security, and staff access is least-privilege. No system can promise perfect security; keep your password to yourself and contact us if you suspect a breach.",
        ],
      },
      {
        heading: "10. Cookies and local storage",
        paragraphs: [
          "We do not use advertising trackers. The app uses essential local storage for your login session, offline data and the installable-app cache. You can clear this from your browser settings, which signs you out and removes offline data from that device.",
        ],
      },
      {
        heading: "11. Children",
        paragraphs: [
          `The service is for businesses and is not directed at anyone under 18. We do not knowingly collect data from children.`,
        ],
      },
      {
        heading: "12. Changes",
        paragraphs: [
          `We may update this policy as the product or the law changes. The current version is always on this page with its date. Material changes will be announced in the app or by email.`,
        ],
      },
      {
        heading: "13. Contact and grievance",
        paragraphs: [
          `Data Protection Grievance Officer: ${LEGAL.grievanceOfficer}. Email: ${LEGAL.grievanceEmail}. Address: ${LEGAL.address}.`,
          `For general support, write to ${LEGAL.supportEmail}${LEGAL.supportPhone ? ` or call ${LEGAL.supportPhone}` : ""}.`,
        ],
      },
    ],
  },

  terms: {
    title: "Terms of Service",
    summary: `The agreement between you and ${LEGAL.entityName} for using ${APP_NAME}.`,
    sections: [
      {
        heading: "Key terms at a glance",
        bullets: [
          "Scope: we provide storefront, order, booking and Khata software. We are not a marketplace, delivery carrier or payment aggregator for transactions between you and your customers.",
          "Trial and continuity: new shops get a 90-day trial plus 90 bonus days once 10 orders are confirmed. After that, unpaid accounts move to the free plan (10 confirmed orders a month, 25 MB media, owner seat) with zero data loss and full read/export access to history.",
          "Billing cycles: prices are locked only for the paid cycle you bought (3 or 12 months), never forever. Renewal prices may change with at least 30 days' notice; already-paid cycles are never surcharged.",
          "No auto-debit: payments are explicit one-time UPI/card purchases. Paid cycles are non-refundable once activated, except verified duplicate charges or technical failures reported within 7 days.",
          "Referral credits: ₹101 unlocks 7 days after a referred shop's first paid invoice settles. Credits have no cash value, cannot be withdrawn or transferred, and may be reversed for self-referral or fraud.",
          "Your responsibility: you are responsible for the legality of what you sell, your prices and descriptions, GST compliance on your customer bills, and honouring confirmed orders and bookings.",
          "Liability and law: our liability is capped at the subscription fees you paid in the preceding 3 months. Indian law applies, with exclusive jurisdiction of the courts at New Delhi, India, and a Grievance Officer for IT Rules / DPDP requests.",
        ],
      },
      {
        heading: "1. Accepting these terms",
        paragraphs: [
          `By creating an account or using ${APP_NAME}, you agree to these terms and our Privacy Policy. If you do not agree, do not use the service.`,
        ],
      },
      {
        heading: "2. Who can use it",
        paragraphs: [
          `You must be at least 18 and legally able to run a business. If you use the service for a company, you confirm you are authorised to bind it. The service is designed for businesses in India; you are responsible for local compliance where you operate.`,
        ],
      },
      {
        heading: "3. Your account",
        bullets: [
          "Give accurate details and keep them current.",
          "Keep your password and devices safe. You are responsible for activity under your login.",
          "One person per login. Invite staff through the team feature with their own accounts.",
          "Tell us immediately if you suspect unauthorised access.",
        ],
      },
      {
        heading: "4. What the service is",
        paragraphs: [
          `${APP_NAME} is software for running a small business: a public shop page, order book, Khata, catalogue, money diary, bookings and team roles. It is not a bank, lender or payment gateway. Customer payments go directly to you (for example to your UPI ID); we only collect your own subscription payments through Razorpay.`,
          `We may add, change or remove features. We will not take away your ability to export your data.`,
        ],
      },
      {
        heading: "5. Plans, pricing and renewals",
        bullets: [
          "Plans and prices are shown in the app and on the pricing page; all prices include GST unless stated otherwise.",
          "New shops get a 90-day free trial. After it ends you can stay on the free plan or upgrade.",
          "A paid period is granted after Razorpay confirms your payment.",
          "Payments are one-time purchases for the chosen cycle; there is no auto-debit.",
          "Cancelling stops future charges. It does not shorten a paid period already granted.",
          "Refunds and cancellations follow the Refund & Cancellation Policy.",
        ],
      },
      {
        heading: "6. Your content and customer data",
        paragraphs: [
          `You own your shop data, photos and customer records. You grant us a limited licence to host, copy, back up and display it to run the service (for example to show your shop page).`,
          `You are the data fiduciary for your customers' personal data. You must have a lawful basis to add it, use it only for legitimate shop purposes, honour their requests, and get consent where the law requires it - including before sending marketing messages on WhatsApp or SMS. Do not upload content you have no right to use, or that is illegal, hateful, obscene or harmful.`,
        ],
      },
      {
        heading: "7. Acceptable use",
        bullets: [
          "Do not break the law, commit fraud, sell prohibited goods or send spam.",
          "Do not probe, overload, scrape, reverse-engineer or resell the service.",
          "Do not impersonate another person or shop.",
          "Do not upload malware or attempt to access other tenants' data.",
          "We may suspend a shop that breaks these rules, with notice where practical.",
        ],
      },
      {
        heading: "8. Third-party services",
        paragraphs: [
          "The service works with third parties such as Razorpay (payments), Google (sign-in), WhatsApp links and browser push notifications. Their own terms apply to their parts. We are not responsible for a third party's service, but we choose providers with care.",
        ],
      },
      {
        heading: "9. Availability",
        paragraphs: [
          "We work to keep the service available and secure, but we do not promise uninterrupted service. The workspace is offline-first; the public shop page and payments need the internet. We may pause the service for maintenance or emergencies. Any paid service-level commitment would be agreed separately in writing.",
        ],
      },
      {
        heading: "10. Intellectual property",
        paragraphs: [
          `The software, design, marks and documentation belong to us or our licensors. You get a non-exclusive, non-transferable right to use the service during your subscription. Feedback you send may be used freely to improve the product.`,
        ],
      },
      {
        heading: "11. Ending the agreement",
        bullets: [
          "You can stop using the service and delete your account at any time.",
          "We may suspend or end access for a serious breach, non-payment after the grace period, or legal reasons.",
          "Export your data before deleting the account. After deletion we handle it as described in the Privacy Policy.",
        ],
      },
      {
        heading: "12. Disclaimers",
        paragraphs: [
          `The service is provided on an "as is" and "as available" basis. We do not guarantee profits, sales or that a reminder will be delivered by a third-party network. We are not giving legal, tax or accounting advice; consult a professional for that.`,
        ],
      },
      {
        heading: "13. Limitation of liability",
        paragraphs: [
          "To the maximum extent allowed by law, we are not liable for indirect, incidental or consequential losses, lost profits or lost data where you did not export it. Our total liability for any claim is limited to the subscription fees you paid us in the 3 months before the claim (or ₹1,000 if nothing was paid). Nothing in these terms limits liability that the law does not allow us to limit.",
        ],
      },
      {
        heading: "14. Indemnity",
        paragraphs: [
          "You will cover us for claims and costs caused by your own illegal use, your content, or your breach of these terms or of someone else's rights.",
        ],
      },
      {
        heading: "15. Governing law",
        paragraphs: [
          `These terms are governed by the laws of India. Courts at ${LEGAL.jurisdiction} have exclusive jurisdiction, subject to any mandatory consumer or small-claim rules that apply.`,
        ],
      },
      {
        heading: "16. Changes and contact",
        paragraphs: [
          `We may update these terms; the date above shows the current version and material changes will be announced in the app. Questions: ${LEGAL.supportEmail}.`,
        ],
      },
    ],
  },

  refund: {
    title: "Refund & Cancellation Policy",
    summary:
      "How subscription cancellation, AutoPay and refunds work for our digital service.",
    sections: [
      {
        heading: "1. Digital service",
        paragraphs: [
          `${APP_NAME} is a digital subscription service. There are no physical goods, and nothing is shipped. A payment grants access for the billing period shown at checkout (quarterly or yearly).`,
        ],
      },
      {
        heading: "2. Cancellation",
        bullets: [
          "You can cancel any time from Plan & Billing in the app - no phone call needed.",
          "Cancelling stops the next charge. Your plan stays active until the end of the period you already paid for.",
          "There is no auto-debit: each paid cycle is an explicit one-time purchase, so there is no mandate to revoke.",
          "Cancelling does not automatically refund the current period.",
        ],
      },
      {
        heading: "3. When we refund",
        bullets: [
          "A duplicate or accidental charge.",
          "A payment that was made but the plan was never activated, and support could not fix it.",
          "A verified technical payment failure reported within 7 days of the charge.",
          "A refund is required by law.",
        ],
        paragraphs: [
          "Once a paid cycle has been activated it is non-refundable, except for the cases above. The 90-day free trial exists so you can try everything before paying.",
        ],
      },
      {
        heading: "4. How to request",
        paragraphs: [
          `Email ${LEGAL.supportEmail} from your registered email address with your invoice or Razorpay order/payment ID and the reason. We may ask one or two questions to find the payment. You will get a decision within 5 business days.`,
        ],
      },
      {
        heading: "5. How money comes back",
        paragraphs: [
          "Approved refunds go back to the original payment method through Razorpay. It usually takes 5-7 business days after approval; your bank or UPI provider may take a little longer to show it. We cannot refund to a different account.",
        ],
      },
      {
        heading: "6. Failed payments",
        paragraphs: [
          "A failed payment does not charge you and does not activate a plan. If money was debited but the plan did not activate, contact us with the payment ID - banks sometimes take a few days to reverse a failed authorisation automatically.",
        ],
      },
      {
        heading: "7. Chargebacks and disputes",
        paragraphs: [
          "Please contact us first - most issues are settled faster that way. If your bank raises a chargeback, Razorpay may ask for evidence of the transaction.",
        ],
      },
      {
        heading: "8. Contact",
        paragraphs: [
          `Billing support: ${LEGAL.supportEmail}${LEGAL.supportPhone ? ` · ${LEGAL.supportPhone}` : ""}. Address: ${LEGAL.address}.`,
        ],
      },
    ],
  },

  shipping: {
    title: "Delivery Policy",
    summary: "How and when the digital service is delivered - there is no physical shipping.",
    sections: [
      {
        heading: "1. No physical shipping",
        paragraphs: [
          `${APP_NAME} is software delivered over the internet. No physical goods are shipped, so there are no shipping charges, courier partners or delivery addresses involved.`,
        ],
      },
      {
        heading: "2. How delivery works",
        bullets: [
          "Your workspace is usable immediately after signup - the guest/local mode needs no account at all.",
          "Paid features activate automatically after Razorpay confirms your payment, usually within seconds. The signed payment webhook is the confirmation we act on.",
          "Your public shop page goes live at your shop link as soon as onboarding is complete.",
          "Access works on any modern browser on desktop or mobile; you can install the app (PWA) from the browser.",
        ],
      },
      {
        heading: "3. If something is late",
        paragraphs: [
          `If money was deducted but the plan is not active after 30 minutes, open Plan & Billing - the payment history shows its status - then email ${LEGAL.supportEmail} with the payment ID. We will activate the plan or refund the payment.`,
        ],
      },
      {
        heading: "4. Availability",
        paragraphs: [
          "Delivery needs an internet connection and a supported browser. The workspace can work offline after it has been loaded, syncing when you reconnect.",
        ],
      },
      {
        heading: "5. Contact",
        paragraphs: [
          `${LEGAL.supportEmail}${LEGAL.supportPhone ? ` · ${LEGAL.supportPhone}` : ""} · ${LEGAL.address}.`,
        ],
      },
    ],
  },

  contact: {
    title: "Contact Us",
    summary: "We are a small team - a real person reads every message.",
    sections: [
      {
        heading: "Support",
        paragraphs: [
          `For help with your shop, billing or a bug: ${LEGAL.supportEmail}${LEGAL.supportPhone ? ` or ${LEGAL.supportPhone}` : ""}.`,
          "Typical response time is 1-2 business days. Include your shop link and, for payments, the Razorpay payment or order ID.",
        ],
      },
      {
        heading: "Privacy grievances",
        paragraphs: [
          `Grievance Officer: ${LEGAL.grievanceOfficer}. Email: ${LEGAL.grievanceEmail}. We respond within 30 days, as required by the DPDP Act, 2023 and the IT Rules.`,
        ],
      },
      {
        heading: "Registered office",
        paragraphs: [`${LEGAL.entityName}`, `${LEGAL.address}`],
      },
      {
        heading: "What to include",
        bullets: [
          "Your shop link or registered email address.",
          "What you were doing and what you expected.",
          "A screenshot if the screen shows an error.",
          "For billing: the payment ID from Plan & Billing history.",
        ],
      },
    ],
  },
};

export function LegalPage({ kind }: { kind: LegalKind }) {
  const doc = DOCS[kind];

  return (
    <div className="min-h-dvh bg-canvas text-ink-primary">
      <header className="border-b border-border-subtle bg-surface">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-4 md:px-6">
          <Link to="/" className="flex min-h-11 items-center gap-2 text-[15px] font-medium">
            <ArrowLeft className="h-4 w-4" /> {APP_NAME}
          </Link>
          <nav className="hidden items-center gap-4 text-[13px] text-ink-secondary sm:flex">
            {NAV.filter((entry) => entry.kind !== kind).map((entry) => (
              <Link key={entry.to} to={entry.to} className="hover:text-ink-primary">
                {entry.label}
              </Link>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-10 md:px-6 md:py-14">
        <p className="flex items-center gap-1.5 text-[13px] font-medium uppercase tracking-wide text-brand-700">
          <ShieldCheck className="h-4 w-4" /> Legal
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight md:text-4xl">{doc.title}</h1>
        <p className="mt-3 text-[17px] leading-relaxed text-ink-secondary">{doc.summary}</p>
        <p className="mt-2 text-[13px] text-ink-muted">Last updated: {LEGAL.lastUpdated}</p>

        {kind === "contact" ? (
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <a
              href={`mailto:${LEGAL.supportEmail}`}
              className="flex items-start gap-3 rounded-2xl border border-border-subtle bg-surface p-4 shadow-card hover:border-brand-200"
            >
              <Mail className="mt-0.5 h-5 w-5 text-brand-600" />
              <span>
                <span className="block text-[13px] text-ink-muted">Email</span>
                <span className="block text-[15px] font-medium break-all">{LEGAL.supportEmail}</span>
              </span>
            </a>
            {LEGAL.supportPhone ? (
              <a
                href={`tel:${LEGAL.supportPhone}`}
                className="flex items-start gap-3 rounded-2xl border border-border-subtle bg-surface p-4 shadow-card hover:border-brand-200"
              >
                <Phone className="mt-0.5 h-5 w-5 text-brand-600" />
                <span>
                  <span className="block text-[13px] text-ink-muted">Phone</span>
                  <span className="block text-[15px] font-medium">{LEGAL.supportPhone}</span>
                </span>
              </a>
            ) : null}
            <div className="flex items-start gap-3 rounded-2xl border border-border-subtle bg-surface p-4 shadow-card sm:col-span-2">
              <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" />
              <span>
                <span className="block text-[13px] text-ink-muted">Registered office</span>
                <span className="block text-[15px] font-medium">{LEGAL.entityName}</span>
                <span className="block text-[15px] text-ink-secondary">{LEGAL.address}</span>
              </span>
            </div>
          </div>
        ) : null}

        <article className="mt-8 space-y-7">
          {doc.sections.map((section) => (
            <section key={section.heading}>
              <h2 className="text-lg font-semibold tracking-tight">{section.heading}</h2>
              {section.paragraphs?.map((paragraph) => (
                <p key={paragraph} className="mt-2 text-[15px] leading-relaxed text-ink-secondary">
                  {paragraph}
                </p>
              ))}
              {section.bullets ? (
                <ul className="mt-2 space-y-2 text-[15px] leading-relaxed text-ink-secondary">
                  {section.bullets.map((bullet) => (
                    <li key={bullet} className="flex gap-2">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-200" />
                      {bullet}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ))}
        </article>

        <div className="mt-10 flex flex-wrap gap-2 border-t border-border-subtle pt-6">
          {NAV.map((entry) => (
            <Link
              key={entry.to}
              to={entry.to}
              className={
                entry.kind === kind
                  ? "rounded-full bg-brand-50 px-3 py-1.5 text-[13px] font-medium text-brand-700"
                  : "rounded-full border border-border-subtle px-3 py-1.5 text-[13px] text-ink-secondary hover:bg-surface-subtle"
              }
            >
              {entry.label}
            </Link>
          ))}
        </div>
      </main>
    </div>
  );
}
