import React from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Moon, Sun } from 'lucide-react'
import { useTheme } from '@core/hooks/useTheme'
import { toggleThemeWithTransition } from '@core/theme/theme'
import { cn } from '@core/utils/cn'

interface ThemeToggleProps {
  className?: string;
}

export const ThemeToggle: React.FC<ThemeToggleProps> = ({ className }) => {
  const isDark = useTheme() === 'dark'
  const label = isDark ? 'Switch to light theme' : 'Switch to dark theme'

  // Spread from the button's centre rather than the pointer, so keyboard
  // activation (which reports 0,0) reveals from the same place.
  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    const { left, top, width, height } = e.currentTarget.getBoundingClientRect()
    toggleThemeWithTransition(left + width / 2, top + height / 2)
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label={label}
      title={label}
      data-cursor-label={isDark ? 'light' : 'dark'}
      className={cn(
        'flex items-center justify-center p-2 text-accent-blue border border-accent-blue/30 rounded bg-accent-blue/5 hover:bg-accent-blue/10 transition-colors overflow-hidden',
        className,
      )}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={isDark ? 'sun' : 'moon'}
          initial={{ rotate: -90, scale: 0.5, opacity: 0 }}
          animate={{ rotate: 0, scale: 1, opacity: 1 }}
          exit={{ rotate: 90, scale: 0.5, opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="flex"
        >
          {isDark ? <Sun size={16} /> : <Moon size={16} />}
        </motion.span>
      </AnimatePresence>
    </button>
  )
}
