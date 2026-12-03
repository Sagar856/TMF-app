import React, { Fragment, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, Globe2, Monitor, Smartphone } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { BrandMark } from './BrandMark';
import { AuthModal } from './AuthModal';
import { HeroScene } from './landing/HeroScene';
import { FeatureShowcase } from './landing/FeatureShowcase';
import { CapabilityMarquee, FeatureBento } from './landing/FeatureBento';
import { cssVars, magneticHandlers, SIDE_DEPTH_PX, sideFit, useLandingMotion, useReveal } from './landing/landingMotion';
import { prefersReducedMotion, useReducedMotion } from '../hooks/useReducedMotion';
import './LandingPage.css';

type Props = {
  mode: 'login' | 'register' | 'mfa' | 'set_new_password' | null;
  onModeChange: (mode: 'login' | 'register' | null) => void;
  onSuccess: React.ComponentProps<typeof AuthModal>['onSuccess'];
};
type FormMode = NonNullable<Props['mode']>;
type Layout = 'side' | 'sheet';
/** Where the form was launched from: the pressed control's centre and the page row it should pivot around. */
type Launch = { id: number; x: number; y: number; originY: number; top: number };

// Long enough for the form's exit animation (about 0.45s) and the page's return slide to settle.
const EXIT_MS = 520;
const HEADLINE = [['Clarity', 'for'], ['your', 'money.']];
const SIDE_TILT_DEG = 10;

/** Android and narrow viewports use the top panel, leaving the introduction visible below. */
function detectLayout(): Layout {
  if (typeof window === 'undefined') return 'side';
  return Capacitor.isNativePlatform() || window.matchMedia?.('(max-width: 759px)').matches ? 'sheet' : 'side';
}

function measureSideFit(tilt: number) {
  if (typeof document === 'undefined') return .6;
  const html = document.documentElement;
  return sideFit(html.clientWidth || window.innerWidth, parseFloat(getComputedStyle(html).fontSize) || 16, tilt);
}

// Section jumps should not add an unmanaged history entry underneath an auth dialog.
function jumpToSection(event: React.MouseEvent<HTMLAnchorElement>) {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const section = document.getElementById(event.currentTarget.hash.slice(1));
  if (!section) return;
  event.preventDefault();
  section.focus({ preventScroll: true });
  section.scrollIntoView({ behavior: prefersReducedMotion() ? 'instant' : 'smooth' });
}

export default function LandingPage({ mode, onModeChange, onSuccess }: Props) {
  const reduced = useReducedMotion();
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState<FormMode | null>(mode);
  const [launch, setLaunch] = useState<Launch | null>(null);
  const [layout, setLayout] = useState(detectLayout);
  const tilt = reduced ? 0 : SIDE_TILT_DEG;
  const [fit, setFit] = useState(.6);
  const root = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);

  // The form stays mounted while it plays its exit animation after `mode` has already been cleared.
  if (mode && held !== mode) setHeld(mode);
  const closing = !mode && held !== null && held !== 'set_new_password' && !reduced;
  const phase = mode ? 'open' : closing ? 'closing' : 'idle';
  const shown = mode ?? (closing ? held : null);
  const showLanding = mode !== 'set_new_password';
  useEffect(() => {
    const query = window.matchMedia('(max-width: 759px)');
    const resize = () => setLayout(detectLayout());
    const refit = () => setFit(measureSideFit(tilt));
    refit();
    query.addEventListener('change', resize);
    window.addEventListener('resize', refit);
    return () => {
      query.removeEventListener('change', resize);
      window.removeEventListener('resize', refit);
    };
  }, [tilt]);

  useEffect(() => {
    if (mode || held === null) return;
    const timer = setTimeout(() => setHeld(null), closing ? EXIT_MS : 0);
    return () => clearTimeout(timer);
  }, [mode, held, closing]);

  useLandingMotion(root, showLanding && !reduced && phase !== 'open');
  useReveal(root, showLanding);

  const openForm = (next: 'login' | 'register', button: HTMLButtonElement) => {
    opener.current = button;
    const box = button.getBoundingClientRect();
    setLaunch(previous => ({
      id: (previous?.id ?? 0) + 1, x: box.left + box.width / 2, y: box.top + box.height / 2,
      originY: window.scrollY + window.innerHeight / 2, top: window.scrollY,
    }));
    onModeChange(next);
  };
  useEffect(() => {
    if (!mode && opener.current) {
      opener.current.focus({ preventScroll: true });
      opener.current = null;
    }
  }, [mode]);

  return (
    <div className="lp-root" data-auth={phase} data-layout={layout}
      style={cssVars({
        '--lp-fit': fit, '--lp-tilt': `${tilt}deg`, '--lp-depth': `${SIDE_DEPTH_PX}px`,
        ...(launch ? { '--lp-origin-y': `${launch.originY}px`, '--lp-top': `${launch.top}px` } : {}),
      })}>
    {showLanding && <div className="lp" ref={root} inert={phase === 'open'} data-paused={paused || phase === 'open'}>
      <a className="skip-link" href="#welcome-main" onClick={jumpToSection}>Skip to overview</a>
      <header className="lp-header">
        <div className="lp-wrap lp-bar">
          <a className="lp-brand" href="#welcome-main" onClick={jumpToSection} aria-label="MINARTH overview"><BrandMark className="lp-mark"/>MINARTH</a>
          <nav className="lp-nav" aria-label="Product navigation">
            <a href="#welcome-main" onClick={jumpToSection}>Overview</a>
            <a href="#welcome-features" onClick={jumpToSection}>Features</a>
            <a href="#welcome-more" onClick={jumpToSection}>More</a>
          </nav>
          <div className="lp-account">
            <button type="button" className="lp-login" onClick={event => openForm('login', event.currentTarget)}>Sign in</button>
            <button type="button" className="lp-button lp-primary" onClick={event => openForm('register', event.currentTarget)}>Sign up <ArrowRight size={15}/></button>
          </div>
        </div>
        <span className="lp-progress" aria-hidden="true"/>
      </header>
      <main id="welcome-main" tabIndex={-1}>
        <section className="lp-hero" aria-labelledby="welcome-title">
          <div className="lp-hero-bg" aria-hidden="true">
            <i className="lp-aurora lp-a1"/><i className="lp-aurora lp-a2"/><i className="lp-aurora lp-a3"/>
            <div className="lp-grid"/>
            <div className="lp-floor"><i/></div>
          </div>
          <div className="lp-wrap lp-hero-grid">
            <div className="lp-intro">
              <span className="lp-kicker lp-edition lp-in" style={cssVars({ '--i': 0 })}><i/> Personal finance workspace</span>
              <h1 id="welcome-title">
                {HEADLINE.map((line, row) => (
                  <Fragment key={row}>
                    {row > 0 && ' '}
                    <span className={`lp-hl${row ? ' lp-hl-accent' : ''}`}>
                      {line.map((word, column) => (
                        <Fragment key={word}>
                          {column > 0 && ' '}
                          <span className="lp-word" style={cssVars({ '--w': row * 2 + column })}><span>{word}</span></span>
                        </Fragment>
                      ))}
                    </span>
                  </Fragment>
                ))}
              </h1>
              <p className="lp-in" style={cssVars({ '--i': 3 })}>Track spending, plan budgets, and see your accounts in one place. MINARTH connects the everyday details to the bigger picture.</p>
              <div className="lp-actions lp-in" style={cssVars({ '--i': 4 })}>
                <button type="button" className="lp-button lp-primary lp-magnetic" {...magneticHandlers}
                  onClick={event => openForm('register', event.currentTarget)}>Create an account <ArrowRight size={17}/></button>
                <a className="lp-button lp-secondary lp-magnetic" {...magneticHandlers} href="#welcome-features" onClick={jumpToSection}>Explore features <ArrowDown size={16}/></a>
              </div>
              <div className="lp-platforms lp-in" style={cssVars({ '--i': 5 })}><Monitor size={14}/> Web app <i/> <Smartphone size={14}/> Android</div>
            </div>
            <HeroScene paused={paused} onTogglePause={() => setPaused(value => !value)} animated={!reduced} />
          </div>
        </section>
        <CapabilityMarquee />
        <FeatureShowcase />
        <FeatureBento />
        <section className="lp-cta" aria-labelledby="cta-title">
          <div className="lp-wrap">
            <div className="lp-cta-card" data-reveal>
              <div className="lp-orb" aria-hidden="true"><i/><i/><i/><b/></div>
              <div className="lp-cta-copy">
                <h2 id="cta-title">Ready for a clearer view of your money?</h2>
                <p>Create an account to start tracking, or sign in to pick up where you left off.</p>
                <div className="lp-actions">
                  <button type="button" className="lp-button lp-primary lp-magnetic" {...magneticHandlers}
                    onClick={event => openForm('register', event.currentTarget)}>Create an account <ArrowRight size={17}/></button>
                  <button type="button" className="lp-button lp-secondary lp-magnetic" {...magneticHandlers}
                    onClick={event => openForm('login', event.currentTarget)}>Sign in</button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>
      <footer className="lp-wrap lp-footer"><span><Globe2 size={14}/> MINARTH &nbsp;/&nbsp; Personal finance</span><a href="./privacy.html">Privacy policy</a></footer>
    </div>}
    {shown && <AuthModal key={`${launch?.id ?? 0}:${shown}`} initialMode={shown} canClose={shown !== 'set_new_password'}
      closing={phase === 'closing'} layout={layout} solo={!showLanding} origin={launch ? { x: launch.x, y: launch.y } : undefined}
      onClose={() => onModeChange(null)} onSuccess={onSuccess} />}
    </div>
  );
}
