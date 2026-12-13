import { Toaster as Sonner } from 'sonner';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { Icon } from './Icon';

/** The site's one toast system (sonner), styled to match. */
export function Toaster() {
  return (
    <Sonner
      position="bottom-center"
      theme="dark"
      closeButton
      visibleToasts={3}
      duration={5000}
      icons={{
        success: <Icon as={CheckCircle2} size="md" />,
        error: <Icon as={AlertCircle} size="md" />,
        info: <Icon as={Info} size="md" />,
        loading: <span className="spinner" aria-hidden />,
        close: <Icon as={X} />,
      }}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast: 'toast',
          title: 'toast-title',
          description: 'toast-desc',
          icon: 'toast-icon',
          closeButton: 'toast-close',
          actionButton: 'toast-action',
          success: 'toast-success',
          error: 'toast-error',
          info: 'toast-info',
          loading: 'toast-loading',
        },
      }}
    />
  );
}
