import {
  Home, Utensils, Car, HeartPulse, PartyPopper, Repeat, GraduationCap, ShoppingBag, Landmark, Ellipsis, Briefcase, Sparkles,
  Wrench, TrendingUp, Undo2, Tag, Plane, Gift, PawPrint, Baby, Dumbbell, Coffee, Fuel, Smartphone, Wifi, Zap, Droplet,
  Shirt, Gamepad2, Book, Bus, Pill, Receipt, PiggyBank, Wallet, CreditCard, Music, Film, Scissors, Hammer, type LucideIcon,
} from 'lucide-react';

/** Ícones disponíveis para categorias (nome salvo no banco → componente). */
export const CATEGORY_ICONS: Record<string, LucideIcon> = {
  home: Home, utensils: Utensils, car: Car, 'heart-pulse': HeartPulse, 'party-popper': PartyPopper, repeat: Repeat,
  'graduation-cap': GraduationCap, 'shopping-bag': ShoppingBag, landmark: Landmark, ellipsis: Ellipsis, briefcase: Briefcase,
  sparkles: Sparkles, wrench: Wrench, 'trending-up': TrendingUp, 'undo-2': Undo2, tag: Tag, plane: Plane, gift: Gift,
  'paw-print': PawPrint, baby: Baby, dumbbell: Dumbbell, coffee: Coffee, fuel: Fuel, smartphone: Smartphone, wifi: Wifi,
  zap: Zap, droplet: Droplet, shirt: Shirt, gamepad: Gamepad2, book: Book, bus: Bus, pill: Pill, receipt: Receipt,
  'piggy-bank': PiggyBank, wallet: Wallet, 'credit-card': CreditCard, music: Music, film: Film, scissors: Scissors, hammer: Hammer,
};

/** Cores sugeridas para categorias (paleta categórica validada para daltonismo). */
export const CATEGORY_COLORS = ['#4f6bed', '#e07a2f', '#2f8fb3', '#d64550', '#7a5cd6', '#d4a017', '#c2569b', '#3c9d6d', '#b06f3c', '#2e9e5b', '#3c8dbc', '#8a8f98'];

export function CategoryIcon({ icon, color, size = 36 }: { icon: string; color: string; size?: number }) {
  const Icon = CATEGORY_ICONS[icon] ?? Tag;
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-xl"
      style={{ width: size, height: size, background: `${color}1f`, color }}
      aria-hidden
    >
      <Icon size={Math.round(size * 0.5)} strokeWidth={2} />
    </span>
  );
}
