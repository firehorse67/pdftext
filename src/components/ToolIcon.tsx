import {
  ArrowUpDown,
  Eraser,
  FileImage,
  FileText,
  Hash,
  Image,
  Layers,
  Lock,
  MessageSquareText,
  Minimize2,
  PenTool,
  RotateCw,
  ScanText,
  Scissors,
  ShieldAlert,
  SquarePen,
  Stamp,
  Unlock,
} from 'lucide-react';
import type { PdfToolMeta } from '../data/tools';

const ICON_MAP = {
  FileText,
  Layers,
  Scissors,
  RotateCw,
  ArrowUpDown,
  Hash,
  Minimize2,
  Image,
  FileImage,
  ScanText,
  Stamp,
  Eraser,
  PenTool,
  SquarePen,
  Lock,
  MessageSquareText,
  Unlock,
  ShieldAlert,
} as const;

export function ToolIcon({
  name,
  className = 'h-5 w-5',
}: {
  name: PdfToolMeta['iconName'];
  className?: string;
}) {
  const Icon = ICON_MAP[name];
  return <Icon className={className} aria-hidden="true" />;
}
