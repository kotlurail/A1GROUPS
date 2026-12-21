import { Platform } from 'react-native';

// ─── Brand Palette ────────────────────────────────────────────────────────────
export const C = {
  primary:   '#08756F',
  primarySoft:'#DCF4EF',
  primary80: 'rgba(8,117,111,0.8)',
  primary20: 'rgba(8,117,111,0.2)',
  primary10: 'rgba(8,117,111,0.1)',
  primary06: 'rgba(8,117,111,0.06)',

  success:   '#087951',
  success10: 'rgba(8,121,81,0.12)',
  warning:   '#A85A09',
  warning10: 'rgba(193,112,16,0.12)',
  danger:    '#C13650',
  danger10:  'rgba(193,54,80,0.12)',
  info:      '#2664BD',
  info10:    'rgba(59,130,246,0.12)',

  income:  '#087951',
  expense: '#C13650',

  navy:    '#12283E',
  mid:     '#344C60',
  muted:   '#566B7D',
  pale:    '#708292',
};

// ─── Light Theme ─────────────────────────────────────────────────────────────
export const LT = {
  bg:      '#F1F5F7',   // cool gray
  card:    '#FFFFFF',
  cardAlt: '#F6F9FB',   // slightly tinted card
  text:    '#12283E',
  textMid: '#344C60',
  sub:     '#566B7D',
  border:  'rgba(8,117,111,0.12)',
  divider: 'rgba(8,117,111,0.08)',
  input:   '#F6F9FB',
  nav:     '#FFFFFF',
  header:  '#FFFFFF',
  tabBg:   '#FFFFFF',
};

// ─── Dark Theme ──────────────────────────────────────────────────────────────
export const DK = {
  bg:      '#0B1929',
  card:    '#14283B',
  cardAlt: '#102235',
  text:    '#F1FAFC',
  textMid: '#C7D8E4',
  sub:     '#AEC3D3',
  border:  'rgba(8,117,111,0.2)',
  divider: 'rgba(8,117,111,0.1)',
  input:   '#0B1929',
  nav:     '#14283B',
  header:  '#14283B',
  tabBg:   '#14283B',
};

export const t = (isDark: boolean) => (isDark ? DK : LT);

// ─── Typography ──────────────────────────────────────────────────────────────
export const TYPE = {
  hero:    { fontSize: 28, fontFamily: 'ManropeExtraBold', letterSpacing: -0.5, color: C.navy },
  title:   { fontSize: 22, fontFamily: 'ManropeExtraBold', letterSpacing: -0.4, color: C.navy },
  heading: { fontSize: 17, fontFamily: 'ManropeBold', letterSpacing: -0.2 },
  body:    { fontSize: 14, fontFamily: 'Manrope' },
  bodyMd:  { fontSize: 14, fontFamily: 'ManropeSemiBold' },
  label:   { fontSize: 11, fontFamily: 'ManropeBold', letterSpacing: 0.6, textTransform: 'uppercase' as const },
  caption: { fontSize: 12, fontFamily: 'ManropeSemiBold' },
  micro:   { fontSize: 10, fontFamily: 'ManropeBold', letterSpacing: 0.5 },
};

// ─── Radius ───────────────────────────────────────────────────────────────────
export const R = { xs: 8, sm: 12, md: 16, lg: 20, xl: 24, xxl: 28, pill: 9999 };

// ─── Spacing ─────────────────────────────────────────────────────────────────
export const S = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28 };

// ─── Navy shadows ────────────────────────────────────────────────────
export const SHADOW = {
  card: Platform.select({
    ios:     { shadowColor: '#102B43', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.12, shadowRadius: 16 },
    android: { elevation: 4 },
    default: {},
  }),
  sm: Platform.select({
    ios:     { shadowColor: '#102B43', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.08, shadowRadius: 8 },
    android: { elevation: 2 },
    default: {},
  }),
  lg: Platform.select({
    ios:     { shadowColor: '#102B43', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.18, shadowRadius: 24 },
    android: { elevation: 8 },
    default: {},
  }),
  btn: Platform.select({
    ios:     { shadowColor: '#102B43', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.35, shadowRadius: 14 },
    android: { elevation: 6 },
    default: {},
  }),
};
