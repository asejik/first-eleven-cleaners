import { pageMetadata } from '@/lib/seo';
import Link from 'next/link';
import { ROUTES } from '@/lib/constants';
import { LEGAL_NAME } from '@/lib/legal';
import styles from './page.module.css';

export const metadata = pageMetadata({
  path: '/terms',
  title: 'Terms of Service',
  description:
    'First Eleven Cleaners Terms of Service. Governing law, garment care guarantees, liability limitations, and operational policies across Dallas-Fort Worth.',
  imageAlt: 'First Eleven Cleaners - Terms of Service',
});

export default function TermsOfServicePage() {
  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.hero}>
          <span className={styles.badge}>Legal &amp; Trust</span>
          <h1 className={styles.title}>Terms of Service</h1>
          <p className={styles.subtitle}>
            Effective Date: September 2, 2026 • {LEGAL_NAME}
          </p>
        </div>

        <div className={styles.card}>
          {/* Section 1: Acceptance */}
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>1. Acceptance of Terms</h2>
            <p className={styles.paragraph}>
              By accessing our website, creating an account, or scheduling dry cleaning or laundry pickup through {LEGAL_NAME} (&quot;First Eleven,&quot; &quot;we,&quot; &quot;our,&quot; or &quot;us&quot;), you agree to be bound by these Terms of Service.
            </p>
            <p className={styles.paragraph}>
              If you do not agree to these Terms, please do not use our services.
            </p>
          </section>

          {/* Section 2: Services */}
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>2. Services Provided</h2>
            <p className={styles.paragraph}>
              First Eleven Cleaners provides premium garment care and logistics across the Dallas-Fort Worth Metroplex, including:
            </p>
            <ul className={styles.list}>
              <li className={styles.listItem}>Professional eco-friendly dry cleaning and hand-finishing</li>
              <li className={styles.listItem}>Wash-and-fold laundry service with custom detergent and folding specifications</li>
              <li className={styles.listItem}>Garment pressing and hand-steaming</li>
              <li className={styles.listItem}>Contactless and attended doorstep pickup and delivery</li>
              <li className={styles.listItem}>Commercial and institutional uniform care programs</li>
              <li className={styles.listItem}>AI-assisted customer concierge (&quot;Eleven&quot;) and online client portals</li>
            </ul>
            <p className={styles.paragraph}>
              Services are subject to regional geographic availability and plant operational capacity.
            </p>
          </section>

          {/* Section 3: Customer Accounts */}
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>3. Customer Accounts &amp; Access</h2>
            <p className={styles.paragraph}>You are responsible for:</p>
            <ul className={styles.list}>
              <li className={styles.listItem}>Providing accurate contact details, delivery addresses, and property gate codes</li>
              <li className={styles.listItem}>Maintaining the confidentiality of your credentials and account session</li>
              <li className={styles.listItem}>Ensuring safe, unobstructed physical access for our logistics couriers</li>
              <li className={styles.listItem}>All activities, bookings, and charges conducted under your authenticated account</li>
            </ul>
          </section>

          {/* Section 4: Transparent Pricing */}
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>4. Pricing, Fees &amp; Invisible Checkout</h2>
            <p className={styles.paragraph}>
              All core prices are published transparently on our website prior to booking. Wash-and-fold is priced at $3.00/lb subject to a 15-lb minimum ($45.00). Order minimums start at $45 and depend on your service area; your minimum is shown when you enter your address, before you book. Dry cleaning is priced per garment according to our published item catalog.
            </p>
            <p className={styles.paragraph}>
              <strong>Environmental Service Fee &amp; Sales Tax:</strong> Every order carries an Environmental Service Fee (3%), a First Eleven Cleaners charge (not a government tax) that supports solvent recycling, water reclamation, and sustainable packaging. Texas sales tax (currently 8.25%) is charged on the service price, including the Environmental Service Fee. Both are itemized on the booking review screen before you pay and on your final receipt.
            </p>
            <p className={styles.paragraph}>
              <strong>Invisible Checkout Protocol:</strong> When you book a pickup, your card on file is pre-authorized. We do not finalize or settle charges until your garments arrive at our central facility, are weighed on certified scales, itemized, and photographed into your Garment Passport.
            </p>
            <p className={styles.paragraph}>
              <strong>Routine Membership (Automatic Renewal):</strong> Choosing Weekly Routine or Bi-Weekly Routine when you book enrolls you in a standing pickup on the same day and window every week or every other week, at the address you booked, until you cancel. Each pickup is created automatically; two days before it we place a hold for the estimate on your saved card and text you, and after the order is weighed and counted we charge the actual total. You may skip any pickup or pause for up to 8 weeks from your account or by replying SKIP; cancelling or skipping less than 2 hours before your window carries the $15 late-cancel fee (members get one waived per month), and three skips in a row pause the membership. You may cancel at any time from your account at no charge. A membership requires an account, which we create for you; you sign in with a link sent to your email or a code texted to your verified phone, with no password needed.
            </p>
          </section>

          {/* Section 5: Pickup and Delivery Services */}
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>5. Pickup and Delivery Logistics &amp; Failed Service Policy</h2>
            <p className={styles.paragraph}>
              Couriers operate within designated morning (7:30 AM – 10:00 AM) and evening (5:00 PM – 8:00 PM) windows. Customers must ensure that bags are placed in safe, weather-protected locations or hand-delivered to the courier. Pets must be secured.
            </p>
            <p className={styles.paragraph}>
              <strong>Failed Service Attempt Policy:</strong> If our courier arrives during your confirmed service window but cannot complete the pickup or delivery because the garments are unavailable, access information is incorrect or incomplete (e.g., missing gate access code or unreachable concierge), or the required recipient is unavailable, a $15.00 failed-service fee may apply. Policy rules apply as follows:
            </p>
            <ul className={styles.list}>
              <li className={styles.listItem}><strong>First occurrence:</strong> Waived in full as a courtesy.</li>
              <li className={styles.listItem}><strong>Customer reschedules &ge;2 hours beforehand:</strong> $0 fee.</li>
              <li className={styles.listItem}><strong>Customer cancels within 15 minutes of booking:</strong> $0 fee, even close to the window.</li>
              <li className={styles.listItem}><strong>First Eleven courier or plant delay:</strong> $0 fee.</li>
              <li className={styles.listItem}><strong>Repeat unnotified failed attempts:</strong> $15.00 service fee.</li>
              <li className={styles.listItem}><strong>Customer cancels or reschedules under 2 hours before the window:</strong> $15.00 fee, charged to the card on file (Zone 5 Extended Reach pickups: the Extended Reach fee instead). The first one is waived as a courtesy; Routine members have one waived each calendar month instead. You are shown the fee and asked to confirm before it is charged.</li>
            </ul>
            <p className={styles.paragraph}>
              Standard orders are delivered 2 business days after pickup under our Match-Ready Guarantee. Our plant runs Monday to Friday, so a Thursday pickup is delivered Monday and Friday and Saturday pickups are delivered Tuesday; Zones 3 and 4 are delivered on the next route day after that, Zone 5 on the next Extended Reach run, and orders with alterations take longer. Your delivery date is shown when you book. We do not pick up or deliver on Sundays.
            </p>
          </section>

          {/* Section 6: Garment Passport */}
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>6. Garment Inspection &amp; Garment Passport</h2>
            <p className={styles.paragraph}>
              Every garment is photographed at intake and tracked by order number in your digital Garment Passport. Condition notes, missing buttons, fabric wear, and pre-existing tears are recorded there too.
            </p>
            <p className={styles.paragraph}>
              Customers are urged to disclose known vulnerabilities, stains, or delicate trims in their booking notes. Failure to disclose known defects may affect warranty and claim eligibility.
            </p>
          </section>

          {/* Section 7: Inherent Risk Items */}
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>7. Items Accepted at Customer Risk</h2>
            <div className={styles.callout}>
              <strong>High-Risk Fabrics:</strong> Certain luxury or delicate materials possess inherent characteristics that may react unpredictably to standard solvent or aqueous cleaning.
            </div>
            <p className={styles.paragraph}>
              Items accepted at owner risk include: natural furs, silks with unstable dyes, sequined or beaded garments, antique/vintage garments (over 10 years old), and garments lacking permanent FTC care labels.
            </p>
          </section>

          {/* Section 8: Claims and Make It Right */}
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>8. Claims, Damage &amp; Satisfaction Guarantee</h2>
            <p className={styles.paragraph}>
              Under our <strong>Make It Right Guarantee</strong>, if you are dissatisfied with the cleaning or press quality of any garment, notify us within <strong>7 calendar days of delivery</strong>, and we will re-clean the item at zero additional charge.
            </p>
            <p className={styles.paragraph}>
              Any formal claim for garment loss or physical damage must be filed through the customer portal or by emailing <a href="mailto:legal@firstelevencleaners.com" className={styles.contactLink}>legal@firstelevencleaners.com</a> within <strong>7 calendar days of delivery</strong>, accompanied by the original intake Garment Passport photo. First Eleven Cleaners reserves the right to physically inspect the garment before resolving any claim.
            </p>
          </section>

          {/* Section 9: Limitation of Liability */}
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>9. Limitation of Liability</h2>
            <p className={styles.paragraph}>
              To the maximum extent permitted by applicable law, the liability of First Eleven Cleaners for any lost or damaged garment shall not exceed:
            </p>
            <div className={styles.callout}>
              <strong>Liability Cap:</strong> The actual cleaning charge paid for the affected garment, or <strong>ten (10) times the cleaning charge</strong> for that specific garment, whichever is greater.
            </div>
            <p className={styles.paragraph}>
              First Eleven Cleaners is not liable for incidental, indirect, or consequential damages, nor for:
            </p>
            <ul className={styles.list}>
              <li className={styles.listItem}>Pre-existing tears, moth holes, sun fade, or aged fabric breakdown</li>
              <li className={styles.listItem}>Normal wear, shrinking due to manufacturer sizing instability, or defective buttons/zippers</li>
              <li className={styles.listItem}>Color bleeding resulting from manufacturer improper dying or lack of colorfastness</li>
              <li className={styles.listItem}>Cash, jewelry, or personal items left inside garment pockets</li>
              <li className={styles.listItem}>Unclaimed garments held for more than 90 days after delivery attempts</li>
            </ul>
          </section>

          {/* Section 10: Commercial Accounts */}
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>10. Commercial Accounts &amp; Net Terms</h2>
            <p className={styles.paragraph}>
              Corporate, athletic, hospitality, and institutional clients may be governed by customized Master Services Agreements (MSAs) or Net 15 / Net 30 payment terms. In the event of a direct conflict between these standard Terms and an executed commercial agreement, the executed commercial agreement controls.
            </p>
          </section>

          {/* Section 11: Acceptable Use */}
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>11. Acceptable Use &amp; Non-Harassment</h2>
            <p className={styles.paragraph}>
              Customers agree not to submit hazardous materials, biological biohazards, or pest-infested items. We maintain zero tolerance for harassment, verbal abuse, or unsafe conduct toward our delivery drivers or facility personnel.
            </p>
          </section>

          {/* Section 12: Electronic & SMS Communications */}
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>12. Electronic Communications &amp; SMS Terms</h2>
            <p className={styles.paragraph}>
              By creating an account or booking a pickup, you consent to receive electronic receipts, legal notices, and operational notifications by email. Order progress alerts and driver tracking updates may also be delivered via email.
            </p>
            <h3 className={styles.subheading}>SMS / Text Message Terms</h3>
            <p className={styles.paragraph}>
              You may separately opt in to receive SMS text messages from First Eleven Cleaners, including order status updates, service notifications, and delivery alerts. Opting in to SMS is voluntary and is <strong>not</strong> a condition of purchase or account creation.
            </p>
            <ul className={styles.list}>
              <li className={styles.listItem}><strong>Message Frequency:</strong> Message frequency varies based on your order activity and service requests.</li>
              <li className={styles.listItem}><strong>Message &amp; Data Rates:</strong> Standard message and data rates may apply depending on your mobile carrier and plan.</li>
              <li className={styles.listItem}><strong>To Opt Out:</strong> Reply <strong>STOP</strong> to any SMS at any time to cancel. You will receive a single confirmation message and no further texts will be sent.</li>
              <li className={styles.listItem}><strong>For Help:</strong> Reply <strong>HELP</strong> for assistance, or contact us at <a href="mailto:support@firstelevencleaners.com" className={styles.contactLink}>support@firstelevencleaners.com</a> or call <a href="tel:+16822000039" className={styles.contactLink}>(682) 200-0039</a>.</li>
              <li className={styles.listItem}><strong>Carrier Liability:</strong> Mobile carriers are not liable for delayed or undelivered messages.</li>
              <li className={styles.listItem}><strong>Privacy:</strong> We do not sell or share your SMS opt-in data or personal information with third parties for marketing purposes. See our <Link href={ROUTES.privacy} className={styles.contactLink}>Privacy Policy</Link> for full details.</li>
            </ul>
            <p className={styles.paragraph}>
              Promotional SMS communications (offers and promotions) require a separate opt-in and can be revoked independently at any time by replying STOP.
            </p>
          </section>

          {/* Section 13: Governing Law & Dispute Resolution */}
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>13. Governing Law &amp; Dispute Resolution</h2>
            <p className={styles.paragraph}>
              These Terms of Service are governed by and construed in accordance with the substantive laws of the <strong>State of Texas</strong>, without regard to its conflict-of-laws principles.
            </p>
            <p className={styles.paragraph}>
              <strong>Informal Resolution:</strong> Before initiating formal proceedings, both parties agree to attempt good-faith informal resolution by providing written notice to <a href="mailto:legal@firstelevencleaners.com" className={styles.contactLink}>legal@firstelevencleaners.com</a>.
            </p>
            <p className={styles.paragraph}>
              If a dispute cannot be resolved within 30 days of notice, exclusive venue and jurisdiction for any legal action or arbitration shall reside in state or federal courts located in <strong>Dallas County, Texas</strong>.
            </p>
          </section>

          {/* Contact Box */}
          <div className={styles.contactBox}>
            <h3 className={styles.contactTitle}>14. Contact Our Legal Department</h3>
            <p className={styles.contactText}>
              <strong>{LEGAL_NAME}</strong><br />
              Dallas-Fort Worth Metroplex, Texas<br />
              Direct Legal Inquiries: <a href="mailto:legal@firstelevencleaners.com" className={styles.contactLink}>legal@firstelevencleaners.com</a>
            </p>
            <div style={{ marginTop: 'var(--space-4)' }}>
              <Link href={ROUTES.privacy} className={styles.contactLink}>
                Review our Privacy Policy →
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
