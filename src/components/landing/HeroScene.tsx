import { useRef, type ReactNode } from 'react';
import { BellRing, Check, CreditCard, Hand, Landmark, Pause, Play, Sparkles, Wallet } from 'lucide-react';
import { cssVars, useSpin } from './landingMotion';
import './HeroScene.css';

type Props = { paused: boolean; onTogglePause: () => void; animated: boolean };

const THICKNESS = [1, 2, 3, 4, 5];
const COIN_SLICES = [-4, -3, -2, -1, 0, 1, 2, 3, 4];
const SPARKS = [
  [8, 22, 3, 0, 7], [18, 70, 2, 1.4, 9], [27, 12, 2, 3.1, 8], [42, 88, 3, 2.2, 10], [58, 6, 2, 4.4, 8],
  [66, 78, 2, 0.8, 11], [78, 20, 3, 5.1, 9], [88, 62, 2, 2.9, 7], [94, 34, 2, 1.1, 10], [12, 46, 2, 3.7, 12],
  [50, 94, 2, 4.8, 9], [74, 92, 3, 0.4, 8],
];
const CHART = 'M0 33 C9 31 13 21 23 24 S38 35 49 21 S66 7 77 14 S91 6 100 3';

function Slab({ name, z, children }: { name: string; z: number; children?: ReactNode }) {
  return (
    <div className={`lp-slab lp-slab-${name}`} style={cssVars({ '--z': z })}>
      {THICKNESS.map(k => <i key={k} className="lp-thick" style={cssVars({ '--k': k })} />)}
      <div className="lp-face">{children}</div>
    </div>
  );
}

function Coin({ x, y, z, size, delay }: { x: number; y: number; z: number; size: number; delay: number }) {
  return (
    <div className="lp-float lp-coin" style={cssVars({ '--x': x, '--y': y, '--z': z, '--s': size, '--d': `${delay}s` })}>
      <div className="lp-coin-spin">
        {COIN_SLICES.map(k => (
          <i key={k} className={Math.abs(k) === 4 ? `lp-coin-face${k < 0 ? ' is-back' : ''}` : 'lp-coin-rim'} style={cssVars({ '--k': k })}>
            {Math.abs(k) === 4 ? 'M' : null}
          </i>
        ))}
      </div>
    </div>
  );
}

export function HeroScene({ paused, onTogglePause, animated }: Props) {
  const scene = useRef<HTMLDivElement>(null);
  useSpin(scene, animated && !paused);

  return (
    <div className="lp-hero-art">
      <div className="lp-scene" ref={scene} aria-hidden="true">
        <div className="lp-stage">
          <div className="lp-glow" />
          {SPARKS.map(([x, y, size, delay, duration], i) => (
            <i key={i} className="lp-spark" style={cssVars({ '--x': `${x}%`, '--y': `${y}%`, '--s': size, '--d': `${delay}s`, '--t': `${duration}s` })} />
          ))}
          <div className="lp-tilt">
            <i className="lp-shock" />
            <div className="lp-sway">
              <div className="lp-pop">
                <div className="lp-rig">
                  <i className="lp-shadow" />
                  <Slab name="accounts" z={0}>
                    <div className="lp-row"><b><Landmark />Bank</b><small>•••• 4821</small></div>
                    <div className="lp-row"><b><CreditCard />Card</b><small>•••• 0917</small></div>
                    <div className="lp-row"><b><Wallet />Cash</b><small>On hand</small></div>
                  </Slab>
                  <Slab name="budgets" z={14}>
                    <div className="lp-gauge"><span><b>64%</b></span></div>
                    <div className="lp-bars">
                      {[['Food', 64], ['Travel', 38], ['Bills', 82]].map(([label, pct], i) => (
                        <p key={label}><small>{label}</small><span><i style={cssVars({ '--w': `${pct}%`, '--i': i })} /></span></p>
                      ))}
                    </div>
                  </Slab>
                  <Slab name="cash" z={28}>
                    <div className="lp-row lp-row-head"><small>CASH FLOW</small><em>+12.4%</em></div>
                    <svg className="lp-chart" viewBox="0 0 100 40" preserveAspectRatio="none">
                      <defs>
                        <linearGradient id="lp-hero-area" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0" stopColor="currentColor" stopOpacity=".5" /><stop offset="1" stopColor="currentColor" stopOpacity="0" />
                        </linearGradient>
                      </defs>
                      <path d={`${CHART} V40 H0Z`} fill="url(#lp-hero-area)" className="lp-area" />
                      <path d={CHART} pathLength="1" className="lp-line" />
                    </svg>
                  </Slab>
                </div>
              </div>
            </div>
            <div className="lp-float lp-chip-pos" style={cssVars({ '--x': -37, '--y': -28, '--z': 26, '--d': '0s' })}>
              <div className="lp-chip">
                <span className="lp-chip-icon"><BellRing /></span>
                <span><b>UPI payment</b><small>Ready for review</small></span><Check className="lp-chip-check" />
              </div>
            </div>
            <div className="lp-float lp-chip-pos" style={cssVars({ '--x': 34, '--y': -10, '--z': 36, '--d': '-2.4s' })}>
              <div className="lp-chip lp-chip-ring">
                <span className="lp-mini-ring"><b>64%</b></span>
                <span><b>Food budget</b><small>36% left</small></span>
              </div>
            </div>
            <div className="lp-float lp-chip-pos" style={cssVars({ '--x': 22, '--y': 28, '--z': 30, '--d': '-4.1s' })}>
              <div className="lp-chip lp-chip-mina">
                <span className="lp-chip-icon"><Sparkles /></span>
                <span><b>MINA</b><small>On-device AI</small></span>
                <span className="lp-wave">{[5, 9, 14, 8, 12, 6].map((h, i) => <i key={i} style={cssVars({ '--h': h, '--i': i })} />)}</span>
              </div>
            </div>
            <Coin x={-34} y={20} z={22} size={11} delay={0} />
            <Coin x={38} y={-34} z={18} size={8} delay={-2} />
            <Coin x={-13} y={25} z={40} size={7} delay={-3.4} />
          </div>
        </div>
      </div>
      <div className="lp-scene-bar">
        <span><Hand size={13} /> Drag to spin <i /> Tap for a burst</span>
        <button className="lp-motion" type="button" onClick={onTogglePause} aria-pressed={paused}
          aria-label="Pause illustration animation">
          {paused ? <Play size={13} /> : <Pause size={13} />}
        </button>
      </div>
      <p className="lp-scene-note">Illustrative preview, not account data.</p>
    </div>
  );
}
