import { CircleDot, ListChecks, ShieldCheck, Trophy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router';
import battingPhoto from '../assets/home/shots/sachin-defensive.webp';
import { findShot } from '../data/cricketShots';
import { checklist, equipment, faqGroups, fundamentals, knowledge, references } from '../data/cricketLearning';
import { publicRoutes } from '../routes/publicRoutes';
import './learningHub.css';

const chapters = [
  { id: 'batting-fundamentals', title: 'Batting fundamentals' },
  { id: 'cricket-knowledge', title: 'Cricket knowledge' },
  { id: 'fielding-positions', title: 'Fielding positions' },
  { id: 'equipment', title: 'Equipment guide' },
  { id: 'faqs', title: 'FAQs' },
] as const;

const fielding = knowledge.find(topic => topic.title === 'Fielding positions')!;
const fieldSpots = [
  { label: 'Keeper', className: 'keeper' },
  { label: 'Slip', className: 'slip' },
  { label: 'Point', className: 'point' },
  { label: 'Cover', className: 'cover' },
  { label: 'Square leg', className: 'square' },
  { label: 'Midwicket', className: 'midwicket' },
];

function LessonVisual({ kind }: { kind: 'batting' | 'knowledge' | 'fielding' | 'equipment' }) {
  // Replace a diagram here with an imported local image and a description of its instructional detail.
  if (kind === 'batting') return <figure className="lesson-visual lesson-visual--photo">
    <img src={battingPhoto} width={1280} height={562} loading="lazy"
      alt="Sachin Tendulkar steps forward and brings a straight bat down beside the ball." />
    <figcaption>Forward defence ? <a href="/#photo-credits">Photo credit</a></figcaption>
  </figure>;
  if (kind === 'fielding') return <figure className="lesson-visual">
    <div className="field-map" role="img" aria-label="A simplified right-handed field. Cover and point are on the off side, opposite midwicket and square leg. The keeper and slip are behind the striker.">
      <div className="field-map__pitch" aria-hidden="true" />
      {fieldSpots.map(({ label, className }) => <span key={label} aria-hidden="true" className={`field-map__spot field-map__spot--${className}`}>{label}</span>)}
    </div>
    <figcaption>Example positions for a right-handed batter ? Not to scale</figcaption>
  </figure>;
  const steps = kind === 'knowledge' ? [
    { label: 'Delivery', Icon: CircleDot },
    { label: 'Runs and wickets', Icon: ListChecks },
    { label: 'Match result', Icon: Trophy },
  ] : [
    { label: 'Bat fit', Icon: ListChecks },
    { label: 'Protective kit', Icon: ShieldCheck },
    { label: 'Practice ball', Icon: CircleDot },
  ];
  return <figure className="lesson-visual">
    <ul className="lesson-visual__steps">{steps.map(({ label, Icon }) =>
      <li key={label}><Icon size={26} aria-hidden="true" /><span>{label}</span></li>)}</ul>
    <figcaption>{kind === 'knowledge' ? 'From one ball to the match result' : 'Three essentials for getting started'}</figcaption>
  </figure>;
}

function ShotLinks({ slugs }: { slugs: readonly string[] }) {
  return <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
    {slugs.map(slug => (
      <li key={slug}><Link className="learning-hub__link" to={`${publicRoutes.library.path}/${slug}`}>{findShot(slug)?.name}</Link></li>
    ))}
  </ul>;
}

function TopicCard({ title, entries, shots }: {
  title: string;
  entries: readonly (readonly [string, string])[];
  shots?: readonly string[];
}) {
  return (
    <article className="learning-hub__card">
      <h3>{title}</h3>
      <dl className="space-y-3">
        {entries.map(([term, description]) => (
          <div key={term}><dt className="font-medium">{term}</dt><dd className="supporting-text">{description}</dd></div>
        ))}
      </dl>
      {shots && <ShotLinks slugs={shots} />}
    </article>
  );
}

function ReferenceLinks({ links }: { links: readonly { label: string; href: string }[] }) {
  return (
    <div className="space-y-2 text-sm">
      <p className="font-semibold">Further reading</p>
      <ul className="flex flex-wrap gap-x-5 gap-y-2">
        {links.map(({ label, href }) => <li key={href}><a className="learning-hub__link" href={href}>{label}</a></li>)}
      </ul>
    </div>
  );
}

function FaqAccordion({ title, questions }: {
  title: string;
  questions: readonly { question: string; answer: string }[];
}) {
  return (
    <section className="learning-hub__card">
      <h3>{title}</h3>
      {questions.map(({ question, answer }) => (
        <details key={question} className="learning-hub__faq">
          <summary>{question}</summary>
          <p className="supporting-text pb-3">{answer}</p>
        </details>
      ))}
    </section>
  );
}

export function LearningHubPage() {
  const { hash } = useLocation();
  const [active, setActive] = useState<string>(chapters[0].id);
  useEffect(() => {
    const sections = chapters.map(({ id }) => document.getElementById(id));
    const update = () => {
      const current = sections.filter(section => section && section.getBoundingClientRect().top <= 110).pop();
      setActive(current?.id ?? chapters[0].id);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);
  useEffect(() => {
    const chapter = chapters.find(({ id }) => hash === `#${id}`);
    if (!chapter) return;
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(chapter.id);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView();
    });
    return () => cancelAnimationFrame(frame);
  }, [hash]);
  return (
    <div className="learning-hub">
      <header className="editorial-heading learning-hub__hero">
        <h1 className="page-title">Cricket Learning Hub</h1>
        <p className="editorial-intro">Set up at the crease, read a delivery and choose a shot. Explore the fundamentals at your own pace.</p>
        <div className="flex flex-wrap gap-3">
          <Link className="text-link" to={publicRoutes.library.path}>Explore the Shot Library</Link>
          <Link className="text-link" to={publicRoutes.analyzer.path}>Open Analyzer</Link>
        </div>
      </header>

      <nav className="learning-hub__chapters" aria-label="On this page">
        {chapters.map(({ id, title }) => (
          <a key={id} aria-current={active === id ? 'location' : undefined} href={`#${id}`}>{title}</a>
        ))}
      </nav><div className="learning-chapters">

      <section id="batting-fundamentals" tabIndex={-1} aria-labelledby="batting-title">
        <div className="lesson-lead"><div><h2 id="batting-title" className="section-title">Batting fundamentals</h2>
        <p className="supporting-text">Try one cue at a time with a soft ball or a shadow swing. These are general coaching cues.</p></div><LessonVisual kind="batting" /></div>
        <div className="learning-hub__grid learning-hub__grid--fundamentals">
          {fundamentals.map(({ title, explanation, mistake, cue, shot }) => (
            <article key={title} className="learning-hub__card">
              <h3>{title}</h3>
              <p className="supporting-text">{explanation}</p>
              <dl className="lesson-notes">
                <div><dt className="font-medium">Common mistake</dt><dd className="supporting-text">{mistake}</dd></div>
                <div><dt className="font-medium text-[var(--color-highlight)]">Coaching cue</dt><dd className="supporting-text">{cue}</dd></div>
              </dl>
              <ShotLinks slugs={[shot]} />
            </article>
          ))}
        </div>
        <ReferenceLinks links={references.batting} />
      </section>

      <section id="cricket-knowledge" tabIndex={-1} aria-labelledby="knowledge-title">
        <div className="lesson-lead"><div><h2 id="knowledge-title" className="section-title">Cricket knowledge</h2>
          <p className="supporting-text">Follow what happens from the delivery to the end of a match.</p></div><LessonVisual kind="knowledge" /></div>
        <div className="learning-hub__grid">{knowledge.filter(topic => topic !== fielding).map(topic => <TopicCard key={topic.title} {...topic} />)}</div>
        <ReferenceLinks links={references.knowledge} />
      </section>

      <section id="fielding-positions" tabIndex={-1} aria-labelledby="fielding-title">
        <div className="lesson-lead"><div><h2 id="fielding-title" className="section-title">Fielding positions</h2>
          <p className="supporting-text">Use the pitch and batter as reference points.</p></div><LessonVisual kind="fielding" /></div>
        <dl className="learning-hub__grid">{fielding.entries.map(([term, description]) =>
          <div className="learning-hub__card" key={term}><dt className="font-semibold">{term}</dt><dd className="supporting-text">{description}</dd></div>)}</dl>
      </section>

      <section id="equipment" tabIndex={-1} aria-labelledby="equipment-title">
        <div className="lesson-lead"><div><h2 id="equipment-title" className="section-title">Equipment guide</h2>
          <p className="supporting-text">Choose a bat you can control and protective kit that fits.</p></div><LessonVisual kind="equipment" /></div>
        <div className="learning-hub__grid">{equipment.map(topic => <TopicCard key={topic.title} {...topic} />)}</div>
        <div className="learning-hub__card kit-checklist">
          <h3 className="flex items-center gap-2"><ListChecks size={20} aria-hidden="true" /> Beginner equipment checklist</h3>
          <ul className="supporting-text list-disc space-y-1 pl-5">{checklist.map(item => <li key={item}>{item}</li>)}</ul>
        </div>
        <ReferenceLinks links={references.equipment} />
      </section>

      <section id="faqs" tabIndex={-1} aria-labelledby="faq-title">
        <h2 id="faq-title" className="section-title">Frequently asked questions</h2>
        <p className="supporting-text">Find answers about cricket basics and using the Analyzer.</p>
        <div className="learning-hub__grid">{faqGroups.map(group => <FaqAccordion key={group.title} {...group} />)}</div>
      </section>
      </div>
    </div>
  );
}
