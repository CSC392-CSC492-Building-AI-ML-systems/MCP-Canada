'use client';

import { BrandLink } from "@/components/BrandLink";
import Link from 'next/link';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { DESTINATION_LABELS, LIFESTYLE_OPTIONS, PROFILE_KEY, RECOMMENDED_KEY, clearProfile, parseProfile, profileForSave, readSession, removeSession, safeReturnTo, subscribeSession, unresolvedDestinations, writeSession, type GeoPoint, type HeldField, type SearchProfile } from '@/components/workflow/state';
import AddressField from '@/components/map/AddressField';
import styles from '../data/profile.module.css';

const lifestyleOptions = LIFESTYLE_OPTIONS;
const historyOptions = ['Community stories', 'Transport & growth', 'Buildings & heritage'];
const factors = ['Affordability', 'Travel to destination 1', 'Travel to destination 2', 'Nearby amenities', 'Safety', 'Lifestyle match'];
const modes = ['Transit', 'Walk', 'Bike', 'Drive'];
const samples = [
  { name: 'The Wilsons · newcomer family', income: '96000', rent: '2800', trip: 45, priorities: [0, 2, 7], weights: [5, 4, 5, 3, 4, 4] },
  { name: 'Raya · new graduate', income: '58000', rent: '1750', trip: 35, priorities: [1, 3, 6], weights: [5, 5, 0, 4, 3, 4] },
  { name: 'Lisa · single parent', income: '72000', rent: '2400', trip: 30, priorities: [0, 4, 7], weights: [5, 4, 5, 2, 5, 3] },
];
const money = new Intl.NumberFormat('en-CA', {
  style: 'currency', currency: 'CAD', maximumFractionDigits: 0,
});

/** Why a field's latest input wasn't saved; it counts as not provided until it is fixed. */
const heldMessages: Record<HeldField, string> = {
  rent: 'max monthly rent (enter an amount above $0; no budget is used until then)',
  income: 'income (enter an amount above $0, or leave it blank)',
  trip: 'trip length',
  priorities: 'lifestyle priorities (choose up to 3)',
  weights: 'factor weights',
};

/** What an empty form autosaves as, in profileForSave's field order. */
const BLANK_FORM = JSON.stringify({ version: 1, income: '', rent: '', mode: 'Transit', work: '', school: '', trip: 30, priorities: [], weights: [3, 3, 3, 3, 3, 3], interests: [], notes: '', workPoint: null, schoolPoint: null } satisfies SearchProfile);

const noSubscribe = () => () => {};
const readReturnTo = () => safeReturnTo(new URLSearchParams(window.location.search).get('returnTo'));

export default function ProfilePage() {
  // Track writes only for this mounted form. A previous visit must not suppress
  // loading saved destinations into a newly hydrated, initially empty form.
  // `value: null` records that this form removed the profile itself (every field emptied).
  const [ownWrite, setOwnWrite] = useState<{ value: string | null } | null>(null);
  const saveOwnProfile = useCallback((serialized: string | null) => {
    setOwnWrite({ value: serialized });
    if (serialized === null) removeSession(PROFILE_KEY); else writeSession(PROFILE_KEY, serialized);
  }, []);
  const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false);
  const raw = useSyncExternalStore(subscribeSession, () => readSession(PROFILE_KEY), () => null);
  const returnTo = useSyncExternalStore(noSubscribe, readReturnTo, () => null);
  // Remount the form only when the stored profile changes from outside it (first load, clear, another tab).
  const [form, setForm] = useState({ raw, key: 0 });
  if (raw !== form.raw) setForm({ raw, key: ownWrite !== null && raw === ownWrite.value ? form.key : form.key + 1 });
  const saved = parseProfile(raw);
  // Do not mount an empty autosaving form while the server snapshot is still in use.
  if (!hydrated) return <p role="status">Loading saved profile…</p>;
  return <ProfileForm key={form.key} initial={saved} saved={saved} returnTo={returnTo} saveOwnProfile={saveOwnProfile} />;
}
function ProfileForm({ initial, saved, returnTo, saveOwnProfile }: { initial: SearchProfile | null; saved: SearchProfile | null; returnTo: string | null; saveOwnProfile: (serialized: string | null) => void }) {
  const router = useRouter();
  const [sample, setSample] = useState('');
  const [income, setIncome] = useState(initial?.income ?? '');
  const [rent, setRent] = useState(initial?.rent ?? '');
  const [mode, setMode] = useState(initial?.mode ?? 'Transit');
  const [work, setWork] = useState(initial?.work ?? '');
  const [school, setSchool] = useState(initial?.school ?? '');
  const [workPoint, setWorkPoint] = useState<GeoPoint | null>(initial?.workPoint ?? null);
  const [schoolPoint, setSchoolPoint] = useState<GeoPoint | null>(initial?.schoolPoint ?? null);
  const [trip, setTrip] = useState(initial?.trip ?? 30);
  const [priorities, setPriorities] = useState<number[]>(initial?.priorities ?? []);
  const [weights, setWeights] = useState(initial?.weights ?? [3, 3, 3, 3, 3, 3]);
  const [interests, setInterests] = useState<string[]>(initial?.interests ?? []);
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [submitted, setSubmitted] = useState(false);
  const monthly = Number(income) / 12;
  const draft: SearchProfile = { version: 1, income, rent, mode, work, school, trip, priorities, weights, interests, notes, workPoint, schoolPoint };
  // What is saved always matches what the form shows; an invalid field counts as not provided until fixed.
  const { profile: toSave, held } = profileForSave(draft);
  const serialized = JSON.stringify(toSave);
  const valid = held.length === 0 && parseProfile(serialized) !== null;
  // Finding neighbourhoods needs a rent budget and no invalid values; an address still being typed doesn't block it.
  const canSubmit = !!rent.trim() && held.length === 0;

  // Autosave every change so leaving the page (e.g. back to a comparison) shows the same preferences.
  // An empty form is no profile: it is never saved, and emptying every field removes the saved profile,
  // so other pages show "no profile" instead of a blank one with default weights.
  useEffect(() => {
    const stored = readSession(PROFILE_KEY);
    if (serialized === BLANK_FORM) { if (stored !== null) saveOwnProfile(null); return; }
    if (parseProfile(serialized) === null || serialized === stored) return;
    saveOwnProfile(serialized);
  }, [serialized, saveOwnProfile]);
  const notSaved = held.map(field => heldMessages[field]);
  const pendingDestinations = unresolvedDestinations(draft);
  const saveStatus = pendingDestinations.length
    ? `Choose a suggestion for your ${pendingDestinations.map(trip => DESTINATION_LABELS[trip].toLowerCase()).join(" and ")} address to enable travel times. Typed address text alone cannot be used for routing.${held.length ?` Other values also need attention: ${notSaved.join("; ")}.` : " Other valid changes save automatically."}`
    : !saved && serialized === BLANK_FORM ? 'Changes save automatically as you fill in your profile.'
    : notSaved.length ? `✓ Other changes saved. Not saved yet: ${notSaved.join('; ')}.`
    : !rent.trim() ? '✓ Changes saved automatically. Add a max monthly rent to include affordability in your scores.'
    : '✓ Changes saved automatically';

  function applySample(profile: (typeof samples)[number]) {
    setSample(profile.name);
    setIncome(profile.income);
    setRent(profile.rent);
    setTrip(profile.trip);
    setPriorities(profile.priorities);
    setWeights(profile.weights);
    setWork('');
    setSchool('');
    setWorkPoint(null);
    setSchoolPoint(null);
    setMode('Transit');
    setInterests(profile.name.startsWith('Lisa') ? ['Community stories'] : []);
    setNotes('');
  }

  return (
    <div className={styles.page}>
      <nav className={styles.nav} aria-label="Profile navigation">
        <BrandLink className={styles.brand} />
        <span className={styles.current} aria-current="step">Your profile</span>
        <Link href="/housing/">Explore map</Link>
        <Link href="/housing/compare/">Compare</Link>
      </nav>
      <main className={styles.main}>
        <header className={styles.intro}>
          <h1>Your neighbourhood preferences</h1>
          <p>Start with your rent budget, then add the commute and neighbourhood preferences that matter to you.</p>
        </header>

        <div className={styles.profileTools}>{returnTo && <Link href={returnTo}>← Back to comparison</Link>}<small className={styles.saveStatus} role="status">{saveStatus}</small><button type="button" onClick={() => { clearProfile(); router.refresh(); }}>Clear saved profile</button></div>
        <form onChange={() => { setSample(''); setSubmitted(false); }} onSubmit={event => {
          event.preventDefault();
          if (!canSubmit) { setSubmitted(true); return; }
          saveOwnProfile(serialized);
          writeSession(RECOMMENDED_KEY, "[]");
          router.push("/housing/recommended/");
        }}>
          <details className={styles.samples}>
            <summary>Try a sample profile</summary>
            <div className={styles.chips}>
              {samples.map(profile => (
                <button key={profile.name} type="button" aria-pressed={sample === profile.name}
                  onClick={() => { applySample(profile); setSubmitted(false); }}>
                  {profile.name}
                </button>
              ))}
            </div>
          </details>

          <div className={styles.sections}>
            <section className={styles.card} aria-labelledby="profile-budget">
              <h2 id="profile-budget">Budget</h2>
              <p>Enter a monthly rent budget in CAD. Income is optional.</p>
              <div className={styles.fieldGrid}>
                <label>Max monthly rent
                  <input type="number" min="1" step="any" required value={rent} placeholder="2,400" onChange={e => setRent(e.target.value)} />
                </label>
                <label>Annual household income before tax · optional
                  <input type="number" min="1" step="any" value={income} placeholder="72,000" onChange={e => setIncome(e.target.value)} />
                </label>
              </div>
              <div className={styles.context} aria-live="polite">
                <strong>Your budget in context</strong>
                {monthly > 0 && Number(rent) > 0
                  ? <p>{money.format(Number(rent))} is {Math.round(Number(rent) / monthly * 100)}% of {money.format(monthly)} monthly before-tax income. The 30% reference point is {money.format(monthly * .3)}/month.</p>
                  : <p>Add income and rent to see how much of your monthly income the rent would use.</p>}
                <small>Use the 30% figure as a general reference alongside your own budget.</small>
              </div>
            </section>

            <section className={styles.card} aria-labelledby="profile-travel">
              <h2 id="profile-travel">Getting around</h2>
              <p>Type an address, then select a suggestion and wait for “Location found”. Leave either destination blank if it doesn’t apply.</p>
              <div className={styles.fieldGrid}>
                <AddressField label="Destination 1 · optional" hint="For example, your workplace, school, or another regular stop." placeholder="Enter an address or place"
                  text={work} point={workPoint} onChange={(text, point) => { setWork(text); setWorkPoint(point); setSample(''); setSubmitted(false); }} />
                <AddressField label="Destination 2 · optional" hint="For example, a second workplace, campus, or childcare." placeholder="Enter an address or place"
                  text={school} point={schoolPoint} onChange={(text, point) => { setSchool(text); setSchoolPoint(point); setSample(''); setSubmitted(false); }} />
              </div>
              <div className={styles.fieldGrid}>
                <fieldset>
                  <legend>Travel mode</legend>
                  <div className={styles.chips}>
                    {modes.map(option => <button key={option} type="button" aria-pressed={mode === option}
                      onClick={() => { setMode(option); setSample(''); setSubmitted(false); }}>{option}</button>)}
                  </div>
                </fieldset>
                <div>
                  <label>Maximum one-way trip · {trip} min
                    <input type="range" min="0" max="120" step="5" value={trip} onChange={e => setTrip(Number(e.target.value))} />
                  </label>
                  <div className={styles.rangeEnds}><span>0 min</span><span>120 min</span></div>
                </div>
              </div>
            </section>

            <div className={styles.preferenceGrid}>
              <section className={styles.card} aria-labelledby="profile-lifestyle">
                <h2 id="profile-lifestyle">Lifestyle priorities</h2>
                <p>Choose up to 3.</p>
                <div className={styles.chips}>
                  {lifestyleOptions.map((option, index) => {
                    const selected = priorities.includes(index);
                    return <button key={option} type="button" aria-pressed={selected}
                      disabled={!selected && priorities.length === 3}
                      onClick={() => {
                        setPriorities(selected ? priorities.filter(value => value !== index) : [...priorities, index]);
                        setSample('');
                        setSubmitted(false);
                      }}>{option}</button>;
                  })}
                </div>
                <small aria-live="polite">{priorities.length} of 3 selected</small>
              </section>
              <section className={styles.card} id="profile-weights-section" aria-labelledby="profile-weights">
                <h2 id="profile-weights">Recommendation weights</h2>
                <p>Set each factor from 0 (ignore) to 5 (very important). A destination with weight 0 still shows its travel time but does not affect scores or recommendations.</p>
                <div className={styles.weights}>
                  {factors.map((factor, index) => (
                    <label key={factor} className={styles.weight}>
                      <span>{factor}</span>
                      <input type="range" min="0" max="5" value={weights[index]}
                        onChange={e => setWeights(weights.map((value, position) => position === index ? Number(e.target.value) : value))} />
                      <span aria-hidden="true">{weights[index]}</span>
                    </label>
                  ))}
                </div>
              </section>

            </div>

            <section className={styles.card} aria-labelledby="profile-history">
              <h2 id="profile-history">History and learning interests</h2>
              <p>Optional. These interests are for local history and learning.</p>
              <div className={styles.chips}>
                {historyOptions.map(option => <button key={option} type="button" aria-pressed={interests.includes(option)}
                  onClick={() => {
                    setInterests(interests.includes(option) ? interests.filter(value => value !== option) : [...interests, option]);
                    setSample('');
                    setSubmitted(false);
                  }}>{option}</button>)}
              </div>
              <label>Anything else we should know? · optional
                <textarea rows={3} value={notes} onChange={e => setNotes(e.target.value)}
                  placeholder="I enjoy learning how neighbourhoods changed over time." />
              </label>
              <details className={styles.context}>
                <summary>How we use your profile</summary>
                <p>Your entries stay in this browser tab for this session. Income and notes are not sent anywhere. To find travel times, the destination addresses you choose are looked up with Mapbox; walking, cycling and driving times also come from Mapbox, and transit trips are planned by this site&apos;s server. Neither address is stored. Clear your profile at any time.</p>
              </details>
            </section>
          </div>

          <section className={styles.actions} aria-labelledby="profile-actions">
            <div><h2 id="profile-actions">Find your neighbourhood matches</h2>
              <p>See five neighbourhoods ranked using your rent budget, travel times, and weighted priorities. History interests are optional and do not affect the ranking.</p></div>
            <div className={styles.actionButtons}>
              {returnTo && valid && <Link href={returnTo} className={styles.returnLink}>Back to comparison →</Link>}
              <button type="submit">Find my neighbourhoods →</button>
            </div>
          </section>
          <div className={styles.result} aria-live="polite">
            {submitted && <p role="alert">Check your budget, income and preference values before continuing.</p>}
          </div>
        </form>
      </main>
    </div>
  );
}
