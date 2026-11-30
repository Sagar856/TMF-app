import { useCallback, useRef, useState } from 'react';
import {
  BellRing, Check, ChartPie, CreditCard, FileText, Landmark, Layers3, Send, Sparkles, Target, TrendingUp, Wallet, ScanLine,
} from 'lucide-react';
import { cssVars, useChapters } from './landingMotion';
import './FeatureShowcase.css';

const CHAPTERS = [
  {
    key: 'capture', label: 'Capture', icon: ScanLine, title: 'Payments find you.',
    body: 'With your permission, MINARTH spots eligible UPI and SMS payment notifications on Android. Add one, set its category and description, or ignore it, right from the notification.',
    points: ['Review a payment before it is added', 'Needs notification access, which you control'],
    badge: [ScanLine, 'Eligible UPI and SMS payments'],
  },
  {
    key: 'plan', label: 'Plan', icon: ChartPie, title: 'Budgets that keep up.',
    body: 'Set a limit for each spending category and see how much room is left as you record expenses.',
    points: ['A limit for every category', 'Live usage as you spend'],
    badge: [ChartPie, '36% of Food budget left'],
  },
  {
    key: 'see', label: 'See everything', icon: Layers3, title: 'The whole picture, one view.',
    body: 'Bank accounts, cards and cash sit beside investments with daily gold and silver prices, loans and EMIs, and your savings goals.',
    points: ['Investments with daily gold and silver prices', 'Loans, EMIs and goals alongside balances'],
    badge: [TrendingUp, 'Daily gold and silver prices'],
  },
  {
    key: 'mina', label: 'MINA', icon: Sparkles, title: 'An assistant that stays on your device.',
    body: 'Install the optional on-device assistant to ask finance questions and explore monthly reports. Your chat stays on your device, and it confirms before changing categories or budgets.',
    points: ['Monthly reports export as CSV or PDF', 'Optional, and removable at any time'],
    badge: [Sparkles, 'On-device and private'],
  },
] as const;

const SPARK = 'M0 24 C10 22 14 12 26 15 S42 26 54 14 S72 4 84 9 S95 4 100 2';

function CaptureScreen() {
  return (
    <>
      <p className="lp-app-title">Today</p>
      <div className="lp-notif">
        <div className="lp-notif-head"><BellRing /><b>UPI payment</b><small>now</small></div>
        <p>₹480.00 paid to Corner Cafe</p>
        <div className="lp-notif-actions"><span className="is-add">Add</span><span>Category</span><span>Description</span><span>Ignore</span></div>
      </div>
      <div className="lp-list">
        <p className="lp-list-title">Recent</p>
        <div className="lp-tx is-new"><i><Check /></i><span><b>Corner Cafe</b><small>Food · just added</small></span><em>−₹480</em></div>
        <div className="lp-tx"><i><Wallet /></i><span><b>Metro recharge</b><small>Travel</small></span><em>−₹300</em></div>
        <div className="lp-tx"><i><Wallet /></i><span><b>Grocery run</b><small>Food</small></span><em>−₹1,240</em></div>
      </div>
    </>
  );
}

function PlanScreen() {
  return (
    <>
      <p className="lp-app-title">Budgets</p>
      <div className="lp-plan-ring"><b>64%</b><small>of May used</small></div>
      <ul className="lp-limits">
        {[['Food', 64, '₹6.4k / ₹10k'], ['Travel', 38, '₹1.9k / ₹5k'], ['Bills', 82, '₹4.1k / ₹5k']].map(([label, pct, text], i) => (
          <li key={label} style={cssVars({ '--w': `${pct}%`, '--i': i })}>
            <span>{label}</span><em>{text}</em><i />
          </li>
        ))}
      </ul>
    </>
  );
}

function SeeScreen() {
  return (
    <>
      <p className="lp-app-title">Overview</p>
      <div className="lp-tiles">
        <div className="lp-tile lp-tile-wide" style={cssVars({ '--i': 0 })}>
          <small>Accounts</small>
          <p><Landmark />Bank<b>••4821</b></p><p><CreditCard />Card<b>••0917</b></p><p><Wallet />Cash<b>On hand</b></p>
        </div>
        <div className="lp-tile" style={cssVars({ '--i': 1 })}>
          <small>Gold / gram</small><b className="lp-up">▲ 0.8%</b>
          <svg viewBox="0 0 100 28" preserveAspectRatio="none"><path d={SPARK} pathLength="1" /></svg>
        </div>
        <div className="lp-tile" style={cssVars({ '--i': 2 })}>
          <small>Loan EMI</small><b>Due on 5th</b><span className="lp-dots"><i /><i /><i /><i className="is-off" /></span>
        </div>
        <div className="lp-tile lp-tile-wide lp-tile-goal" style={cssVars({ '--i': 3 })}>
          <span className="lp-mini-goal"><Target /></span><span><small>Savings goal</small><b>40% reached</b></span>
          <span className="lp-goal-bar"><i /></span>
        </div>
      </div>
    </>
  );
}

function MinaScreen() {
  return (
    <>
      <p className="lp-app-title"><Sparkles /> MINA</p>
      <div className="lp-chat">
        <p className="lp-bubble lp-bubble-user">How much did I spend on food?</p>
        <div className="lp-reply-slot">
          <p className="lp-typing"><i /><i /><i /></p>
          <p className="lp-bubble lp-bubble-ai">Food is at 64% of its monthly budget so far.</p>
        </div>
        <div className="lp-report"><FileText /><span><b>May report</b><small>CSV · PDF</small></span><Check /></div>
        <div className="lp-confirm"><span>Raise Food budget?</span><b>Confirm</b></div>
      </div>
      <div className="lp-composer"><span>Ask about your money</span><Send /></div>
    </>
  );
}

export function FeatureShowcase() {
  const root = useRef<HTMLElement>(null);
  const [active, setActive] = useState(0);
  const onActive = useCallback((index: number) => setActive(index), []);
  useChapters(root, onActive, true);
  const screens = [CaptureScreen, PlanScreen, SeeScreen, MinaScreen];

  return (
    <section id="welcome-features" ref={root} tabIndex={-1} aria-labelledby="features-title" className="lp-showcase" data-active={active}>
      <div className="lp-wrap">
        <header className="lp-section-head" data-reveal>
          <p className="lp-kicker lp-section-label"><span /> Inside MINARTH</p>
          <h2 id="features-title">From a payment to a plan to the whole picture.</h2>
        </header>
        <div className="lp-showcase-grid">
          <div className="lp-steps">
            <span className="lp-rail" aria-hidden="true"><i /></span>
            <ol className="lp-step-list">
              {CHAPTERS.map(({ key, label, icon: Icon, title, body, points }, i) => (
                <li key={key} className="lp-step" data-on={i === active}>
                  <div className="lp-step-inner">
                    <p className="lp-kicker lp-step-label"><span><Icon size={15} /> {label}</span> 0{i + 1} / 0{CHAPTERS.length}</p>
                    <h3>{title}</h3>
                    <p>{body}</p>
                    <ul>{points.map(point => <li key={point}><Check size={14} />{point}</li>)}</ul>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          <div className="lp-stage-col">
            <div className="lp-sticky">
              <div className="lp-device-stage" aria-hidden="true">
                <div className="lp-aura" />
                <div className="lp-rig3">
                  <div className="lp-device">
                    {[1, 2, 3, 4].map(k => <i key={k} className="lp-dev-thick" style={cssVars({ '--k': k })} />)}
                    <div className="lp-dev-body">
                      <i className="lp-dev-notch" />
                      <div className="lp-status"><span>9:41</span><span>5G ▮▮▮</span></div>
                      <div className="lp-screens">
                        {screens.map((Screen, i) => (
                          <div key={i} className="lp-screen" data-on={i === active}><Screen /></div>
                        ))}
                      </div>
                    </div>
                  </div>
                  {CHAPTERS.map(({ key, badge: [Icon, text] }, i) => (
                    <div key={key} className="lp-badge" data-on={i === active} data-side={i % 2 ? 'right' : 'left'}><Icon />{text}</div>
                  ))}
                </div>
              </div>
              <p className="lp-illus-note">Illustrative previews, not account data.</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
