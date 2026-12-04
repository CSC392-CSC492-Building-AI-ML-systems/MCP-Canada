import Link from "next/link";
import styles from "./workflow.module.css";

export function WorkflowHeader({ compare = false, profileLink = "/housing/profile/" }: { compare?: boolean; profileLink?: string }) {
  return <header className={styles.header}>
    <div className={styles.headerIdentity}>
      <Link href="/" className={styles.brand}>NEIGHBOURHOOD / EXPLORER</Link>
      <span className={styles.context}>Toronto · Neighbourhoods</span>
    </div>
    <nav aria-label="Exploration views">
      <Link href="/housing/" aria-current={compare ? undefined : "page"}>Historical map</Link>
      <Link href="/housing/compare/" aria-current={compare ? "page" : undefined}>Compare</Link>
    </nav>
    {/* eslint-disable-next-line @next/next/no-img-element -- fixed-size local Figma icon */}
    <Link href={profileLink} className={styles.profile} aria-label="Open your profile"><img src="/icons/explorer/profile.svg" width={24} height={24} alt="" /></Link>
  </header>;
}
