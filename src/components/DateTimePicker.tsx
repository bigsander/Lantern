import { useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { DayPicker } from 'react-day-picker';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { Icon } from './Icon';
import { Select } from './Select';

const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: String(h).padStart(2, '0') }));
const MINUTES = ['0', '15', '30', '45'].map((m) => ({ value: m, label: m.padStart(2, '0') }));

function fmt(d: Date) {
  return d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Date + time picker in the site's style (replaces the browser's datetime-local control). */
export function DateTimePicker({ id, value, onChange, onClose, minDate, invalid, describedBy }: {
  id: string;
  value: Date | null;
  onChange: (d: Date) => void;
  onClose?: () => void;
  minDate: Date;
  invalid?: boolean;
  describedBy?: string;
}) {
  const [open, setOpen] = useState(false);
  const current = value ?? new Date(minDate);

  const setDay = (day: Date | undefined) => {
    if (!day) return;
    const d = new Date(day);
    d.setHours(current.getHours(), current.getMinutes(), 0, 0);
    onChange(d);
  };
  const setTime = (h: number, m: number) => {
    const d = new Date(current);
    d.setHours(h, m, 0, 0);
    onChange(d);
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) onClose?.();
      }}
    >
      <Popover.Trigger asChild>
        <button type="button" id={id} className="picker-trigger" aria-invalid={invalid || undefined} aria-describedby={describedBy}>
          <Icon as={CalendarDays} size="md" />
          <span className={value ? '' : 'picker-empty'}>{value ? fmt(value) : 'Pick a date and time'}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="picker-content" sideOffset={6} collisionPadding={12} align="start">
          <DayPicker
            mode="single"
            selected={value ?? undefined}
            onSelect={setDay}
            defaultMonth={current}
            disabled={{ before: new Date(minDate.getFullYear(), minDate.getMonth(), minDate.getDate()) }}
            weekStartsOn={1}
            showOutsideDays
            components={{
              Chevron: ({ orientation }) => <Icon as={orientation === 'left' ? ChevronLeft : ChevronRight} size="md" />,
            }}
          />
          <div className="picker-time">
            <span className="picker-time-label" id={`${id}-time`}>Time</span>
            <Select label="Hour" value={String(current.getHours())} options={HOURS} onChange={(h) => setTime(Number(h), current.getMinutes())} />
            <span aria-hidden>:</span>
            <Select label="Minute" value={String(current.getMinutes() - (current.getMinutes() % 15))} options={MINUTES} onChange={(m) => setTime(current.getHours(), Number(m))} />
            <Popover.Close asChild>
              <button type="button" className="btn btn-primary picker-done">Done</button>
            </Popover.Close>
          </div>
          <p className="picker-hint">Your local time.</p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
