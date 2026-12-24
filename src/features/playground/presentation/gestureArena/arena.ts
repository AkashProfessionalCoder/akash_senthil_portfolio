// A small copy of Flutter's GestureArenaManager. Each pointer gets its own
// arena. Recognizers join it on pointer down, then either claim the win
// (accept) or drop out (reject). The first to claim wins, or the last one
// still standing does. On pointer up the arena is swept: if nobody has won
// yet, the first member gets the win, unless someone is holding the arena.

export type RecognizerId = 'tap' | 'doubleTap' | 'longPress' | 'horizontalDrag' | 'scale'

export interface ArenaMember {
  readonly id: RecognizerId
  acceptGesture(pointer: number): void
  rejectGesture(pointer: number): void
}

/** Why a member won, as the arena saw it. */
export type WinCause = 'claimed' | 'lastStanding' | 'sweep'

export interface ArenaListener {
  onJoin?(pointer: number, member: ArenaMember): void
  onClose?(pointer: number, members: readonly ArenaMember[]): void
  /** A member dropped out on its own. */
  onDropOut?(pointer: number, member: ArenaMember, reason: string): void
  /** A member claimed the win while the arena was still open; it wins once it closes. */
  onEagerClaim?(pointer: number, member: ArenaMember, reason: string): void
  onWin?(pointer: number, member: ArenaMember, cause: WinCause, reason: string, losers: readonly ArenaMember[]): void
  onHold?(pointer: number): void
  onRelease?(pointer: number): void
  onSweepBlocked?(pointer: number): void
}

interface Arena {
  members: ArenaMember[]
  isOpen: boolean
  isHeld: boolean
  hasPendingSweep: boolean
  eagerWinner: { member: ArenaMember; reason: string } | null
  /** How many members ever joined, to explain a default win. */
  joined: number
  /** Set when a hold was released with a sweep waiting. */
  sweptAfterHold: boolean
}

export class GestureArenaManager {
  private readonly arenas = new Map<number, Arena>()
  private readonly listener: ArenaListener
  /** Arenas down to one member, settled in flush() like Flutter's microtask. */
  private readonly pendingDefaults = new Set<number>()

  constructor(listener: ArenaListener = {}) {
    this.listener = listener
  }

  has(pointer: number): boolean {
    return this.arenas.has(pointer)
  }

  members(pointer: number): readonly ArenaMember[] {
    return this.arenas.get(pointer)?.members ?? []
  }

  isHeld(pointer: number): boolean {
    return this.arenas.get(pointer)?.isHeld ?? false
  }

  /** True while any arena is still undecided. */
  get busy(): boolean {
    return this.arenas.size > 0
  }

  add(pointer: number, member: ArenaMember): void {
    let arena = this.arenas.get(pointer)
    if (!arena) {
      arena = { members: [], isOpen: true, isHeld: false, hasPendingSweep: false, eagerWinner: null, joined: 0, sweptAfterHold: false }
      this.arenas.set(pointer, arena)
    }
    if (!arena.isOpen || arena.members.includes(member)) return
    arena.members.push(member)
    arena.joined++
    this.listener.onJoin?.(pointer, member)
  }

  /** No more members after this. Called once pointer down has been handed out. */
  close(pointer: number): void {
    const arena = this.arenas.get(pointer)
    if (!arena) return
    arena.isOpen = false
    this.listener.onClose?.(pointer, arena.members)
    this.tryToResolve(pointer, arena)
  }

  /** Called on pointer up: decide now, unless someone holds the arena. */
  sweep(pointer: number): void {
    const arena = this.arenas.get(pointer)
    if (!arena) return
    if (arena.isHeld) {
      arena.hasPendingSweep = true
      this.listener.onSweepBlocked?.(pointer)
      return
    }
    this.arenas.delete(pointer)
    if (arena.members.length === 0) return
    const [winner, ...losers] = arena.members
    const reason = arena.sweptAfterHold
      ? 'the hold was released, so the waiting sweep gives the win to the first in line'
      : 'nobody had claimed it, so the first in line wins'
    this.listener.onWin?.(pointer, winner, 'sweep', reason, losers)
    for (const loser of losers) loser.rejectGesture(pointer)
    winner.acceptGesture(pointer)
  }

  hold(pointer: number): void {
    const arena = this.arenas.get(pointer)
    if (!arena) return
    arena.isHeld = true
    this.listener.onHold?.(pointer)
  }

  release(pointer: number): void {
    const arena = this.arenas.get(pointer)
    if (!arena) return
    arena.isHeld = false
    this.listener.onRelease?.(pointer)
    if (arena.hasPendingSweep) {
      arena.sweptAfterHold = true
      this.sweep(pointer)
    }
  }

  /** A member claims the win (accepted) or drops out (rejected). */
  resolve(pointer: number, member: ArenaMember, disposition: 'accepted' | 'rejected', reason: string): void {
    const arena = this.arenas.get(pointer)
    if (!arena || !arena.members.includes(member)) return
    if (disposition === 'rejected') {
      arena.members = arena.members.filter((m) => m !== member)
      member.rejectGesture(pointer)
      this.listener.onDropOut?.(pointer, member, reason)
      if (!arena.isOpen) this.tryToResolve(pointer, arena)
      return
    }
    if (arena.isOpen) {
      if (!arena.eagerWinner) {
        arena.eagerWinner = { member, reason }
        this.listener.onEagerClaim?.(pointer, member, reason)
      }
      return
    }
    this.resolveInFavorOf(pointer, arena, member, 'claimed', reason)
  }

  private tryToResolve(pointer: number, arena: Arena): void {
    if (arena.members.length === 1) {
      // Flutter waits for a microtask here, so every recognizer gets to see
      // the current event first. The engine calls flush() after each event.
      this.pendingDefaults.add(pointer)
    } else if (arena.members.length === 0) {
      this.arenas.delete(pointer)
    } else if (arena.eagerWinner) {
      this.resolveInFavorOf(pointer, arena, arena.eagerWinner.member, 'claimed', arena.eagerWinner.reason)
    }
  }

  private resolveInFavorOf(pointer: number, arena: Arena, winner: ArenaMember, cause: WinCause, reason: string): void {
    if (this.arenas.get(pointer) !== arena) return
    this.arenas.delete(pointer)
    const losers = arena.members.filter((m) => m !== winner)
    // Report first, so the timeline shows the win before any callback it causes.
    this.listener.onWin?.(pointer, winner, cause, reason, losers)
    for (const loser of losers) loser.rejectGesture(pointer)
    winner.acceptGesture(pointer)
  }

  /** Settles arenas that were left with a single member: it wins by default. */
  flush(): void {
    while (this.pendingDefaults.size > 0) {
      const [pointer] = this.pendingDefaults
      this.pendingDefaults.delete(pointer)
      const arena = this.arenas.get(pointer)
      if (arena && !arena.isOpen && arena.members.length === 1) {
        const reason = arena.joined === 1 ? 'it is the only recognizer following this finger' : 'everyone else dropped out'
        this.resolveInFavorOf(pointer, arena, arena.members[0], 'lastStanding', reason)
      }
    }
  }

  /** Forget every arena, as if all pointers were cancelled. */
  reset(): void {
    this.arenas.clear()
    this.pendingDefaults.clear()
  }
}
