import type { Exit, WriteObserver } from './process.js';

export type DeliveryObservation =
  | { stage: 'prompt_write_attempted' | 'prompt_written' }
  | { stage: 'session'; sessionId: string }
  | { stage: 'acknowledged'; sessionId: string; turnId?: string }
  | ({ stage: 'exited' } & Exit)
  | { stage: 'delivery_unconfirmed' };

export type DeliveryObserver = (evidence: DeliveryObservation) => void;

// Each adapter admits its own protocol evidence. A pipe write, a bound
// receipt and a confirmed process exit answer different questions.
export class Delivery {
  private session: string | null = null;
  private acknowledged = false;
  private write: 'attempted' | 'written' | undefined;

  constructor(private readonly observe?: DeliveryObserver) {}

  get sessionId(): string | null { return this.session; }
  get promptWritten(): boolean { return this.write === 'written'; }
  get unconfirmed(): boolean { return this.write !== undefined && !this.acknowledged; }

  readonly input: WriteObserver = stage => {
    this.write = stage;
    this.observe?.({ stage: stage === 'attempted' ? 'prompt_write_attempted' : 'prompt_written' });
  };

  readonly exit = (exit: Exit): void => {
    this.observe?.({ stage: 'exited', ...exit });
  };

  bind(sessionId: string): void {
    this.observe?.({ stage: 'session', sessionId });
    this.session = sessionId;
  }

  acknowledge(turnId?: string): void {
    if (this.session === null || this.acknowledged) return;
    this.observe?.({ stage: 'acknowledged', sessionId: this.session,
      ...(turnId === undefined ? {} : { turnId }) });
    this.acknowledged = true;
  }

  receipt(): { sessionId: string | null; acknowledged: boolean } {
    return { sessionId: this.session, acknowledged: this.acknowledged };
  }

  finish(): void {
    if (this.unconfirmed) {
      this.observe?.({ stage: 'delivery_unconfirmed' });
    }
  }
}
