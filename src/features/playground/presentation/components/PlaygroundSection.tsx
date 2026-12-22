import React from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, Sparkles } from 'lucide-react'
import { GlassCard } from '@shared/components/cards/GlassCard'
import { FadeIn } from '@shared/components/animations/FadeIn'
import type { PlaygroundExperiment } from '../../domain/entities/playgroundEntities'

interface PlaygroundSectionProps {
  experiments: PlaygroundExperiment[];
}

// Point on a circle of radius r around (cx, cy), angle in degrees (SVG y-down).
const polar = (cx: number, cy: number, r: number, deg: number) => {
  const a = (deg * Math.PI) / 180
  return `${(cx + Math.cos(a) * r).toFixed(1)} ${(cy + Math.sin(a) * r).toFixed(1)}`
}

const sector = (cx: number, cy: number, r: number, from: number, to: number) =>
  `M ${cx} ${cy} L ${polar(cx, cy, r, from)} A ${r} ${r} 0 0 1 ${polar(cx, cy, r, to)} Z`

// A flat drawing of the jelly wedge for the card, so the home page doesn't
// load three.js. Bands match the 3D version: red, cream, lime, rind.
const MelonJellyThumb: React.FC = () => {
  const cx = 168
  const cy = 22
  const r = 118
  const from = 112
  const to = 184
  const bands = [
    { k: 1, top: '#2f6a27', side: '#1d4a18' },
    { k: 0.94, top: '#b9d47c', side: '#8fae55' },
    { k: 0.89, top: '#f6efd2', side: '#e3d8b0' },
    { k: 0.8, top: '#e43a55', side: '#b82540' },
  ]
  return (
    <svg viewBox="0 0 220 160" className="w-full h-full" aria-hidden="true">
      <defs>
        <radialGradient id="mj-shine" cx="0.42" cy="0.32" r="0.55">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.75" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="112" cy="146" rx="78" ry="9" fill="#000" opacity="0.08" />
      {/* thickness */}
      <g transform="translate(0 16)" strokeLinejoin="round">
        {bands.map((b) => (
          <path key={`s${b.k}`} d={sector(cx, cy, r * b.k, from, to)} fill={b.side} stroke={b.side} strokeWidth="10" />
        ))}
      </g>
      {/* top face */}
      <g strokeLinejoin="round">
        {bands.map((b) => (
          <path key={`t${b.k}`} d={sector(cx, cy, r * b.k, from, to)} fill={b.top} stroke={b.top} strokeWidth="10" />
        ))}
      </g>
      <path d={sector(cx, cy, r * 0.62, from + 8, to - 14)} fill="url(#mj-shine)" />
    </svg>
  )
}

const thumbs: Record<string, React.FC> = {
  'melon-jelly': MelonJellyThumb,
}

export const PlaygroundSection: React.FC<PlaygroundSectionProps> = ({ experiments }) => {
  return (
    <section id="playground" className="py-20 border-t border-border-subtle/35">
      <div className="max-w-6xl mx-auto space-y-12">
        <div className="text-left max-w-2xl">
          <FadeIn direction="up">
            <p className="text-xs font-mono font-bold tracking-widest text-accent-emerald uppercase">
              // PLAYGROUND
            </p>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-white mt-2 font-display">
              Playground
            </h2>
            <p className="text-text-dim mt-4">
              Small interactive experiments I build for fun. Open one and play with it.
            </p>
          </FadeIn>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {experiments.map((experiment, idx) => {
            const Thumb = thumbs[experiment.id]
            return (
              <FadeIn key={experiment.id} direction="up" delay={idx * 0.08}>
                <Link
                  to={experiment.path}
                  data-cursor-label="play"
                  className="block group h-full"
                >
                  <GlassCard glowColor="emerald" className="h-full flex flex-col group-hover:border-accent-emerald/40">
                    <div className="space-y-4 text-left">
                      <div className="w-full aspect-[4/3] rounded-lg overflow-hidden border border-border-subtle bg-[#f1f0ec] flex items-center justify-center p-4">
                        <div className="w-full h-full transition-transform duration-500 ease-out group-hover:scale-[1.06] group-hover:-rotate-2">
                          {Thumb ? <Thumb /> : null}
                        </div>
                      </div>
                      <div className="space-y-2">
                        <h3 className="text-lg font-bold font-display text-white tracking-tight group-hover:text-accent-emerald transition-colors flex items-center justify-between">
                          <span>{experiment.title}</span>
                          <ArrowUpRight size={16} className="text-slate-600 group-hover:text-accent-emerald transition-colors flex-shrink-0 ml-2" />
                        </h3>
                        <p className="text-sm text-text-dim leading-relaxed">{experiment.description}</p>
                      </div>
                      <div className="flex flex-wrap gap-2 pt-1">
                        {experiment.tags.map((tag) => (
                          <span
                            key={tag}
                            className="text-[10px] font-mono px-2 py-0.5 rounded border border-border-subtle text-text-dim"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    </div>
                  </GlassCard>
                </Link>
              </FadeIn>
            )
          })}

          <FadeIn direction="up" delay={experiments.length * 0.08}>
            <div className="h-full min-h-[200px] rounded-xl border border-dashed border-border-glow flex flex-col items-center justify-center gap-2 text-center p-6">
              <Sparkles size={18} className="text-text-dim" />
              <p className="text-sm text-text-dim">More experiments on the way.</p>
            </div>
          </FadeIn>
        </div>
      </div>
    </section>
  )
}
