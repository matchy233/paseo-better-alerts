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

function lowestRank<P extends Peer>(peers: readonly P[]): P | null {
  let leader: P | null = null;
  let best: string | null = null;
  for (const peer of peers) {
    const rank = peer.rank();
    if (rank !== null && (best === null || rank < best)) {
      leader = peer;
      best = rank;
    }
  }
  return leader;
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
    leader: () => lowestRank(joined),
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
