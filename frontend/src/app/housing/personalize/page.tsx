import type { Metadata } from 'next';
import Link from 'next/link';
import styles from './personalize.module.css';

export const metadata: Metadata = { title: 'Choose how to explore | Neighbourhood Explorer' };

export default function PersonalizePage() {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link href="/" className={styles.brand}>NEIGHBOURHOOD / EXPLORER</Link>
          <Link href="/housing/profile/" className={styles.profile} aria-label="Open your profile">
            {/* eslint-disable-next-line @next/next/no-img-element -- local Figma icon */}
            <img src="/icons/explorer/profile.svg" width={24} height={24} alt="" />
          </Link>
        </div>
      </header>

      <main className={styles.main}>
        <div className={styles.introduction}>
          <h1>How would you like to explore?</h1>
          <p className={styles.intro}>Set your preferences to get a starting point, or open the historical map and choose a place yourself.</p>
        </div>

        <div className={styles.choices}>
          <section className={`${styles.card} ${styles.tailored}`} aria-labelledby="personalize-heading">
            <div className={styles.preferencesArt} aria-hidden="true">
              <div className={styles.sliders}><span /><span /><span /></div>
            </div>
            <h2 id="personalize-heading">Personalize my search</h2>
            <p>Tell us what you’d look for in a neighbourhood.</p>
            <ul className={styles.checklist}>
              <li>Budget</li>
              <li>Travel to your regular destinations</li>
              <li>Everyday needs &amp; lifestyle</li>
              <li>Your priorities &amp; history interests</li>
            </ul>
            <div className={styles.action}>
              <Link href="/housing/profile/" className={styles.primary}>Fill out my preferences <span aria-hidden="true">→</span></Link>
              <p>Optional questions can be left blank.</p>
            </div>
          </section>

          <section className={styles.card} aria-labelledby="explore-heading">
            <div className={styles.mapArt} aria-hidden="true"><span /></div>
            <h2 id="explore-heading">Browse the historical map</h2>
            <p>Search for a Toronto neighbourhood, street, or building and see how the area changed over time.</p>
            <Link href="/housing/" className={styles.secondary}>
              Open the historical map <span aria-hidden="true">→</span>
            </Link>
          </section>
        </div>
      </main>
    </div>
  );
}
