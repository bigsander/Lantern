import * as RS from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import { Icon } from './Icon';

/**
 * Site-styled select (Radix Select underneath for keyboard + screen reader support).
 * Pass `id` when a visible <label htmlFor> names it, otherwise pass `label`.
 */
export function Select<T extends string>({ label, id, value, options, onChange, invalid, describedBy }: {
  label?: string;
  id?: string;
  value: T;
  options: { value: T; label: string; disabled?: boolean }[];
  onChange: (v: T) => void;
  invalid?: boolean;
  describedBy?: string;
}) {
  return (
    <RS.Root value={value} onValueChange={(v) => onChange(v as T)}>
      <RS.Trigger className="select-trigger" id={id} aria-label={label} aria-invalid={invalid || undefined} aria-describedby={describedBy}>
        <RS.Value />
        <RS.Icon className="select-chevron">
          <Icon as={ChevronDown} size="md" />
        </RS.Icon>
      </RS.Trigger>
      <RS.Portal>
        <RS.Content className="select-content" position="popper" sideOffset={6} collisionPadding={12}>
          <RS.Viewport className="select-viewport">
            {options.map((o) => (
              <RS.Item key={o.value} value={o.value} className="select-item" disabled={o.disabled}>
                <RS.ItemText>{o.label}</RS.ItemText>
                <RS.ItemIndicator className="select-check">
                  <Icon as={Check} />
                </RS.ItemIndicator>
              </RS.Item>
            ))}
          </RS.Viewport>
        </RS.Content>
      </RS.Portal>
    </RS.Root>
  );
}
