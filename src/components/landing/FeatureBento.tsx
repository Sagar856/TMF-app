import {
  Banknote, Coins, FileText, Landmark, Lock, Palette, PiggyBank, Receipt, ShieldCheck, Smartphone, Sparkles, Target, TrendingUp,
} from 'lucide-react';
import { cssVars, tiltHandlers } from './landingMotion';
import './FeatureBento.css';

const CAPABILITIES = [
  'UPI and SMS capture', 'Category budgets', 'Accounts and cards', 'Investments', 'Loans and EMIs',
  'Savings goals', 'MINA assistant', 'Monthly reports', 'Light and dark themes', 'Web and Android',
];

export function CapabilityMarquee() {
  return (
    <div className="lp-marquee" aria-label="Capabilities">
      {[0, 1].map(copy => (
        <ul key={copy} className="lp-marquee-track" aria-hidden={copy === 1 || undefined}>
          {CAPABILITIES.map(item => <li key={item}><i />{item}</li>)}
        </ul>
      ))}
    </div>
  );
}

const PALETTE_SHIFTS = [0, -125, -50, 65, 140];

export function FeatureBento() {
  const tilt = tiltHandlers(6);
  return (
    <section id="welcome-more" tabIndex={-1} aria-labelledby="more-title" className="lp-wrap lp-more">
      <header className="lp-section-head" data-reveal>
        <p className="lp-kicker lp-section-label"><span /> And everything around it</p>
        <h2 id="more-title">Built for the whole of your money.</h2>
      </header>
      <div className="lp-bento">
        <article className="lp-tile-card lp-b-accounts" data-reveal style={cssVars({ '--d': '0s' })} {...tilt}>
          <div className="lp-b-art lp-fan" aria-hidden="true">
            <span><Landmark />Bank</span><span><Banknote />Cash</span><span><Receipt />Card</span>
          </div>
          <h3><Landmark size={16} /> Accounts and cards</h3>
          <p>Bank accounts, cards and cash, balanced together so every payment lands where it belongs.</p>
        </article>
        <article className="lp-tile-card lp-b-invest" data-reveal style={cssVars({ '--d': '.08s' })} {...tilt}>
          <div className="lp-b-art lp-chart-art" aria-hidden="true">
            <svg viewBox="0 0 120 50" preserveAspectRatio="none"><path pathLength="1" d="M0 40 C14 38 20 24 34 28 S54 44 68 26 S92 8 104 14 S116 8 120 4" /></svg>
            <em><Coins size={13} /> Gold <b>▲</b></em>
          </div>
          <h3><TrendingUp size={16} /> Investments and market prices</h3>
          <p>Follow your holdings alongside daily gold and silver prices.</p>
        </article>
        <article className="lp-tile-card lp-b-loans" data-reveal style={cssVars({ '--d': '.04s' })} {...tilt}>
          <div className="lp-b-art lp-emi" aria-hidden="true">{[0, 1, 2, 3, 4, 5].map(i => <i key={i} className={i > 3 ? 'is-off' : ''} style={cssVars({ '--i': i })} />)}</div>
          <h3><PiggyBank size={16} /> Loans and EMIs</h3>
          <p>See what is due and how far along each loan is.</p>
        </article>
        <article className="lp-tile-card lp-b-goals" data-reveal style={cssVars({ '--d': '.1s' })} {...tilt}>
          <div className="lp-b-art" aria-hidden="true"><span className="lp-goal-ring" /></div>
          <h3><Target size={16} /> Savings goals</h3>
          <p>Give every goal a target and watch it fill.</p>
        </article>
        <article className="lp-tile-card lp-b-reports" data-reveal style={cssVars({ '--d': '.06s' })} {...tilt}>
          <div className="lp-b-art lp-doc" aria-hidden="true"><FileText />{[88, 64, 76, 48].map((w, i) => <i key={i} style={cssVars({ '--w': `${w}%`, '--i': i })} />)}</div>
          <h3><Sparkles size={16} /> Reports with MINA</h3>
          <p>Explore monthly reports with the optional on-device assistant, then export them as CSV or PDF.</p>
        </article>
        <article className="lp-tile-card lp-b-private" data-reveal style={cssVars({ '--d': '.02s' })} {...tilt}>
          <div className="lp-b-art lp-lock" aria-hidden="true"><i /><i /><Lock /></div>
          <h3><ShieldCheck size={16} /> Private by design</h3>
          <p>Records are scoped to your account with row-level security, and an optional passcode can lock the app on your device.</p>
        </article>
        <article className="lp-tile-card lp-b-looks" data-reveal style={cssVars({ '--d': '.1s' })} {...tilt}>
          <div className="lp-b-art lp-swatches" aria-hidden="true">
            {PALETTE_SHIFTS.map((shift, i) => <i key={shift} style={cssVars({ '--s': shift, '--i': i })} />)}
          </div>
          <h3><Palette size={16} /> Make it yours</h3>
          <p>Five colour palettes, each in light and dark, on web and <Smartphone size={13} className="lp-inline-icon" /> Android.</p>
        </article>
      </div>
    </section>
  );
}
