import { useState } from 'react';
import { Share } from 'lucide-react';
import { canShareFiles, shareFiles, type ShareableFile } from '../lib/share';

const SIZES = {
  sm: 'gap-1.5 rounded-lg px-3 py-1.5 text-xs [&_svg]:h-3.5 [&_svg]:w-3.5',
  md: 'gap-2 rounded-xl px-4 py-2.5 text-sm [&_svg]:h-4 [&_svg]:w-4',
};

interface ShareButtonProps {
  files: ShareableFile | ShareableFile[];
  label?: string;
  size?: keyof typeof SIZES;
  className?: string;
  disabled?: boolean;
}

/**
 * Opens the device's share sheet (Save to Files, AirDrop, Drive, Mail…) with a result. Shown
 * only where the browser can share these files, such as iPads, Android, Windows and macOS;
 * elsewhere it renders nothing and the Download button is enough.
 */
export function ShareButton({
  files,
  label = 'Share',
  size = 'sm',
  className = '',
  disabled = false,
}: ShareButtonProps) {
  const [isSharing, setIsSharing] = useState(false);
  const list = Array.isArray(files) ? files : [files];
  if (!canShareFiles(list)) return null;

  const handleShare = async () => {
    setIsSharing(true);
    try {
      await shareFiles(list);
    } finally {
      setIsSharing(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleShare}
      disabled={disabled || isSharing}
      className={`inline-flex shrink-0 items-center justify-center bg-white font-semibold text-brand-dark ring-1 ring-brand-border hover:bg-slate-50 disabled:opacity-50 ${SIZES[size]} ${className}`}
    >
      <Share aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
