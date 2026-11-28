import {
  Baby,
  Bath,
  Droplets,
  Eye,
  GlassWater,
  HeartHandshake,
  Milk,
  Moon,
  MoreHorizontal,
  Pill,
  Puzzle,
  Ruler,
  Sparkles,
  Sun,
  Thermometer,
  Timer,
  Utensils,
} from 'lucide-react';
import { RECORD_META, type RecordType } from '../types/baby';

interface Props {
  type: RecordType;
  size?: number;
  className?: string;
}

export function ActivityIcon({ type, size = 18, className = '' }: Props) {
  const color = RECORD_META[type]?.color ?? '#7C72B8';
  const props = { size, className, style: { color } };

  switch (type) {
    case 'breast':
      return <HeartHandshake {...props} />;
    case 'formula':
      return <Milk {...props} />;
    case 'pumped_feeding':
      return <Baby {...props} />;
    case 'pumping':
      return <Sparkles {...props} />;
    case 'solid':
      return <Utensils {...props} />;
    case 'water':
      return <GlassWater {...props} />;
    case 'nap':
      return <Sun {...props} />;
    case 'night_sleep':
      return <Moon {...props} />;
    case 'diaper':
      return <Droplets {...props} />;
    case 'bath':
      return <Bath {...props} />;
    case 'tummy_time':
      return <Timer {...props} />;
    case 'play':
      return <Puzzle {...props} />;
    case 'temperature':
      return <Thermometer {...props} />;
    case 'medication':
      return <Pill {...props} />;
    case 'custom_a':
      return <Eye {...props} />;
    case 'growth':
      return <Ruler {...props} />;
    case 'other':
    default:
      return <MoreHorizontal {...props} />;
  }
}
