export interface Peer {
  rank(): string | null;
}

export interface PeerRegistry<P extends Peer> {
  join(peer: P): () => void;
  peers(): readonly P[];
  leader(): P | null;
  changed(): void;
  subscribe(listener: () => void): () => void;
}

export function byRank<P extends Peer>(peers: readonly P[]): P[] {
  return peers
    .map((peer) => ({ peer, rank: peer.rank() }))
    .filter((entry): entry is { peer: P; rank: string } => entry.rank !== null)
    .sort((left, right) => (left.rank < right.rank ? -1 : left.rank > right.rank ? 1 : 0))
    .map((entry) => entry.peer);
}

export function createPeerRegistry<P extends Peer>(): PeerRegistry<P> {
  let joined: readonly P[] = [];
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {}
    }
  };
  return {
    join(peer) {
      joined = [...joined, peer];
      changed();
      return () => {
        if (!joined.includes(peer)) return;
        joined = joined.filter((entry) => entry !== peer);
        changed();
      };
    },
    peers: () => joined,
    leader: () => byRank(joined)[0] ?? null,
    changed,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** With no ranked copy every copy acts, so a lost daemon key duplicates alerts instead of silencing them. */
export function leads<P extends Peer>(registry: PeerRegistry<P>, self: P): boolean {
  const leader = registry.leader();
  return leader === null || leader === self;
}
