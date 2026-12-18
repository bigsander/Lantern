import type { ReactNode } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { Info } from 'lucide-react';
import { Icon } from './Icon';

/**
 * A small "i" button that opens a short explanation (Radix Popover, already used by the date picker):
 * works with a click, a tap or the keyboard, and Escape closes it. Extra help only: the page must make
 * sense without opening it.
 */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" className="info-tip" aria-label={`About ${label}`}>
          <Icon as={Info} />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="info-pop" side="top" sideOffset={6} collisionPadding={12}>
          {children}
          <Popover.Arrow className="info-pop-arrow" width={12} height={6} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
