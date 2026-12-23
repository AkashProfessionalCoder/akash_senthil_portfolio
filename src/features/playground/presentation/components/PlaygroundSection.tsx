import React from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, Sparkles } from 'lucide-react'
import { GlassCard } from '@shared/components/cards/GlassCard'
import { FadeIn } from '@shared/components/animations/FadeIn'
import type { PlaygroundExperiment } from '../../domain/entities/playgroundEntities'
import melonJellyThumb from '../../../../assets/playground/melon-jelly.webp'
import gestureArenaThumb from '../../../../assets/playground/gesture-arena.webp'

interface PlaygroundSectionProps {
  experiments: PlaygroundExperiment[];
}

// Card pictures: stills of each experiment, so the home page never loads
// three.js. Keyed by experiment id.
const thumbs: Record<string, string> = {
  'melon-jelly': melonJellyThumb,
  'gesture-arena': gestureArenaThumb,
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
            const thumb = thumbs[experiment.id]
            return (
              <FadeIn key={experiment.id} direction="up" delay={idx * 0.08}>
                <Link
                  to={experiment.path}
                  data-cursor-label="play"
                  className="block group h-full"
                >
                  <GlassCard glowColor="emerald" className="h-full flex flex-col group-hover:border-accent-emerald/40">
                    <div className="space-y-4 text-left">
                      <div className="w-full aspect-[4/3] rounded-lg overflow-hidden border border-border-subtle bg-[#f1f0ec]">
                        {thumb && (
                          <img
                            src={thumb}
                            alt={`${experiment.title} preview`}
                            width={800}
                            height={600}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.06] group-hover:-rotate-2"
                          />
                        )}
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
