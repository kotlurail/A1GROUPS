import { localDate as todayStr, monthNames } from '../../lib/calendar';
import { groupProjects, projectKey, projectName, projectRows } from '../../lib/projects';
import Modal from '../../lib/TabModal';
import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import {
  BackHandler, View, Text, ScrollView, TouchableOpacity, TextInput,
  StyleSheet, Platform, Alert, Dimensions, KeyboardAvoidingView, StatusBar,
  ActivityIndicator,
} from 'react-native';
import { useColorScheme } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { transactionsApi, accountsApi, bookingsApi, FeedItem, BookingDoc } from '../../lib/api';
import { documentDirectory, getInfoAsync, readAsStringAsync, writeAsStringAsync } from 'expo-file-system/legacy';

const SHEET_MAX_H = Dimensions.get('window').height * 0.88;

function YearPicker({ year, onChange, isDark }: {
  year: number; onChange: (year: number) => void; isDark: boolean;
}) {
  const t = isDark ? dark : light;
  const current = new Date().getFullYear();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
      {[year - 1, year, year + 1].map(value => (
        <TouchableOpacity key={value} accessibilityRole="button" accessibilityState={{ selected: year === value }}
          disabled={value === year || value < 1000 || value > 9999}
          onPress={() => onChange(value)}
          style={{ minHeight: 42, flexGrow: 1, minWidth: 70, alignItems: 'center', justifyContent: 'center',
            borderRadius: 10, backgroundColor: value === year ? '#08756F' : t.bg }}>
          <Text style={{ fontFamily: 'ManropeBold', color: value === year ? '#fff' : t.text }}>
            {value < year ? '‹ ' : ''}{value}{value > year ? ' ›' : ''}
          </Text>
        </TouchableOpacity>
      ))}
      {year !== current && (
        <TouchableOpacity onPress={() => onChange(current)} style={{ padding: 10 }}>
          <Text style={{ color: isDark ? '#62E4CD' : '#08756F', fontFamily: 'ManropeBold' }}>This year</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

function PeriodPicker({ date, monthly, onChange, isDark }: {
  date: string; monthly: boolean; onChange: (date: string) => void; isDark: boolean;
}) {
  const t = isDark ? dark : light;
  const [year, month] = date.split('-').map(Number);
  const select = (y: number, m: number) => onChange(y + '-' + String(m).padStart(2, '0') + '-01');
  return (
    <>
      <YearPicker year={year} isDark={isDark} onChange={y => select(y, month)} />
      {monthly && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
          {monthNames.map((name, index) => (
            <TouchableOpacity key={name} accessibilityRole="button" accessibilityState={{ selected: month === index + 1 }}
              style={{ flexGrow: 1, minWidth: 54, minHeight: 40, borderRadius: 9, alignItems: 'center',
                justifyContent: 'center', backgroundColor: month === index + 1 ? '#08756F' : t.bg }}
              onPress={() => select(year, index + 1)}>
              <Text style={{ fontFamily: 'ManropeSemiBold', color: month === index + 1 ? '#fff' : t.text }}>{name}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </>
  );
}

// Use event date for grouping/filtering; fall back to transaction date
const evDate = (item: { eventDate?: string; date: string }) => item.eventDate || item.date;

// ─── Types ────────────────────────────────────────────────────────────────────
type TxType   = 'income' | 'expense';
type TxStatus = 'completed' | 'pending' | 'cancelled';
type Period   = 'Daily' | 'Weekly' | 'Monthly' | 'Yearly' | 'All Time';
type TxFilter = 'All' | 'Income' | 'Expense';
type SortKey  = 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc' | 'venue-az' | 'category-az' | 'type-income' | 'type-expense' | 'status';

interface Transaction {
  project?: string;
  id: string;
  type: TxType;
  venue: string;
  category: string;
  amount: number;
  paymentMethod: string;
  date: string;
  comments: string;
  status: TxStatus;
}

interface TxForm {
  project?: string;
  type: TxType; venue: string; category: string; amount: string;
  paymentMethod: string; date: string; comments: string; status: TxStatus;
}

// ─── Debt / Loans types ───────────────────────────────────────────────────────
interface DebtEntry {
  id: string; date: string; note: string; amount: number; returned: boolean; clearedPaise?: number;
}
interface DebtPerson {
  id: string; name: string; entries: DebtEntry[];
}

function pendingPaise(entry: DebtEntry) {
  return entry.returned ? 0 : Math.max(0, Math.round(entry.amount * 100) - (entry.clearedPaise ?? 0));
}

function repaymentPaise(input: string, pending: number) {
  const value = input.trim();
  if (!/^\d+(?:\.\d{0,2})?$/.test(value)) return 0;
  const paise = Math.round(Number(value) * 100);
  return Number.isSafeInteger(paise) && paise > 0 && paise <= Math.round(pending * 100) ? paise : 0;
}

function applyRepayment(person: DebtPerson, paise: number, entryId?: string): DebtPerson {
  const entries = [...person.entries];
  const oldest = entries.map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entryId === undefined || entry.id === entryId)
    .sort((a, b) => a.entry.date.localeCompare(b.entry.date));
  let left = paise;
  for (const { entry, index } of oldest) {
    if (!left) break;
    const due = pendingPaise(entry);
    if (!due) continue;
    // Keep the previous partial amount so reopening a completed entry restores it.
    entries[index] = left >= due
      ? { ...entry, returned: true }
      : { ...entry, clearedPaise: (entry.clearedPaise ?? 0) + left };
    left -= Math.min(due, left);
  }
  return { ...person, entries };
}

// ─── Constants ────────────────────────────────────────────────────────────────
const VENUES          = ['A1 Function Hall', 'A1 Grand', 'A1 Events & Decors','Family','Others','Credit'];
const INCOME_TYPES    = ['Hall Booking', 'Decoration Booking', 'Advance Payment', 'Full Payment', 'Catering Income', 'Other Income'];
const EXPENSE_TYPES   = ['Monthly Rent', 'Current Bill', 'Salaries', 'Daily Expenses', 'Investments','Renovation','Materials','Labour', 'Maintenance', 'Decoration Expenses', 'Marketing', 'Fuel Charges', 'Other Expenses','Medicines','Food','Travel'];
const PAYMENT_METHODS = ['Cash', 'UPI', 'Bank Transfer', 'Cheque', 'Card'];
const PERIODS: Period[]   = ['Daily', 'Weekly', 'Monthly', 'Yearly', 'All Time'];
const STATUS_OPTIONS  = ['completed', 'pending', 'cancelled'];
const SORT_OPTIONS: { key: SortKey; label: string; icon: string; group: string }[] = [
  { key: 'date-desc',      label: 'Newest First',     icon: '🕐', group: 'Date'     },
  { key: 'date-asc',       label: 'Oldest First',     icon: '🕰', group: 'Date'     },
  { key: 'amount-desc',    label: 'Highest Amount',   icon: '💰', group: 'Amount'   },
  { key: 'amount-asc',     label: 'Lowest Amount',    icon: '💸', group: 'Amount'   },
  { key: 'venue-az',       label: 'Venue (A–Z)',       icon: '🏛', group: 'Venue'    },
  { key: 'category-az',    label: 'Category (A–Z)',    icon: '🗂', group: 'Category' },
  { key: 'type-income',    label: 'Income First',     icon: '📈', group: 'Type'     },
  { key: 'type-expense',   label: 'Expense First',    icon: '📉', group: 'Type'     },
  { key: 'status',         label: 'By Status',        icon: '🔖', group: 'Status'   },
];


// ─── Helpers ──────────────────────────────────────────────────────────────────
const fmt = (n: number) => '₹' + n.toLocaleString('en-IN');

function parseDate(d: string): Date {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day);
}

function isInPeriod(date: string, period: Period, ref: string): boolean {
  if (period === 'All Time') return true;
  const d = parseDate(date), r = parseDate(ref);
  if (period === 'Daily') return d.toDateString() === r.toDateString();
  if (period === 'Weekly') {
    const diff = (r.getTime() - d.getTime()) / 86400000;
    return diff >= 0 && diff < 7;
  }
  if (period === 'Monthly') return d.getFullYear() === r.getFullYear() && d.getMonth() === r.getMonth();
  if (period === 'Yearly')  return d.getFullYear() === r.getFullYear();
  return true;
}

const emptyForm = (): TxForm => ({
  type: 'income', venue: VENUES[0], category: INCOME_TYPES[0],
  amount: '', paymentMethod: PAYMENT_METHODS[0], date: todayStr(), comments: '', status: 'completed',
});

const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);

async function loadPersons(key: string): Promise<DebtPerson[]> {
  try {
    if (Platform.OS === 'web') {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
      return raw ? JSON.parse(raw) : [];
    }
    const path = (documentDirectory ?? '') + key + '.json';
    const info = await getInfoAsync(path);
    if (!info.exists) return [];
    return JSON.parse(await readAsStringAsync(path));
  } catch { return []; }
}

async function savePersons(key: string, data: DebtPerson[]): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(data));
      return;
    }
    await writeAsStringAsync((documentDirectory ?? '') + key + '.json', JSON.stringify(data));
  } catch {}
}

// ─── Theme ────────────────────────────────────────────────────────────────────
const light = { bg: '#F1F5F7', card: '#FFFFFF', text: '#12283E', sub: '#566B7D', border: 'rgba(8,117,111,0.12)', input: '#F6F9FB' };
const dark  = { bg: '#0B1929', card: '#14283B', text: '#F1FAFC', sub: '#AEC3D3', border: 'rgba(8,117,111,0.2)',  input: '#0B1929' };

// ─── SelectField ──────────────────────────────────────────────────────────────
const cleanCategory = (value: string) => value.trim().replace(/\s+/g, ' ');

function SelectField({ label, value, options, onChange, isDark, allowCreate = false }: {
  allowCreate?: boolean;
  label?: string; value: string; options: string[]; onChange: (v: string) => void; isDark: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const t = isDark ? dark : light;
  const query = allowCreate ? cleanCategory(search) : search;
  const fil = options.filter(o => o.toLowerCase().includes(query.toLowerCase()));
  const canCreate = allowCreate && !!query && !options.some(o => o.toLowerCase() === query.toLowerCase());
  return (
    <>
      {label && <Text style={[s.fieldLabel, { color: t.sub }]}>{label}</Text>}
      <TouchableOpacity
        style={[s.selectTrigger, { backgroundColor: t.card, borderColor: t.border }]}
        onPress={() => { setSearch(''); setOpen(true); }}
      >
        <Text style={{ color: value ? t.text : t.sub, flex: 1 }}>{value || 'Select...'}</Text>
        <Text style={{ color: t.sub }}>▾</Text>
      </TouchableOpacity>
      <Modal visible={open} transparent statusBarTranslucent animationType={Platform.OS === 'web' ? 'none' : 'fade'} onRequestClose={() => setOpen(false)}>
        <View style={s.overlay}>
          <TouchableOpacity
            accessibilityLabel="Close picker"
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setOpen(false)}
          />
          <View style={[s.selectPanel, { backgroundColor: t.card, borderColor: t.border }]}>
            <TextInput
              style={[s.selectSearch, { backgroundColor: t.bg, color: t.text, borderColor: t.border }]}
              placeholder={allowCreate ? 'Search or type a new category' : 'Search...'} placeholderTextColor={t.sub}
              maxLength={allowCreate ? 80 : undefined}
              value={search} onChangeText={setSearch} autoFocus
            />
            {canCreate && (
              <TouchableOpacity accessibilityRole="button"
                style={{ backgroundColor: '#08756F', padding: 12, borderRadius: 10, marginBottom: 8 }}
                onPress={() => { onChange(query); setOpen(false); }}>
                <Text style={{ color: '#fff', fontFamily: 'ManropeBold' }}>+ Add “{query}”</Text>
              </TouchableOpacity>
            )}
            <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 220 }}>
              {fil.map(o => (
                <TouchableOpacity key={o} style={s.selectOpt} onPress={() => { onChange(o); setOpen(false); }}>
                  <Text style={{ color: value === o ? '#08756F' : t.text, fontWeight: value === o ? '700' : '400' }}>{o}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}

// ─── DateField ────────────────────────────────────────────────────────────────
function DateField({ label, value, onChange, isDark }: { label: string; value: string; onChange: (v: string) => void; isDark: boolean }) {
  const t = isDark ? dark : light;
  if (Platform.OS === 'web') {
    return (
      <View style={{ marginBottom: 12 }}>
        <Text style={[s.fieldLabel, { color: t.sub }]}>{label}</Text>
        <input type="date" value={value} onChange={e => onChange((e.target as HTMLInputElement).value)}
          style={{ padding: 10, borderRadius: 8, border: `1px solid ${t.border}`, backgroundColor: t.card, color: t.text, width: '100%', boxSizing: 'border-box', fontSize: 14 }} />
      </View>
    );
  }
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={[s.fieldLabel, { color: t.sub }]}>{label}</Text>
      <TextInput
        style={[s.selectTrigger, { backgroundColor: t.card, borderColor: t.border, color: t.text }]}
        value={value} onChangeText={onChange} placeholder="YYYY-MM-DD" placeholderTextColor={t.sub}
      />
    </View>
  );
}

// ─── Sparkline ────────────────────────────────────────────────────────────────
function Sparkline({ data, color }: { data: number[]; color: string }) {
  const max = Math.max(...data, 1);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', height: 26, gap: 2, marginTop: 4 }}>
      {data.map((v, i) => (
        <View key={i} style={{ width: 5, height: Math.max(2, (v / max) * 26), backgroundColor: color, borderRadius: 2, opacity: 0.5 + 0.5 * (i / data.length) }} />
      ))}
    </View>
  );
}

// ─── SummaryCard ──────────────────────────────────────────────────────────────
function SummaryCard({ title, amount, trend, trendUp, color, spark, isDark }: {
  title: string; amount: number; trend: string; trendUp: boolean; color: string; spark: number[]; isDark: boolean;
}) {
  const t = isDark ? dark : light;
  const icons: Record<string, string> = {
    'Revenue Collected': '💵',
    'Total Costs':       '💸',
    'Net Earned':        '💹',
    'This Month':        '📅',
    'This Year':         '🗓️',
    'To Collect':        '⏳',
  };
  return (
    <View style={[s.summaryCard, { backgroundColor: t.card, borderColor: t.border }]}>
      <View style={[s.summaryIcon, { backgroundColor: color + '20' }]}>
        <Text style={{ fontSize: 16 }}>{icons[title] ?? '💳'}</Text>
      </View>
      <Text style={[s.summaryTitle, { color: t.sub }]}>{title}</Text>
      <Text style={[s.summaryAmt, { color }]}>{fmt(amount)}</Text>
      <Text style={{ color: trendUp ? '#27ae60' : '#e74c3c', fontSize: 11, marginTop: 1 }}>
        {trendUp ? '▲' : '▼'} {trend}
      </Text>
      <Sparkline data={spark} color={color} />
    </View>
  );
}

// ─── HBar ─────────────────────────────────────────────────────────────────────
function HBar({ label, value, max, color, isDark }: { label: string; value: number; max: number; color: string; isDark: boolean }) {
  const t = isDark ? dark : light;
  const pct = max > 0 ? (value / max) * 100 : 0;
  return (
    <View style={{ marginBottom: 10 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 }}>
        <Text style={{ color: t.text, fontSize: 12 }} numberOfLines={1}>{label}</Text>
        <Text style={{ color, fontSize: 12, fontFamily: 'ManropeSemiBold' }}>{fmt(value)}</Text>
      </View>
      <View style={{ height: 6, backgroundColor: t.border, borderRadius: 3 }}>
        <View style={{ height: 6, width: `${pct}%` as any, backgroundColor: color, borderRadius: 3 }} />
      </View>
    </View>
  );
}

// ─── TxRow ────────────────────────────────────────────────────────────────────
function TxRow({ tx, onView, onEdit, onDelete, onPrint, isDark }: {
  tx: Transaction; onView(): void; onEdit(): void; onDelete(): void; onPrint(): void; isDark: boolean;
}) {
  const t = isDark ? dark : light;
  const inc = tx.type === 'income';
  const sc: Record<TxStatus, string> = { completed: '#27ae60', pending: '#f39c12', cancelled: '#e74c3c' };
  return (
    <View style={[s.txRow, { backgroundColor: t.card, borderColor: t.border }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
        <View style={[s.txBadge, { backgroundColor: inc ? '#27ae6020' : '#e74c3c20' }]}>
          <Text style={{ color: inc ? '#27ae60' : '#e74c3c', fontSize: 10, fontFamily: 'ManropeBold' }}>{inc ? '+INC' : '-EXP'}</Text>
        </View>
        <Text style={[s.txCat, { color: t.text }]}>{tx.category}</Text>
        <View style={{ flex: 1 }} />
        <Text style={{ color: inc ? '#27ae60' : '#e74c3c', fontSize: 14, fontFamily: 'ManropeExtraBold' }}>
          {inc ? '+' : '-'}{fmt(tx.amount)}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6, flexWrap: 'wrap', gap: 2 }}>
        <Text style={{ color: t.sub, fontSize: 11 }}>{tx.venue}</Text>
        <Text style={{ color: t.border }}> • </Text>
        <Text style={{ color: t.sub, fontSize: 11 }}>{tx.date}</Text>
        <Text style={{ color: t.border }}> • </Text>
        <Text style={{ color: t.sub, fontSize: 11 }}>{tx.paymentMethod}</Text>
        <View style={{ flex: 1 }} />
        <View style={[s.txStatus, { backgroundColor: sc[tx.status] + '20' }]}>
          <Text style={{ color: sc[tx.status], fontSize: 10, fontFamily: 'ManropeSemiBold' }}>
            {tx.status.charAt(0).toUpperCase() + tx.status.slice(1)}
          </Text>
        </View>
      </View>
      {!!tx.project && !inc && <Text style={{ color: isDark ? '#62E4CD' : '#08756F', fontFamily: 'ManropeBold', fontSize: 12, marginBottom: 6 }}>Project · {tx.project}</Text>}
      {!!tx.comments && <Text style={{ color: t.sub, fontSize: 11, marginBottom: 6 }} numberOfLines={1}>{tx.comments}</Text>}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {(['👁', '✏️', '🗑', '🖨'] as const).map((icon, i) => {
          const fns = [onView, onEdit, onDelete, onPrint];
          const clrs = ['#3498db', '#f39c12', '#e74c3c', '#8e44ad'];
          return (
            <TouchableOpacity key={i} style={[s.txBtn, { borderColor: clrs[i] + '50' }]} onPress={fns[i]}>
              <Text style={{ color: clrs[i], fontSize: 13 }}>{icon}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

// ─── TxModal ──────────────────────────────────────────────────────────────────
function TxModal({ expenseCategories, projects, requireProject, saving, visible, form, setForm, onSave, onClose, isDark, isEdit }: {
  expenseCategories: string[];
  projects: string[]; requireProject: boolean; saving: boolean;
  visible: boolean; form: TxForm; setForm(f: TxForm): void; onSave(): void; onClose(): void; isDark: boolean; isEdit: boolean;
}) {
  const t = isDark ? dark : light;
  const insets = useSafeAreaInsets();
  const cats = form.type === 'income' ? INCOME_TYPES : Array.from(new Set([...expenseCategories, form.category]));
  return (
    <Modal visible={visible} transparent statusBarTranslucent animationType="slide" onRequestClose={onClose}>
      <View style={s.overlay}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ width: '100%', position: 'absolute', bottom: 0 }}>
          <View style={[s.sheet, { backgroundColor: t.bg, height: SHEET_MAX_H, paddingBottom: Math.max(insets.bottom, 20) }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 16 }}>
              <Text style={[s.sheetTitle, { color: t.text }]}>{isEdit ? 'Edit Transaction' : form.type === 'expense' ? 'Add Expense' : 'Add Transaction'}</Text>
              <View style={{ flex: 1 }} />
              <TouchableOpacity onPress={onClose}><Text style={{ color: t.sub, fontSize: 22 }}>✕</Text></TouchableOpacity>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {!requireProject && <>
              <Text style={[s.fieldLabel, { color: t.sub }]}>Type</Text>
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
                {(['income', 'expense'] as TxType[]).map(tp => {
                  const active = form.type === tp;
                  const col = tp === 'income' ? '#27ae60' : '#e74c3c';
                  return (
                    <TouchableOpacity key={tp} style={[s.typeBtn, { backgroundColor: active ? col : t.card, borderColor: col }]}
                      onPress={() => setForm({ ...form, type: tp, category: tp === 'income' ? INCOME_TYPES[0] : EXPENSE_TYPES[0] })}>
                      <Text style={{ color: active ? '#fff' : col, fontFamily: 'ManropeBold' }}>{tp === 'income' ? '📈 Income' : '📉 Expense'}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              </>}
              <SelectField label="Venue" value={form.venue} options={VENUES}
                onChange={v => setForm({ ...form, venue: v, project: v === form.venue ? form.project : '' })} isDark={isDark} />
              {form.type === 'expense' && (
                <View style={{ marginTop: 12 }}>
                  <Text style={[s.fieldLabel, { color: t.sub }]}>Project{requireProject ? '' : ' (optional)'}</Text>
                  <TextInput accessibilityLabel="Project name" maxLength={80} placeholder="e.g. Main hall renovation"
                    placeholderTextColor={t.sub} style={[s.input, { backgroundColor: t.card, borderColor: t.border, color: t.text }]}
                    value={form.project ?? ''} onChangeText={project => setForm({ ...form, project })} />
                  {projects.length > 0 && (
                    <SelectField label="Use an existing project" value={projects.find(p => p.toLowerCase() === projectName(form.project).toLowerCase()) ?? ''}
                      options={projects} onChange={project => setForm({ ...form, project })} isDark={isDark} />
                  )}
                  {requireProject && !projects.some(p => p.toLowerCase() === projectName(form.project).toLowerCase()) && <Text style={{ color: t.sub, fontSize: 12 }}>Save the first expense to create the project.</Text>}
                </View>
              )}
              <View style={{ height: 12 }} />
              <SelectField label="Category" allowCreate={form.type === 'expense'} value={form.category} options={cats} onChange={v => setForm({ ...form, category: v })} isDark={isDark} />
              {form.type === 'expense' && (
                <Text style={{ color: t.sub, fontSize: 12, marginTop: 5 }}>Open the list to choose or add a category.</Text>
              )}
              <View style={{ height: 12 }} />
              <Text style={[s.fieldLabel, { color: t.sub }]}>Amount (₹)</Text>
              <TextInput
                style={[s.input, { backgroundColor: t.card, borderColor: t.border, color: t.text }]}
                value={form.amount} onChangeText={v => setForm({ ...form, amount: v })}
                keyboardType="numeric" placeholder="0" placeholderTextColor={t.sub}
              />
              <SelectField label="Payment Method" value={form.paymentMethod} options={PAYMENT_METHODS} onChange={v => setForm({ ...form, paymentMethod: v })} isDark={isDark} />
              <View style={{ height: 12 }} />
              <DateField label="Date" value={form.date} onChange={v => setForm({ ...form, date: v })} isDark={isDark} />
              <SelectField label="Status" value={form.status} options={STATUS_OPTIONS} onChange={v => setForm({ ...form, status: v as TxStatus })} isDark={isDark} />
              <View style={{ height: 12 }} />
              <Text style={[s.fieldLabel, { color: t.sub }]}>Comments</Text>
              <TextInput
                style={[s.input, { backgroundColor: t.card, borderColor: t.border, color: t.text, height: 70, textAlignVertical: 'top' }]}
                value={form.comments} onChangeText={v => setForm({ ...form, comments: v })}
                multiline placeholder="Optional notes..." placeholderTextColor={t.sub}
              />
              <TouchableOpacity style={[s.saveBtn, { backgroundColor: form.type === 'income' ? '#27ae60' : '#e74c3c' }]} disabled={saving} onPress={onSave}>
                <Text style={s.saveTxt}>{saving ? 'Saving…' : isEdit ? 'Update Transaction' : form.type === 'expense' ? 'Save Expense' : 'Add Transaction'}</Text>
              </TouchableOpacity>
              <View style={{ height: 24 }} />
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

// ─── DetailModal ──────────────────────────────────────────────────────────────
function DetailModal({ tx, onClose, onEdit, onDelete, isDark }: {
  tx: Transaction | null; onClose(): void; onEdit(): void; onDelete(): void; isDark: boolean;
}) {
  const t = isDark ? dark : light;
  const insets = useSafeAreaInsets();
  if (!tx) return null;
  const inc = tx.type === 'income';
  const sc: Record<TxStatus, string> = { completed: '#27ae60', pending: '#f39c12', cancelled: '#e74c3c' };
  return (
    <Modal visible transparent statusBarTranslucent animationType="slide" onRequestClose={onClose}>
      <View style={s.overlay}>
        <View style={{ position: 'absolute', bottom: 0, width: '100%' }}>
        <View style={[s.sheet, { backgroundColor: t.bg, paddingBottom: Math.max(insets.bottom, 20) }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 16 }}>
            <Text style={[s.sheetTitle, { color: t.text }]}>Transaction Details</Text>
            <View style={{ flex: 1 }} />
            <TouchableOpacity onPress={onClose}><Text style={{ color: t.sub, fontSize: 22 }}>✕</Text></TouchableOpacity>
          </View>
          <View style={[s.detailAmt, { backgroundColor: inc ? '#27ae6015' : '#e74c3c15' }]}>
            <Text style={{ color: t.sub, fontSize: 12 }}>{tx.type.toUpperCase()}</Text>
            <Text style={{ color: inc ? '#27ae60' : '#e74c3c', fontSize: 28, fontFamily: 'ManropeExtraBold', marginVertical: 4 }}>{fmt(tx.amount)}</Text>
            <View style={[s.txStatus, { backgroundColor: sc[tx.status] + '20', alignSelf: 'center' }]}>
              <Text style={{ color: sc[tx.status], fontFamily: 'ManropeSemiBold' }}>{tx.status}</Text>
            </View>
          </View>
          {([['Category', tx.category], ['Venue', tx.venue], ...(tx.project && tx.type === 'expense' ? [['Project', tx.project]] : []), ['Date', tx.date], ['Payment', tx.paymentMethod], ['Comments', tx.comments || '—']] as [string,string][]).map(([k, v]) => (
            <View key={k} style={[s.detailRow, { borderBottomColor: t.border }]}>
              <Text style={{ color: t.sub, fontSize: 13, flex: 1 }}>{k}</Text>
              <Text style={{ color: t.text, fontSize: 13, flex: 2, textAlign: 'right' }}>{v}</Text>
            </View>
          ))}
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
            <TouchableOpacity style={[s.detailBtn, { backgroundColor: '#f39c12' }]} onPress={onEdit}>
              <Text style={{ color: '#fff', fontFamily: 'ManropeSemiBold' }}>✏️ Edit</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[s.detailBtn, { backgroundColor: '#e74c3c' }]} onPress={onDelete}>
              <Text style={{ color: '#fff', fontFamily: 'ManropeSemiBold' }}>🗑 Delete</Text>
            </TouchableOpacity>
          </View>
        </View>
        </View>
      </View>
    </Modal>
  );
}

// ─── Source colors ────────────────────────────────────────────────────────────
const SOURCE_COLORS: Record<string, string> = {
  Bookings:  '#3498db',
  Decors:    '#9b59b6',
  Employees: '#e67e22',
  Rentals:   '#1abc9c',
  Manual:    '#08756F',
};

// ─── FeedRow ──────────────────────────────────────────────────────────────────
function FeedRow({ item, isDark }: { item: FeedItem; isDark: boolean }) {
  const t   = isDark ? dark : light;
  const inc = item.type === 'income';
  const sc: Record<string, string> = { completed: '#27ae60', pending: '#f39c12', cancelled: '#e74c3c' };
  const srcColor = SOURCE_COLORS[item.source] ?? '#888';
  return (
    <View style={[s.txRow, { backgroundColor: t.card, borderColor: t.border }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
        <View style={[s.txBadge, { backgroundColor: srcColor + '20' }]}>
          <Text style={{ color: srcColor, fontSize: 10, fontFamily: 'ManropeBold' }}>{item.source.toUpperCase()}</Text>
        </View>
        <View style={[s.txBadge, { backgroundColor: inc ? '#27ae6020' : '#e74c3c20', marginLeft: 4 }]}>
          <Text style={{ color: inc ? '#27ae60' : '#e74c3c', fontSize: 10, fontFamily: 'ManropeBold' }}>{inc ? '+INC' : '-EXP'}</Text>
        </View>
        <Text style={[s.txCat, { color: t.text, marginLeft: 6 }]} numberOfLines={1}>{item.category}</Text>
        <View style={{ flex: 1 }} />
        <Text style={{ color: inc ? '#27ae60' : '#e74c3c', fontSize: 14, fontFamily: 'ManropeExtraBold' }}>
          {inc ? '+' : '-'}{fmt(item.amount)}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 2, marginBottom: 4 }}>
        {!!item.reference && <Text style={{ color: t.text, fontSize: 12, fontFamily: 'ManropeSemiBold' }}>{item.reference}</Text>}
        {!!item.reference && <Text style={{ color: t.border }}> • </Text>}
        {!!item.venue && <Text style={{ color: t.sub, fontSize: 11 }} numberOfLines={1}>{item.venue}</Text>}
        {!!item.venue && <Text style={{ color: t.border }}> • </Text>}
        <Text style={{ color: t.sub, fontSize: 11 }}>📅 {item.eventDate || item.date} {item.time}</Text>
        {item.eventDate && item.eventDate !== item.date && (
          <Text style={{ color: t.sub, fontSize: 10 }}> (paid {item.date})</Text>
        )}
        <View style={{ flex: 1 }} />
        <View style={[s.txStatus, { backgroundColor: (sc[item.status] ?? '#888') + '20' }]}>
          <Text style={{ color: sc[item.status] ?? '#888', fontSize: 10, fontFamily: 'ManropeSemiBold' }}>
            {item.status.charAt(0).toUpperCase() + item.status.slice(1)}
          </Text>
        </View>
      </View>
      {!!item.note && <Text style={{ color: t.sub, fontSize: 11 }} numberOfLines={1}>{item.note}</Text>}
    </View>
  );
}

// ─── SortModal ────────────────────────────────────────────────────────────────
function SortModal({ visible, current, onSelect, onClose, isDark }: {
  visible: boolean; current: SortKey; onSelect(k: SortKey): void; onClose(): void; isDark: boolean;
}) {
  const t = isDark ? dark : light;
  const insets = useSafeAreaInsets();
  const groups = [...new Set(SORT_OPTIONS.map(o => o.group))];
  return (
    <Modal visible={visible} transparent statusBarTranslucent animationType="slide" onRequestClose={onClose}>
      <TouchableOpacity style={s.overlay} activeOpacity={1} onPress={onClose}>
        <View style={[s.sheet, { backgroundColor: t.bg, paddingBottom: Math.max(insets.bottom, 20), position: 'absolute', bottom: 0, width: '100%' }]} onStartShouldSetResponder={() => true}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 16 }}>
            <Text style={[s.sheetTitle, { color: t.text }]}>Sort By</Text>
            <View style={{ flex: 1 }} />
            <TouchableOpacity onPress={onClose}><Text style={{ color: t.sub, fontSize: 22 }}>✕</Text></TouchableOpacity>
          </View>
          <ScrollView showsVerticalScrollIndicator={false}>
            {groups.map(grp => (
              <View key={grp} style={{ marginBottom: 12 }}>
                <Text style={{ color: t.sub, fontSize: 11, fontFamily: 'ManropeBold', marginBottom: 6, letterSpacing: 0.8 }}>{grp.toUpperCase()}</Text>
                {SORT_OPTIONS.filter(o => o.group === grp).map(opt => {
                  const active = current === opt.key;
                  return (
                    <TouchableOpacity
                      key={opt.key}
                      style={[s.sortRow, { borderColor: active ? '#08756F40' : t.border, backgroundColor: active ? '#08756F12' : 'transparent' }]}
                      onPress={() => { onSelect(opt.key); onClose(); }}
                    >
                      <Text style={{ fontSize: 17, marginRight: 12 }}>{opt.icon}</Text>
                      <Text style={{ color: active ? '#08756F' : t.text, fontWeight: active ? '700' : '400', fontSize: 14, flex: 1 }}>{opt.label}</Text>
                      {active && <Text style={{ color: '#08756F', fontSize: 16 }}>✓</Text>}
                    </TouchableOpacity>
                  );
                })}
              </View>
            ))}
            <View style={{ height: 16 }} />
          </ScrollView>
        </View>
      </TouchableOpacity>
    </Modal>
  );
}

// ─── KpiTile ──────────────────────────────────────────────────────────────────
function KpiTile({ label, amount, sub, color, isDark }: {
  label: string; amount: number; sub: string; color: string; isDark: boolean;
}) {
  const t = isDark ? dark : light;
  return (
    <View style={{ flexBasis: '45%', flexGrow: 1, backgroundColor: t.card, borderRadius: 16, padding: 16, borderWidth: 1.5, borderColor: color + '35' }}>
      <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: color + '18', alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}>
        <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: color }} />
      </View>
      <Text style={{ color: t.sub, fontSize: 10, fontFamily: 'ManropeBold', letterSpacing: 0.5, marginBottom: 4 }}>{label.toUpperCase()}</Text>
      <Text style={{ color, fontSize: 19, fontFamily: 'ManropeExtraBold', letterSpacing: -0.5 }}>{fmt(amount)}</Text>
      <Text style={{ color: t.sub, fontSize: 10, marginTop: 5 }} numberOfLines={1}>{sub}</Text>
    </View>
  );
}

// ─── SnapRow ──────────────────────────────────────────────────────────────────
function SnapRow({ label, sub, inc, exp, net, highlight, isDark }: {
  label: string; sub: string; inc: number; exp: number; net: number; highlight?: boolean; isDark: boolean;
}) {
  const t = isDark ? dark : light;
  const isPos = net >= 0;
  return (
    <View style={{
      flexDirection: 'row', alignItems: 'center', paddingVertical: 11,
      borderBottomWidth: 1, borderBottomColor: t.border,
      backgroundColor: highlight ? (isDark ? 'rgba(108,99,255,0.1)' : 'rgba(108,99,255,0.06)') : 'transparent',
      borderRadius: highlight ? 10 : 0,
      marginHorizontal: highlight ? -4 : 0, paddingHorizontal: highlight ? 4 : 0,
    }}>
      <View style={{ flex: 2.5 }}>
        <Text style={{ color: highlight ? '#08756F' : t.text, fontSize: 12, fontWeight: highlight ? '800' : '600' }}>{label}</Text>
        <Text style={{ color: t.sub, fontSize: 10, marginTop: 1 }}>{sub}</Text>
      </View>
      <Text style={{ flex: 1, color: '#27ae60', fontSize: 12, fontFamily: 'ManropeSemiBold', textAlign: 'right' }}>{fmt(inc)}</Text>
      <Text style={{ flex: 1, color: '#e74c3c', fontSize: 12, fontFamily: 'ManropeSemiBold', textAlign: 'right' }}>{fmt(exp)}</Text>
      <Text style={{ flex: 1, color: isPos ? '#08756F' : '#e74c3c', fontSize: 12, fontFamily: 'ManropeExtraBold', textAlign: 'right' }}>
        {isPos ? '+' : '-'}{fmt(Math.abs(net))}
      </Text>
    </View>
  );
}

// ─── ProgRow ──────────────────────────────────────────────────────────────────
function ProgRow({ item, t, srcColors }: { item: FeedItem; t: typeof light; srcColors: Record<string,string> }) {
  const srcColor = srcColors[item.source] ?? '#888';
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: t.border + '80' }}>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 }}>
          <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5, backgroundColor: srcColor + '20' }}>
            <Text style={{ color: srcColor, fontSize: 9, fontFamily: 'ManropeBold' }}>{item.source.toUpperCase()}</Text>
          </View>
          <Text style={{ color: t.text, fontSize: 13, fontFamily: 'ManropeSemiBold', flex: 1 }} numberOfLines={1}>
            {item.reference || item.note || item.category}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Text style={{ color: t.sub, fontSize: 11 }}>📅 {evDate(item)}</Text>
          {!!item.venue && <Text style={{ color: t.sub, fontSize: 11 }}>🏛 {item.venue}</Text>}
        </View>
        {!!item.note && item.note !== item.reference && (
          <Text style={{ color: t.sub, fontSize: 11, marginTop: 1 }} numberOfLines={1}>{item.note}</Text>
        )}
      </View>
      <Text style={{ color: '#27ae60', fontSize: 14, fontFamily: 'ManropeExtraBold', marginLeft: 10 }}>{fmt(item.amount)}</Text>
    </View>
  );
}

// ─── Booking-level helpers for Yearly Overview ────────────────────────────────
const bkRev   = (b: BookingDoc) => b.payments.reduce((s, p) => s + p.amount, 0);
const bkExp   = (b: BookingDoc) => b.expenses.reduce((s, e) => s + e.amount, 0);
const bkDecor = (b: BookingDoc) => b.decorCost ?? 0;
const bkNet   = (b: BookingDoc) => bkRev(b) - bkExp(b);

// ─── DebtTab ──────────────────────────────────────────────────────────────────
function EntryRepayment({ entry, isDark, onSave }: {
  entry: DebtEntry; isDark: boolean; onSave: (paise: number) => void;
}) {
  const [input, setInput] = useState('');
  const t = isDark ? dark : light;
  const due = pendingPaise(entry);
  const payment = repaymentPaise(input, due / 100);
  const invalid = input !== '' && !payment;
  const warning = isDark ? '#FFACAF' : '#B33636';
  return (
    <View style={{ marginTop: 5, paddingRight: 8, gap: 6 }}>
      <Text style={{ color: t.sub, fontSize: 12, fontFamily: 'ManropeSemiBold' }}>
        Cleared {fmt((Math.round(entry.amount * 100) - due) / 100)}
      </Text>
      <Text style={{ color: due ? warning : isDark ? '#62E4CD' : '#08756F', fontSize: 13, fontFamily: 'ManropeBold' }}>
        Pending {fmt(due / 100)}
      </Text>
      {due > 0 && (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, maxWidth: 310 }}>
            <TextInput style={{ flexGrow: 1, flexBasis: 145, minWidth: 0, backgroundColor: t.bg, color: t.text,
              borderWidth: 1, borderColor: invalid ? warning : t.border, borderRadius: 9, paddingHorizontal: 10,
              height: 42, fontFamily: 'Manrope', fontSize: 13 }}
              accessibilityLabel={`Cleared amount for ${entry.note || entry.date}`}
              placeholder="Cleared amount (₹)" placeholderTextColor={t.sub}
              keyboardType="decimal-pad" value={input} onChangeText={setInput} />
            <TouchableOpacity disabled={!payment} onPress={() => onSave(payment)}
              style={{ backgroundColor: '#08756F', opacity: payment ? 1 : 0.5, paddingHorizontal: 16,
                height: 42, borderRadius: 9, justifyContent: 'center' }}>
              <Text style={{ color: '#fff', fontFamily: 'ManropeBold', fontSize: 13 }}>Save</Text>
            </TouchableOpacity>
          </View>
          {invalid && <Text style={{ color: warning, fontSize: 12 }}>Enter ₹0.01 to {fmt(due / 100)} with up to two decimal places.</Text>}
          {!!payment && <Text style={{ color: t.text, fontFamily: 'ManropeBold', fontSize: 12 }}>Pending after payment: {fmt((due - payment) / 100)}</Text>}
        </>
      )}
    </View>
  );
}

function DebtTab({ persons, setPersons, storageKey, isDark, tabType }: {
  persons: DebtPerson[];
  setPersons: (p: DebtPerson[]) => void;
  storageKey: string;
  isDark: boolean;
  tabType: 'debt' | 'loans';
}) {
  const t = isDark ? dark : light;
  const [showAddPerson, setShowAddPerson] = useState(false);
  const [newPersonName, setNewPersonName] = useState('');
  const [expandedIds,   setExpandedIds]   = useState<Set<string>>(new Set());
  const [addEntryFor,   setAddEntryFor]   = useState<string | null>(null);
  const [entryDate,     setEntryDate]     = useState(todayStr());
  const [entryNote,     setEntryNote]     = useState('');
  const [entryAmt,      setEntryAmt]      = useState('');

  const [repayFor, setRepayFor] = useState<string | null>(null);
  const [clearedInput, setClearedInput] = useState('');

  const totalOwed    = (p: DebtPerson) => p.entries.reduce((s, e) => s + e.amount, 0);
  const totalPending = (p: DebtPerson) => p.entries.reduce((sum, entry) => sum + pendingPaise(entry), 0) / 100;

  async function update(next: DebtPerson[]) {
    setPersons(next);
    await savePersons(storageKey, next);
  }

  async function addPerson() {
    const name = newPersonName.trim();
    if (!name) return;
    await update([...persons, { id: uid(), name, entries: [] }]);
    setNewPersonName(''); setShowAddPerson(false);
  }

  function deletePerson(pid: string) {
    const doDelete = async () => update(persons.filter(p => p.id !== pid));
    if (Platform.OS === 'web') { if (window.confirm('Delete this person and all their entries?')) doDelete(); }
    else Alert.alert('Delete', 'Delete this person and all their entries?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: doDelete },
    ]);
  }

  async function addEntry(pid: string) {
    const amt = parseFloat(entryAmt);
    if (!entryDate || isNaN(amt) || amt <= 0) return;
    await update(persons.map(p => p.id !== pid ? p : {
      ...p, entries: [...p.entries, { id: uid(), date: entryDate, note: entryNote, amount: amt, returned: false }],
    }));
    setAddEntryFor(null); setEntryDate(todayStr()); setEntryNote(''); setEntryAmt('');
  }

  function recordRepayment(person: DebtPerson) {
    const amount = repaymentPaise(clearedInput, totalPending(person));
    if (!amount || tabType !== 'loans' || repayFor !== person.id) return;
    void update(persons.map(p => p.id === person.id ? applyRepayment(p, amount) : p));
    setRepayFor(null);
    setClearedInput('');
  }

  async function toggleReturned(pid: string, eid: string) {
    await update(persons.map(p => p.id !== pid ? p : {
      ...p, entries: p.entries.map(e => e.id === eid ? { ...e, returned: !e.returned } : e),
    }));
  }

  async function deleteEntry(pid: string, eid: string) {
    await update(persons.map(p => p.id !== pid ? p : {
      ...p, entries: p.entries.filter(e => e.id !== eid),
    }));
  }

  function toggleExpand(pid: string) {
    setExpandedIds(prev => { const n = new Set(prev); n.has(pid) ? n.delete(pid) : n.add(pid); return n; });
  }

  const typeLabel = tabType === 'debt' ? 'Debtor' : 'Borrower';
  const accentColor = tabType === 'debt' ? '#e74c3c' : '#27ae60';

  const grandTotal   = persons.reduce((s, p) => s + totalOwed(p), 0);
  const grandPending = persons.reduce((s, p) => s + totalPending(p), 0);

  return (
    <View style={{ paddingBottom: 16 }}>
      {/* Summary banner */}
      {persons.length > 0 && (
        <View style={{ marginHorizontal: 16, marginBottom: 14, borderRadius: 14, padding: 14, borderWidth: 1,
          backgroundColor: accentColor + '12', borderColor: accentColor + '40' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <View>
              <Text style={{ color: t.sub, fontSize: 10, fontFamily: 'ManropeBold', marginBottom: 3 }}>{persons.length} {typeLabel.toUpperCase()}S</Text>
              <Text style={{ color: t.text, fontSize: 17, fontFamily: 'ManropeExtraBold' }}>{fmt(grandTotal)}</Text>
              <Text style={{ color: t.sub, fontSize: 11, marginTop: 2 }}>Total</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={{ color: t.sub, fontSize: 10, fontFamily: 'ManropeBold', marginBottom: 3 }}>PENDING</Text>
              <Text style={{ color: accentColor, fontSize: 17, fontFamily: 'ManropeExtraBold' }}>{fmt(grandPending)}</Text>
              <Text style={{ color: '#27ae60', fontSize: 11, marginTop: 2 }}>Returned {fmt(grandTotal - grandPending)}</Text>
            </View>
          </View>
        </View>
      )}

      {/* Add person button */}
      <View style={{ paddingHorizontal: 16, marginBottom: 12 }}>
        <TouchableOpacity
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#08756F', borderRadius: 12, padding: 13 }}
          onPress={() => setShowAddPerson(true)}>
          <Text style={{ color: '#fff', fontFamily: 'ManropeBold', fontSize: 14 }}>+ Add {typeLabel}</Text>
        </TouchableOpacity>
      </View>

      {/* Add person inline form */}
      {showAddPerson && (
        <View style={[s.chartCard, { backgroundColor: t.card, borderColor: '#6C63FF50', marginBottom: 12 }]}>
          <Text style={{ color: t.sub, fontSize: 11, fontFamily: 'ManropeBold', marginBottom: 8 }}>{typeLabel.toUpperCase()} NAME</Text>
          <TextInput
            style={[s.input, { backgroundColor: t.bg, borderColor: t.border, color: t.text }]}
            value={newPersonName} onChangeText={setNewPersonName}
            placeholder={`Enter ${typeLabel.toLowerCase()} name…`} placeholderTextColor={t.sub}
            autoFocus onSubmitEditing={addPerson}
          />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity style={{ flex: 1, padding: 11, borderRadius: 10, backgroundColor: '#08756F', alignItems: 'center' }} onPress={addPerson}>
              <Text style={{ color: '#fff', fontFamily: 'ManropeBold' }}>Add</Text>
            </TouchableOpacity>
            <TouchableOpacity style={{ flex: 1, padding: 11, borderRadius: 10, backgroundColor: t.bg, borderWidth: 1, borderColor: t.border, alignItems: 'center' }}
              onPress={() => { setShowAddPerson(false); setNewPersonName(''); }}>
              <Text style={{ color: t.sub }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Empty state */}
      {persons.length === 0 && !showAddPerson && (
        <View style={{ alignItems: 'center', paddingVertical: 56 }}>
          <Text style={{ fontSize: 52, marginBottom: 14 }}>{tabType === 'debt' ? '📋' : '💳'}</Text>
          <Text style={{ color: t.text, fontSize: 16, fontFamily: 'ManropeBold', marginBottom: 6 }}>
            No {tabType === 'debt' ? 'debtors' : 'loans'} yet
          </Text>
          <Text style={{ color: t.sub, fontSize: 13, textAlign: 'center', paddingHorizontal: 32 }}>
            Tap "+ Add {typeLabel}" to start tracking
          </Text>
        </View>
      )}

      {/* Person cards */}
      {persons.map(person => {
        const isOpen    = expandedIds.has(person.id);
        const isAdding  = addEntryFor === person.id;
        const total     = totalOwed(person);
        const pending   = totalPending(person);
        const returned  = total - pending;
        const repaying = repayFor === person.id;
        const payment = repaying ? repaymentPaise(clearedInput, pending) : 0;

        return (
          <View key={person.id} style={[s.chartCard, { padding: 0, overflow: 'hidden', marginBottom: 12, backgroundColor: t.card, borderColor: t.border }]}>
            {/* Person header row */}
            <TouchableOpacity style={{ padding: 14 }} onPress={() => toggleExpand(person.id)}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: '#08756F20', alignItems: 'center', justifyContent: 'center', marginRight: 12 }}>
                  <Text style={{ fontSize: 20 }}>👤</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: t.text, fontSize: 15, fontFamily: 'ManropeBold' }}>{person.name}</Text>
                  <Text style={{ color: t.sub, fontSize: 12, marginTop: 3 }}>{person.entries.length} entries · Cleared {fmt(returned)}</Text>
                </View>
                <TouchableOpacity onPress={() => deletePerson(person.id)} style={{ padding: 8 }}>
                  <Text style={{ fontSize: 18 }}>🗑️</Text>
                </TouchableOpacity>
                <Text style={{ color: '#08756F', fontSize: 16, marginLeft: 4 }}>{isOpen ? '▲' : '▼'}</Text>
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 12, backgroundColor: t.bg, padding: 12, borderRadius: 12 }}>
                <View style={{ flexGrow: 1, flexBasis: 110 }}>
                  <Text style={{ color: t.sub, fontSize: 12, fontFamily: 'ManropeSemiBold' }}>{tabType === 'debt' ? 'Total debt taken' : 'Total loans given'}</Text>
                  <Text style={{ color: t.text, fontSize: 17, fontFamily: 'ManropeExtraBold' }}>{fmt(total)}</Text>
                </View>
                <View style={{ flexGrow: 1, flexBasis: 110 }}>
                  <Text style={{ color: t.sub, fontSize: 12, fontFamily: 'ManropeSemiBold' }}>Pending amount</Text>
                  <Text style={{ color: pending ? (isDark ? '#FFACAF' : '#B33636') : (isDark ? '#62E4CD' : '#08756F'), fontSize: 17, fontFamily: 'ManropeExtraBold' }}>{fmt(pending)}</Text>
                </View>
              </View>
            </TouchableOpacity>

            {isOpen && (
              <View style={{ borderTopWidth: 1, borderTopColor: t.border }}>
                {/* Add entry toggle */}
                <View style={{ paddingHorizontal: 14, paddingTop: 12, paddingBottom: 8 }}>
                  <TouchableOpacity
                    style={{ alignSelf: 'flex-start', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1,
                      backgroundColor: isAdding ? t.bg : '#08756F15', borderColor: isAdding ? t.border : '#08756F40' }}
                    onPress={() => { if (isAdding) setAddEntryFor(null); else { setAddEntryFor(person.id); setEntryDate(todayStr()); setEntryNote(''); setEntryAmt(''); } }}>
                    <Text style={{ color: isAdding ? t.sub : '#08756F', fontFamily: 'ManropeBold', fontSize: 13 }}>{isAdding ? '✕ Cancel' : '+ Add Entry'}</Text>
                  </TouchableOpacity>
                </View>

                {tabType === 'loans' && pending > 0 && (
                  <View style={{ paddingHorizontal: 14, paddingBottom: 12 }}>
                    <TouchableOpacity
                      onPress={() => { setClearedInput(''); setRepayFor(repaying ? null : person.id); }}
                      style={{ backgroundColor: repaying ? t.bg : '#08756F', borderRadius: 10, padding: 12, alignItems: 'center' }}>
                      <Text style={{ color: repaying ? t.text : '#fff', fontFamily: 'ManropeBold' }}>
                        {repaying ? 'Cancel repayment' : 'Record repayment'}
                      </Text>
                    </TouchableOpacity>
                    {repaying && (
                      <View style={{ marginTop: 8, padding: 12, borderRadius: 12, backgroundColor: t.bg }}>
                        <Text style={{ color: t.text, fontFamily: 'ManropeBold', marginBottom: 6 }}>Cleared amount (₹)</Text>
                        <TextInput accessibilityLabel="Cleared amount in rupees" keyboardType="decimal-pad"
                          value={clearedInput} onChangeText={setClearedInput} placeholder="0.00" placeholderTextColor={t.sub}
                          style={[s.input, { backgroundColor: t.card, borderColor: t.border, color: t.text }]} />
                        {clearedInput !== '' && !payment && (
                          <Text style={{ color: isDark ? '#FFACAF' : '#B33636', marginBottom: 8 }}>
                            Enter ₹0.01 to {fmt(pending)} with up to two decimal places.
                          </Text>
                        )}
                        <Text style={{ color: t.sub, fontSize: 12 }}>Current pending: {fmt(pending)}</Text>
                        <Text style={{ color: t.text, fontFamily: 'ManropeBold', fontSize: 16, marginVertical: 6 }}>
                          Pending after payment: {fmt((Math.round(pending * 100) - payment) / 100)}
                        </Text>
                        <Text style={{ color: t.sub, fontSize: 12 }}>Payments clear the oldest entries first.</Text>
                        <TouchableOpacity disabled={!payment} onPress={() => recordRepayment(person)}
                          style={{ backgroundColor: '#08756F', opacity: payment ? 1 : 0.5, borderRadius: 10, padding: 12, marginTop: 12, alignItems: 'center' }}>
                          <Text style={{ color: '#fff', fontFamily: 'ManropeBold' }}>Save repayment</Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                )}

                {/* Add entry form */}
                {isAdding && (
                  <View style={{ paddingHorizontal: 14, paddingBottom: 14 }}>
                    <View style={{ backgroundColor: t.bg, borderRadius: 12, padding: 12, borderWidth: 1, borderColor: t.border }}>
                      <Text style={{ color: t.sub, fontSize: 11, fontFamily: 'ManropeBold', marginBottom: 6 }}>DATE</Text>
                      {Platform.OS === 'web' ? (
                        <View style={{ marginBottom: 12 }}>
                          <input type="date" value={entryDate} onChange={e => setEntryDate((e.target as HTMLInputElement).value)}
                            style={{ padding: 10, borderRadius: 8, border: `1px solid ${t.border}`, backgroundColor: t.card, color: t.text, width: '100%', fontSize: 13 }} />
                        </View>
                      ) : (
                        <TextInput style={[s.input, { backgroundColor: t.card, borderColor: t.border, color: t.text }]}
                          value={entryDate} onChangeText={setEntryDate} placeholder="YYYY-MM-DD" placeholderTextColor={t.sub} />
                      )}
                      <Text style={{ color: t.sub, fontSize: 11, fontFamily: 'ManropeBold', marginBottom: 6 }}>NOTE / DESCRIPTION</Text>
                      <TextInput style={[s.input, { backgroundColor: t.card, borderColor: t.border, color: t.text }]}
                        value={entryNote} onChangeText={setEntryNote} placeholder="What is this for?" placeholderTextColor={t.sub} />
                      <Text style={{ color: t.sub, fontSize: 11, fontFamily: 'ManropeBold', marginBottom: 6 }}>AMOUNT (₹)</Text>
                      <TextInput style={[s.input, { backgroundColor: t.card, borderColor: t.border, color: t.text }]}
                        value={entryAmt} onChangeText={setEntryAmt} keyboardType="numeric" placeholder="0" placeholderTextColor={t.sub} />
                      <TouchableOpacity style={{ backgroundColor: '#08756F', borderRadius: 10, padding: 12, alignItems: 'center', marginTop: 4 }} onPress={() => addEntry(person.id)}>
                        <Text style={{ color: '#fff', fontFamily: 'ManropeBold', fontSize: 14 }}>Save Entry</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}

                {/* Entry list */}
                {person.entries.length === 0 && !isAdding ? (
                  <View style={{ padding: 20, alignItems: 'center' }}>
                    <Text style={{ color: t.sub, fontSize: 13 }}>No entries yet. Tap "+ Add Entry" above.</Text>
                  </View>
                ) : person.entries.map((entry, ei) => (
                  <View key={entry.id} style={{
                    flexDirection: 'row', alignItems: 'center',
                    paddingHorizontal: 14, paddingVertical: 12,
                    borderTopWidth: 1, borderTopColor: t.border,
                    backgroundColor: ei % 2 === 1 ? (isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)') : 'transparent',
                  }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: t.sub, fontSize: 10, marginBottom: 2 }}>📅 {entry.date}</Text>
                      {!!entry.note && (
                        <Text style={{ color: t.text, fontSize: 13, fontFamily: 'ManropeSemiBold', marginBottom: 2 }} numberOfLines={1}>{entry.note}</Text>
                      )}
                      <Text style={{ color: entry.returned ? '#27ae60' : '#e74c3c', fontSize: 14, fontFamily: 'ManropeBold' }}>
                        {fmt(entry.amount)}
                      </Text>
                      <EntryRepayment key={pendingPaise(entry)} entry={entry} isDark={isDark}
                        onSave={amount => {
                          setClearedInput('');
                          setRepayFor(null);
                          void update(persons.map(p => p.id === person.id ? applyRepayment(p, amount, entry.id) : p));
                        }} />
                    </View>
                    {/* Returned checkbox */}
                    <TouchableOpacity onPress={() => toggleReturned(person.id, entry.id)} style={{ alignItems: 'center', marginRight: 14, paddingHorizontal: 4 }}>
                      <View style={{ width: 24, height: 24, borderRadius: 7, borderWidth: 2,
                        borderColor: entry.returned ? '#27ae60' : '#e74c3c',
                        backgroundColor: entry.returned ? '#27ae6020' : 'transparent',
                        alignItems: 'center', justifyContent: 'center' }}>
                        {entry.returned && <Text style={{ fontSize: 13, color: '#27ae60', fontFamily: 'ManropeExtraBold' }}>✓</Text>}
                      </View>
                      <Text style={{ color: entry.returned ? '#27ae60' : '#e74c3c', fontSize: 9, fontFamily: 'ManropeBold', marginTop: 3 }}>
                        {entry.returned ? 'RETURNED' : entry.clearedPaise ? 'PARTIAL' : 'PENDING'}
                      </Text>
                    </TouchableOpacity>
                    {/* Delete */}
                    <TouchableOpacity onPress={() => deleteEntry(person.id, entry.id)} style={{ padding: 6 }}>
                      <Text style={{ fontSize: 18 }}>🗑️</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

// ─── Main Screen ──────────────────────────────────────────────────────────────
export default function AccountsScreen() {
  const scheme = useColorScheme();
  const [isDark, setIsDark] = useState(scheme === 'dark');
  const t = isDark ? dark : light;
  const router = useRouter();
  const { action } = useLocalSearchParams<{ action?: string }>();

  const [activeTab, setActiveTab] = useState<'accounts' | 'projects' | 'debt' | 'loans'>('accounts');
  const [debtors,   setDebtors]   = useState<DebtPerson[]>([]);
  const [lenders,   setLenders]   = useState<DebtPerson[]>([]);

  const [txs, setTxs]           = useState<Transaction[]>([]);
  const projects = useMemo(() => groupProjects(txs), [txs]);
  const expenseCategories = useMemo(() => {
    const names = new Map(EXPENSE_TYPES.map(name => [name.toLowerCase(), name]));
    for (const tx of txs) {
      if (tx.type !== 'expense') continue;
      const name = cleanCategory(tx.category);
      if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
    }
    return [...names.values()];
  }, [txs]);
  const [expandedProject, setExpandedProject] = useState('');
  const [projectSearch, setProjectSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const selectedProject = projects.find(p => p.key === expandedProject);
  const visibleProjects = selectedProject ? [selectedProject] : projects.filter(p => (p.name + ' ' + p.venue).toLowerCase().includes(projectSearch.trim().toLowerCase()));
  const [loading, setLoading]   = useState(true);
  const [period, setPeriod]     = useState<Period>('All Time');
  const [venue, setVenue]       = useState('All Venues');
  const [typeF, setTypeF]       = useState<TxFilter>('All');
  const [search, setSearch]     = useState('');
  const [showAdd, setShowAdd]   = useState(false);
  const [editTx, setEditTx]     = useState<Transaction | null>(null);
  const [viewTx, setViewTx]     = useState<Transaction | null>(null);
  const [form, setForm]         = useState<TxForm>(emptyForm());
  const [isEdit, setIsEdit]     = useState(false);
  const [sortKey, setSortKey]   = useState<SortKey>('date-desc');
  const [showSort, setShowSort] = useState(false);

  // ── Activity Feed ──────────────────────────────────────────────────────────
  type ViewMode = 'manual' | 'feed';
  const [viewMode, setViewMode]         = useState<ViewMode>('manual');
  const [feedItems, setFeedItems]       = useState<FeedItem[]>([]);
  const [feedLoading, setFeedLoading]   = useState(false);
  const [feedSource, setFeedSource]     = useState<string>('All');
  const [feedSearch, setFeedSearch]     = useState('');
  const [refDate,    setRefDate]        = useState(todayStr()); // which month/year is selected

  // ── Yearly Financial Overview ────────────────────────────────────────────────
  const [yYear,     setYYear]     = useState(new Date().getFullYear());
  const [yVenue,    setYVenue]    = useState('All Venues');
  const [venueBookings, setVenueBookings] = useState<BookingDoc[]>([]);
  const yBookings = useMemo(() => venueBookings.filter(b => b.date.startsWith(yYear + '-')), [venueBookings, yYear]);
  const [yLoading,  setYLoading]  = useState(false);
  const [yExpanded, setYExpanded] = useState<Set<number>>(new Set());

  // ── Overall Net Earnings (venue revenue minus ALL business expenses) ─────────
  const [nePeriod,  setNePeriod]  = useState<'Monthly' | 'Yearly'>('Monthly');
  const [neRefDate, setNeRefDate] = useState(todayStr());

  const loadTxs = useCallback(async () => {
    try {
      const data = await transactionsApi.getAll();
      setTxs(data.map(d => ({ ...d, id: d._id })));
    } catch (e: any) {
      Alert.alert('Error', 'Could not load transactions: ' + e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadFeed = useCallback(async () => {
    setFeedLoading(true);
    try {
      const data = await accountsApi.getFeed();
      setFeedItems(data);
    } catch (e: any) {
      Alert.alert('Error', 'Could not load activity feed: ' + e.message);
    } finally {
      setFeedLoading(false);
    }
  }, []);

  // Load debt/loans from local storage once on mount
  useEffect(() => {
    loadPersons('a1_debtors').then(setDebtors);
    loadPersons('a1_loans').then(setLenders);
  }, []);

  // Refresh on every tab focus — feed drives the dashboard, txs drives the manual edit list
  useFocusEffect(useCallback(() => {
    if (Platform.OS !== 'android' || activeTab === 'accounts') return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (activeTab === 'projects' && selectedProject) setExpandedProject('');
      else setActiveTab('accounts');
      return true;
    });
    return () => back.remove();
  }, [activeTab, selectedProject]));

  useFocusEffect(useCallback(() => { loadTxs(); loadFeed(); }, [loadTxs, loadFeed]));

  useEffect(() => setYExpanded(new Set()), [yYear, yVenue]);
  useFocusEffect(useCallback(() => {
    let active = true;
    setYLoading(true);
    bookingsApi.getAll(yVenue === 'All Venues' ? {} : { venue: yVenue })
      .then(all => { if (active) setVenueBookings(all); })
      .catch(() => { if (active) setVenueBookings([]); })
      .finally(() => { if (active) setYLoading(false); });
    return () => { active = false; };
  }, [yVenue]));

  function toggleMonth(mi: number) {
    setYExpanded(prev => {
      const next = new Set(prev);
      next.has(mi) ? next.delete(mi) : next.add(mi);
      return next;
    });
  }

  // Staff payments are sourced from the feed and managed in Staff.
  const transactions = useMemo<(Transaction | FeedItem)[]>(() => [
    ...txs,
    ...feedItems.filter(item => item.source === 'Employees'),
  ], [txs, feedItems]);
  const filtered = useMemo(() => transactions.filter(tx => {
    const pOk = isInPeriod(tx.date, period, refDate);
    const vOk = venue === 'All Venues' || tx.venue === venue;
    const tOk = typeF === 'All' || (typeF === 'Income' ? tx.type === 'income' : tx.type === 'expense');
    const sOk = !search || [tx.category, tx.venue, ...('source' in tx ? [tx.reference, tx.note] : [tx.comments, tx.project ?? ''])].some(f => f.toLowerCase().includes(search.toLowerCase()));
    return pOk && vOk && tOk && sOk;
  }), [transactions, period, refDate, venue, typeF, search]);

  const ML_FULL = ['January','February','March','April','May','June','July','August','September','October','November','December'];

  // ── Overall Net Earnings — Venue Revenue minus OTHER business expenses ──────
  // Uses event date (evDate) everywhere, the same basis as Yearly Financial
  // Overview, so figures here always line up with that section — no discrepancy.
  // Booking Expenses and Decor Expenses (internal cost) are deliberately
  // excluded — those are already accounted for elsewhere and must not be
  // double-deducted here. Only true "other" overheads count: employees,
  // rent/power/maintenance (manual), and rentals.
  const neLabel = nePeriod === 'Monthly'
    ? `${ML_FULL[parseDate(neRefDate).getMonth()]} ${parseDate(neRefDate).getFullYear()}`
    : `Year ${parseDate(neRefDate).getFullYear()}`;

  const neSum = (source: string, tp: TxType) =>
    feedItems
      .filter(x => x.source === source && x.type === tp && isInPeriod(evDate(x), nePeriod, neRefDate))
      .reduce((a, x) => a + x.amount, 0);

  const neVenueRevenue   = neSum('Bookings',  'income');
  const neBookingExpense = neSum('Bookings',  'expense');
  const neVenueNetProfit = neVenueRevenue - neBookingExpense;   // matches Yearly Financial Overview's Net Profit exactly

  const neManualIncome   = neSum('Manual',    'income');   // e.g. Catering Income, Other Income — entered manually, not tied to a booking
  const neTotalRevenue   = neVenueNetProfit + neManualIncome;   // base = Venue NET PROFIT, not raw revenue

  const neEmployeeExpense= neSum('Employees', 'expense');
  const neManualExpense  = neSum('Manual',    'expense');
  const neRentalExpense  = neSum('Rentals',   'expense');
  const neOtherExpenses  = neEmployeeExpense + neManualExpense + neRentalExpense;

  // Overall Net Earnings = Venue Net Profit + Other Income − Other Business Expenses
  // (Booking expense is already netted into Venue Net Profit, not deducted again;
  //  Decor expense is intentionally excluded entirely)
  const neNetEarnings    = neTotalRevenue - neOtherExpenses;

  // Manual expense breakdown by category (Rent, Power Bill, Maintenance, etc.)
  const neManualCats = useMemo(() => {
    const items = feedItems.filter(x => x.source === 'Manual' && x.type === 'expense' && isInPeriod(evDate(x), nePeriod, neRefDate));
    const cats  = [...new Set(items.map(x => x.category))];
    return cats
      .map(c => ({ c, a: items.filter(x => x.category === c).reduce((s, x) => s + x.amount, 0) }))
      .sort((a, b) => b.a - a.a);
  }, [feedItems, nePeriod, neRefDate]);
  const maxNeManualCat = Math.max(...neManualCats.map(c => c.a), 1);

  // Manual income breakdown by category (Catering Income, Other Income, etc.)
  const neManualIncomeCats = useMemo(() => {
    const items = feedItems.filter(x => x.source === 'Manual' && x.type === 'income' && isInPeriod(evDate(x), nePeriod, neRefDate));
    const cats  = [...new Set(items.map(x => x.category))];
    return cats
      .map(c => ({ c, a: items.filter(x => x.category === c).reduce((s, x) => s + x.amount, 0) }))
      .sort((a, b) => b.a - a.a);
  }, [feedItems, nePeriod, neRefDate]);
  const maxNeManualIncomeCat = Math.max(...neManualIncomeCats.map(c => c.a), 1);

  // Yearly overview — per-month breakdown of fetched yBookings
  const monthData = useMemo(() =>
    Array.from({ length: 12 }, (_, mi) => {
      const mBooks = yBookings.filter(b => parseDate(b.date).getMonth() === mi);
      return {
        mi,
        label:    ML_FULL[mi],
        bookings: mBooks,
        count:    mBooks.length,
        revenue:  mBooks.reduce((s, b) => s + bkRev(b),   0),
        expenses: mBooks.reduce((s, b) => s + bkExp(b),   0),
        net:      mBooks.reduce((s, b) => s + bkNet(b),   0),
      };
    })
  , [yBookings]);

  const yTotal = useMemo(() => ({
    count:    yBookings.length,
    revenue:  yBookings.reduce((s, b) => s + bkRev(b), 0),
    expenses: yBookings.reduce((s, b) => s + bkExp(b), 0),
    net:      yBookings.reduce((s, b) => s + bkNet(b), 0),
  }), [yBookings]);

  useEffect(() => {
    if (action !== 'addExpense') return;
    router.setParams({ action: undefined });
    setActiveTab('accounts');
    setViewMode('manual');
    setForm({ ...emptyForm(), type: 'expense', category: EXPENSE_TYPES[0] });
    setIsEdit(false);
    setEditTx(null);
    setShowAdd(true);
  }, [action, router]);

  function addProjectExpense(venue = VENUES[0], project = '') {
    setForm({ ...emptyForm(), type: 'expense', venue, project, category: 'Renovation' });
    setEditTx(null);
    setIsEdit(false);
    setShowAdd(true);
  }

  function openAdd() { setForm(emptyForm()); setIsEdit(false); setEditTx(null); setShowAdd(true); }
  function openEdit(tx: Transaction) { setForm({ ...tx, amount: String(tx.amount) }); setIsEdit(true); setEditTx(tx); setShowAdd(true); }

  async function handleSave() {
    if (saving) return;
    const name = form.type === 'expense' ? projectName(form.project) : '';
    if (activeTab === 'projects' && !isEdit && !name) {
      if (Platform.OS === 'web') window.alert('Enter a project name.');
      else Alert.alert('Project', 'Enter a project name.');
      return;
    }
    const amt = Number(form.amount);
    if (!form.venue || !form.category || !Number.isFinite(amt) || amt <= 0 || !form.date) {
      if (Platform.OS === 'web') window.alert('Please fill all required fields.');
      else Alert.alert('Validation', 'Please fill all required fields.');
      return;
    }
    try {
      setSaving(true);
      const project = projects.find(p => p.venue === form.venue && p.name.toLowerCase() === name.toLowerCase())?.name ?? name;
      const payload = { ...form, amount: amt, project };
      let savedProject: string | undefined;
      if (isEdit && editTx) {
        const updated = await transactionsApi.update(editTx.id, payload);
        savedProject = updated.project;
        setTxs(prev => prev.map(x => x.id === editTx.id ? { ...updated, id: updated._id } : x));
      } else {
        const created = await transactionsApi.create(payload);
        savedProject = created.project;
        setTxs(prev => [{ ...created, id: created._id }, ...prev]);
      }
      if (project && !savedProject) {
        const message = 'Expense saved without the project. Update the server, then edit this expense to assign it. Do not enter it again.';
        if (Platform.OS === 'web') window.alert(message);
        else Alert.alert('Project unavailable', message);
      } else if (project && activeTab === 'projects') {
        setProjectSearch('');
        setExpandedProject(projectKey(form.venue, project));
      }
      setShowAdd(false); setEditTx(null);
      void loadFeed();
    } catch (e: any) {
      if (Platform.OS === 'web') window.alert(e.message);
      else Alert.alert('Error', e.message);
    } finally { setSaving(false); }
  }

  function handleDelete(id: string) {
    const del = async () => {
      try {
        await transactionsApi.remove(id);
        setTxs(prev => prev.filter(x => x.id !== id));
        void loadFeed();
      } catch (e: any) {
        Alert.alert('Error', e.message);
      }
    };
    if (Platform.OS === 'web') { if (window.confirm('Delete this transaction?')) del(); }
    else Alert.alert('Delete', 'Delete this transaction?', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: del }]);
  }

  async function handlePrint(tx: Transaction) {
    const html = `<html><body style="font-family:sans-serif;padding:24px;max-width:480px">
      <h2 style="color:#6C63FF">Transaction Receipt</h2>
      <hr/>
      <p><b>Type:</b> ${tx.type.toUpperCase()}</p>
      <p><b>Category:</b> ${tx.category}</p>
      <p><b>Venue:</b> ${tx.venue}</p>
      <p><b>Amount:</b> ₹${tx.amount.toLocaleString('en-IN')}</p>
      <p><b>Payment Method:</b> ${tx.paymentMethod}</p>
      <p><b>Date:</b> ${tx.date}</p>
      <p><b>Status:</b> ${tx.status}</p>
      ${tx.comments ? `<p><b>Comments:</b> ${tx.comments}</p>` : ''}
      <hr/><p style="color:#999;font-size:12px">Generated by A1 Groups App</p>
    </body></html>`;
    try { const { uri } = await Print.printToFileAsync({ html }); await Sharing.shareAsync(uri); } catch {}
  }

  const sorted = useMemo(() => {
    const arr = [...filtered];
    const stamp = (tx: typeof arr[number]) => tx.date + ('time' in tx ? tx.time || '' : '');
    switch (sortKey) {
      case 'date-desc':    return arr.sort((a, b) => stamp(b).localeCompare(stamp(a)));
      case 'date-asc':     return arr.sort((a, b) => stamp(a).localeCompare(stamp(b)));
      case 'amount-desc':  return arr.sort((a, b) => b.amount - a.amount);
      case 'amount-asc':   return arr.sort((a, b) => a.amount - b.amount);
      case 'venue-az':     return arr.sort((a, b) => a.venue.localeCompare(b.venue));
      case 'category-az':  return arr.sort((a, b) => a.category.localeCompare(b.category));
      case 'type-income':  return arr.sort((a, b) => (a.type === 'income' ? -1 : 1) - (b.type === 'income' ? -1 : 1));
      case 'type-expense': return arr.sort((a, b) => (a.type === 'expense' ? -1 : 1) - (b.type === 'expense' ? -1 : 1));
      case 'status':       return arr.sort((a, b) => a.status.localeCompare(b.status));
      default:             return arr.sort((a, b) => b.date.localeCompare(a.date));
    }
  }, [filtered, sortKey]);

  const transactionRows = useMemo(() => projectRows(sorted, tx => 'source' in tx ? undefined : tx.project), [sorted]);

  function projectSummary(p: Pick<typeof projects[number], 'key' | 'venue' | 'name' | 'paid' | 'pending'> & { entries: readonly unknown[] }) {
    return (
      <TouchableOpacity key={p.key} accessibilityRole="button" accessibilityLabel={'View project ' + p.name + ' at ' + p.venue}
        style={[s.chartCard, { backgroundColor: t.card, borderColor: t.border, gap: 6 }]}
        onPress={() => {
          setProjectSearch('');
          setExpandedProject(p.key);
          setActiveTab('projects');
        }}>
        <Text style={{ color: t.sub, fontSize: 12 }}>Project · {p.venue} · {p.entries.length} {p.entries.length === 1 ? 'entry' : 'entries'}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Text style={{ flexGrow: 1, color: t.text, fontFamily: 'ManropeBold', fontSize: 16 }}>{p.name}</Text>
          <Text style={{ color: t.text, fontFamily: 'ManropeExtraBold', fontSize: 16 }}>{fmt((p.paid + p.pending) / 100)}</Text>
        </View>
        <Text style={{ color: t.sub, fontSize: 12 }}>Paid {fmt(p.paid / 100)} · Pending {fmt(p.pending / 100)}</Text>
        <Text style={{ color: isDark ? '#62E4CD' : '#08756F', fontFamily: 'ManropeBold', fontSize: 13 }}>View full project ›</Text>
      </TouchableOpacity>
    );
  }

  return (
    <SafeAreaView style={[s.safe, { backgroundColor: t.bg }]}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      {/* ── HEADER ─────────────────────────────────────────────────────── */}
      <View style={[s.header, { backgroundColor: t.card, borderBottomColor: t.border }]}>
        <Text style={[s.headerTitle, { color: t.text }]}>Accounts</Text>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <TouchableOpacity style={[s.iconBtn, { backgroundColor: isDark ? '#ffffff15' : '#08756F15' }]} onPress={() => setIsDark(!isDark)}>
            <Text>{isDark ? '☀️' : '🌙'}</Text>
          </TouchableOpacity>
          {activeTab === 'accounts' && (
            <TouchableOpacity style={[s.addBtn, { backgroundColor: '#08756F' }]} onPress={openAdd}>
              <Text style={{ color: '#fff', fontFamily: 'ManropeBold', fontSize: 13 }}>+ Add</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* ── TAB SWITCHER ───────────────────────────────────────────────── */}
      <View style={{ flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 10, gap: 8, backgroundColor: t.card, borderBottomWidth: 1, borderBottomColor: t.border }}>
        {(['accounts', 'projects', 'debt', 'loans'] as const).map(tab => {
          const labels: Record<string, string> = { accounts: 'Accounts', projects: 'Projects', debt: 'Debt', loans: 'Loans Given' };
          const active = activeTab === tab;
          return (
            <TouchableOpacity key={tab}
              style={[s.typeChip, { justifyContent: 'center', flexGrow: tab === 'loans' ? 1.35 : 1, backgroundColor: active ? '#08756F' : t.bg, borderColor: active ? '#08756F' : t.border }]}
              onPress={() => setActiveTab(tab)}>
              <Text style={{ color: active ? '#fff' : t.text, fontWeight: active ? '700' : '500', fontSize: 12 }}>{labels[tab]}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <View style={{ flex: 1 }}>
      {activeTab === 'projects' ? (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingVertical: 16, paddingBottom: 48 }}>
          {selectedProject ? (
            <TouchableOpacity onPress={() => setExpandedProject('')} style={{ paddingHorizontal: 16, paddingBottom: 14 }}>
              <Text style={{ color: isDark ? '#62E4CD' : '#08756F', fontFamily: 'ManropeBold' }}>‹ All projects</Text>
            </TouchableOpacity>
          ) : (
          <View style={{ marginHorizontal: 16, gap: 12, marginBottom: 16 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Text style={{ flexGrow: 1, fontSize: 19, fontFamily: 'ManropeExtraBold', color: t.text }}>Expense projects</Text>
              <TouchableOpacity accessibilityRole="button" style={[s.addBtn, { backgroundColor: '#08756F' }]}
                onPress={() => addProjectExpense()}>
                <Text style={s.saveTxt}>+ New project</Text>
              </TouchableOpacity>
            </View>
            <Text style={{ color: t.sub, fontSize: 13, lineHeight: 20 }}>
              Group expenses across months by venue and project. To include a past expense, edit it and enter the project name.
            </Text>
            {projects.length > 0 && <TextInput style={[s.searchBox, { backgroundColor: t.card, borderColor: t.border, color: t.text }]}
              value={projectSearch} onChangeText={setProjectSearch} placeholder="Search projects or venues" placeholderTextColor={t.sub} />}
          </View>
          )}
          {loading ? <ActivityIndicator color="#08756F" /> : !visibleProjects.length ? (
            <View style={[s.chartCard, { backgroundColor: t.card, borderColor: t.border }]}>
              <Text style={{ color: t.text, fontFamily: 'ManropeBold', marginBottom: 6 }}>{projects.length ? 'No matching projects' : 'Planning a renovation?'}</Text>
              <Text style={{ color: t.sub, lineHeight: 21 }}>{projects.length ? 'Try another project name or venue.' : 'Tap New project, choose a venue and save your first expense. Add further expenses to the same project as work progresses.'}</Text>
            </View>
          ) : visibleProjects.map(p => {
            const expanded = expandedProject === p.key;
            return (
              <View key={p.key} style={{ marginBottom: 10 }}>
                <View style={[s.chartCard, { backgroundColor: t.card, borderColor: t.border }]}>
                  <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded }}
                    onPress={() => setExpandedProject(expanded ? '' : p.key)}>
                    <Text style={{ color: t.sub, fontSize: 12, fontFamily: 'ManropeSemiBold' }}>{p.venue} · {p.entries.length} {p.entries.length === 1 ? 'entry' : 'entries'}</Text>
                    <Text style={{ fontSize: 18, color: t.text, fontFamily: 'ManropeExtraBold', marginVertical: 6 }}>{p.name}</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingVertical: 12, borderTopWidth: 1, borderColor: t.border }}>
                      {([['Paid', p.paid], ['Pending', p.pending], ['Total cost', p.paid + p.pending]] as const).map(([label, value]) => (
                        <View key={label} style={{ flexGrow: 1, minWidth: 72 }}>
                          <Text style={{ fontSize: 12, color: t.sub }}>{label}</Text>
                          <Text style={{ fontSize: 16, color: t.text, fontFamily: 'ManropeExtraBold' }}>{fmt(value / 100)}</Text>
                        </View>
                      ))}
                    </View>
                  </TouchableOpacity>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                    <TouchableOpacity onPress={() => setExpandedProject(expanded ? '' : p.key)} style={{ paddingVertical: 10 }}>
                      <Text style={{ color: isDark ? '#62E4CD' : '#08756F', fontFamily: 'ManropeBold' }}>{expanded ? 'Hide details' : 'View expenses'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity accessibilityRole="button" style={[s.addBtn, { backgroundColor: '#08756F' }]} onPress={() => addProjectExpense(p.venue,p.name)}>
                      <Text style={{ color: '#fff', fontSize: 13, fontFamily: 'ManropeBold' }}>+ Add expense</Text>
                    </TouchableOpacity>
                  </View>
                  {expanded && p.categories.size > 0 && (
                    <View style={{ borderTopWidth: 1, borderColor: t.border, marginTop: 14, paddingTop: 12, gap: 6 }}>
                      <Text style={{ color: t.text, fontFamily: 'ManropeBold' }}>Paid by category</Text>
                      {Array.from(p.categories).map(([category, paid]) => (
                        <View key={category} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                          <Text style={{ color: t.sub }}>{category}</Text>
                          <Text style={{ color: t.text, fontFamily: 'ManropeSemiBold' }}>{fmt(paid / 100)}</Text>
                        </View>
                      ))}
                    </View>
                  )}
                  {expanded && p.entries.some(tx => tx.status === 'cancelled') && <Text style={{ color: t.sub, marginTop: 12 }}>Cancelled entries are excluded from totals.</Text>}
                </View>
                {expanded && p.entries.map(tx => (
                  <TxRow key={tx.id} tx={tx} isDark={isDark}
                    onView={() => setViewTx(tx)} onEdit={() => openEdit(tx)}
                    onDelete={() => handleDelete(tx.id)} onPrint={() => handlePrint(tx)} />
                ))}
              </View>
            );
          })}
        </ScrollView>
      ) : activeTab !== 'accounts' ? (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingVertical: 16, paddingBottom: 48 }} showsVerticalScrollIndicator={false}>
          <DebtTab key={activeTab}
            persons={activeTab === 'debt' ? debtors : lenders}
            setPersons={activeTab === 'debt' ? setDebtors : setLenders}
            storageKey={activeTab === 'debt' ? 'a1_debtors' : 'a1_loans'}
            isDark={isDark}
            tabType={activeTab as 'debt' | 'loans'}
          />
        </ScrollView>
      ) : loading || feedLoading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: 36, marginBottom: 12 }}>💰</Text>
          <Text style={{ color: t.sub, fontSize: 15 }}>Loading financial data…</Text>
        </View>
      ) : (
      <ScrollView contentContainerStyle={{ paddingBottom: 48 }} showsVerticalScrollIndicator={false}>

        {/* ── YEARLY FINANCIAL OVERVIEW ──────────────────────────────────── */}
        <Text style={[s.sectionTitle, { color: t.text }]}>Yearly Financial Overview</Text>

        {/* Year + Venue selectors */}
        <View style={[s.chartCard, { backgroundColor: t.card, borderColor: t.border }]}>
          <Text style={{ color: t.sub, fontSize: 10, fontFamily: 'ManropeBold', letterSpacing: 0.6, marginBottom: 8 }}>SELECT YEAR</Text>
          <YearPicker year={yYear} onChange={setYYear} isDark={isDark} />
          <Text style={{ color: t.sub, fontSize: 10, fontFamily: 'ManropeBold', letterSpacing: 0.6, marginBottom: 8 }}>VENUE FILTER</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {['All Venues', ...VENUES].map(v => {
              const active = yVenue === v;
              return (
                <TouchableOpacity key={v}
                  style={[s.venueChip, { backgroundColor: active ? '#08756F20' : 'transparent', borderColor: active ? '#08756F' : t.border, marginRight: 6 }]}
                  onPress={() => setYVenue(v)}>
                  <Text style={{ color: active ? '#08756F' : t.sub, fontSize: 11, fontWeight: active ? '700' : '400' }}>{v}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>

        {/* Year summary banner */}
        {!yLoading && (
          <View style={[s.chartCard, { backgroundColor: '#08756F', borderColor: '#08756F', paddingVertical: 18 }]}>
            <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: 11, fontFamily: 'ManropeBold', marginBottom: 10 }}>
              {yYear}  ·  {yVenue !== 'All Venues' ? yVenue : 'All Venues'}
            </Text>
            <View style={{ flexDirection: 'row', gap: 0 }}>
              {[
                { label: 'BOOKINGS',   val: String(yTotal.count)       },
                { label: 'REVENUE',    val: fmt(yTotal.revenue)         },
                { label: 'EXPENSES',   val: fmt(yTotal.expenses)        },
                { label: 'NET PROFIT', val: fmt(yTotal.net)             },
              ].map((item, i) => (
                <View key={i} style={{ flex: 1, alignItems: 'center', borderLeftWidth: i > 0 ? 1 : 0, borderLeftColor: 'rgba(255,255,255,0.2)' }}>
                  <Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 9, fontFamily: 'ManropeBold', marginBottom: 4 }}>{item.label}</Text>
                  <Text style={{ color: '#fff', fontSize: 14, fontFamily: 'ManropeExtraBold' }}>{item.val}</Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Monthly accordion rows */}
        {yLoading ? (
          <View style={{ alignItems: 'center', paddingVertical: 32 }}>
            <ActivityIndicator color="#08756F" size="large" />
            <Text style={{ color: t.sub, marginTop: 12, fontSize: 13 }}>Loading {yYear} data…</Text>
          </View>
        ) : monthData.map(m => {
          const isOpen = yExpanded.has(m.mi);
          const hasData = m.count > 0;
          return (
            <View key={m.mi} style={[s.chartCard, { backgroundColor: t.card, borderColor: hasData ? t.border : t.border + '60', padding: 0, overflow: 'hidden', marginBottom: 8 }]}>

              {/* ── Accordion header ─────────────────────────────── */}
              <TouchableOpacity
                style={{ padding: 14 }}
                onPress={() => hasData && toggleMonth(m.mi)}
                activeOpacity={hasData ? 0.7 : 1}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  {/* Month colour dot */}
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: hasData ? '#08756F' : t.sub, marginRight: 10 }} />

                  <View style={{ flex: 1 }}>
                    <Text style={{ color: hasData ? t.text : t.sub, fontSize: 14, fontWeight: hasData ? '700' : '500', marginBottom: 5 }}>
                      {m.label} {yYear}
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                      <Text style={{ color: t.sub, fontSize: 11 }}>
                        <Text style={{ color: t.text, fontFamily: 'ManropeBold' }}>{m.count}</Text> bookings
                      </Text>
                      <Text style={{ color: '#27ae60', fontSize: 11, fontFamily: 'ManropeSemiBold' }}>↑ {fmt(m.revenue)}</Text>
                      <Text style={{ color: '#e74c3c', fontSize: 11, fontFamily: 'ManropeSemiBold' }}>↓ {fmt(m.expenses)}</Text>
                      <Text style={{ color: m.net >= 0 ? '#08756F' : '#e74c3c', fontSize: 11, fontFamily: 'ManropeExtraBold' }}>
                        Net {m.net >= 0 ? '+' : ''}{fmt(m.net)}
                      </Text>
                    </View>
                  </View>

                  {hasData ? (
                    <Text style={{ color: '#08756F', fontSize: 16, marginLeft: 8 }}>{isOpen ? '▲' : '▼'}</Text>
                  ) : (
                    <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: t.border }}>
                      <Text style={{ color: t.sub, fontSize: 10 }}>No bookings</Text>
                    </View>
                  )}
                </View>
              </TouchableOpacity>

              {/* ── Expanded booking details ──────────────────────── */}
              {isOpen && (
                <View style={{ borderTopWidth: 1, borderTopColor: t.border }}>

                  {/* Column headers */}
                  <View style={{ flexDirection: 'row', paddingHorizontal: 14, paddingVertical: 8, backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)' }}>
                    <Text style={{ flex: 2.5, color: t.sub, fontSize: 9, fontFamily: 'ManropeBold', letterSpacing: 0.4 }}>CUSTOMER / EVENT</Text>
                    <Text style={{ flex: 1, color: '#27ae60', fontSize: 9, fontFamily: 'ManropeBold', textAlign: 'right' }}>REVENUE</Text>
                    <Text style={{ flex: 1, color: '#e74c3c', fontSize: 9, fontFamily: 'ManropeBold', textAlign: 'right' }}>EXPENSES</Text>
                    <Text style={{ flex: 1, color: '#9b59b6', fontSize: 9, fontFamily: 'ManropeBold', textAlign: 'right' }}>DECOR</Text>
                    <Text style={{ flex: 1, color: '#08756F', fontSize: 9, fontFamily: 'ManropeBold', textAlign: 'right' }}>NET</Text>
                  </View>

                  {/* Booking rows */}
                  {m.bookings
                    .slice()
                    .sort((a, b) => a.date.localeCompare(b.date))
                    .map((b, bi) => {
                      const rev   = bkRev(b);
                      const xp    = bkExp(b);
                      const decor = bkDecor(b);
                      const net   = bkNet(b);
                      return (
                        <TouchableOpacity
                          key={b._id}
                          activeOpacity={0.65}
                          onPress={() => router.push({ pathname: '/(tabs)/bookings', params: { bookingId: b._id } } as any)}
                          style={{
                            paddingHorizontal: 14, paddingVertical: 11,
                            borderBottomWidth: 1, borderBottomColor: t.border,
                            backgroundColor: bi % 2 === 1 ? (isDark ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.018)') : 'transparent',
                          }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                            <View style={{ flex: 2.5 }}>
                              <Text style={{ color: t.text, fontSize: 12, fontFamily: 'ManropeBold' }} numberOfLines={1}>
                                {b.client || '—'}
                              </Text>
                              <Text style={{ color: t.sub, fontSize: 10, marginTop: 2 }}>
                                📅 {b.date}  ·  {b.venue}
                              </Text>
                              {!!b.eventName && (
                                <Text style={{ color: t.sub, fontSize: 10 }} numberOfLines={1}>{b.eventName}</Text>
                              )}
                            </View>
                            <Text style={{ flex: 1, color: '#27ae60', fontSize: 12, fontFamily: 'ManropeBold', textAlign: 'right' }}>{fmt(rev)}</Text>
                            <Text style={{ flex: 1, color: '#e74c3c', fontSize: 12, fontFamily: 'ManropeBold', textAlign: 'right' }}>{fmt(xp)}</Text>
                            <Text style={{ flex: 1, color: decor > 0 ? '#9b59b6' : t.sub, fontSize: 12, fontFamily: 'ManropeBold', textAlign: 'right' }}>
                              {decor > 0 ? fmt(decor) : '—'}
                            </Text>
                            <Text style={{ flex: 1, color: net >= 0 ? '#08756F' : '#e74c3c', fontSize: 12, fontFamily: 'ManropeExtraBold', textAlign: 'right' }}>
                              {net >= 0 ? '+' : ''}{fmt(net)}
                            </Text>
                            <Text style={{ color: t.sub, fontSize: 13, marginLeft: 6 }}>›</Text>
                          </View>
                        </TouchableOpacity>
                      );
                    })}

                  {/* Monthly totals footer */}
                  <View style={{ paddingHorizontal: 14, paddingVertical: 14, backgroundColor: isDark ? 'rgba(108,99,255,0.12)' : 'rgba(108,99,255,0.07)' }}>
                    <Text style={{ color: '#08756F', fontSize: 11, fontFamily: 'ManropeExtraBold', marginBottom: 10 }}>
                      Monthly Totals — {m.label}
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 0 }}>
                      {[
                        { label: 'REVENUE',    val: fmt(m.revenue),  color: '#27ae60' },
                        { label: 'EXPENSES',   val: fmt(m.expenses), color: '#e74c3c' },
                        { label: 'NET PROFIT', val: `${m.net >= 0 ? '+' : ''}${fmt(m.net)}`, color: m.net >= 0 ? '#08756F' : '#e74c3c' },
                      ].map((item, i) => (
                        <View key={i} style={{ flex: 1, alignItems: i === 0 ? 'flex-start' : i === 2 ? 'flex-end' : 'center' }}>
                          <Text style={{ color: t.sub, fontSize: 9, fontFamily: 'ManropeBold', marginBottom: 3 }}>{item.label}</Text>
                          <Text style={{ color: item.color, fontSize: 15, fontFamily: 'ManropeExtraBold' }}>{item.val}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                </View>
              )}
            </View>
          );
        })}

        {/* ── OVERALL NET EARNINGS ──────────────────────────────────────── */}
        <Text style={[s.sectionTitle, { color: t.text }]}>Overall Net Earnings</Text>
        <View style={[s.chartCard, { backgroundColor: t.card, borderColor: t.border }]}>
          <Text style={{ color: t.sub, fontSize: 11, marginBottom: 12, lineHeight: 16 }}>
            Venue revenue minus all business expenses — employees, rent, power bills, maintenance, etc.
            (manual or otherwise), filtered by the date each entry was made.
          </Text>

          {/* Period toggle */}
          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
            {(['Monthly', 'Yearly'] as const).map(p => {
              const active = nePeriod === p;
              return (
                <TouchableOpacity key={p}
                  style={[s.chip, { backgroundColor: active ? '#08756F' : t.bg, borderColor: active ? '#08756F' : t.border, flex: 1, alignItems: 'center', marginRight: 0 }]}
                  onPress={() => { setNePeriod(p); }}>
                  <Text style={{ color: active ? '#fff' : t.sub, fontWeight: active ? '700' : '500', fontSize: 13 }}>{p}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <PeriodPicker date={neRefDate} monthly={nePeriod === 'Monthly'} onChange={setNeRefDate} isDark={isDark} />

          {/* Breakdown */}
          <View style={{ borderTopWidth: 1, borderTopColor: t.border, paddingTop: 12 }}>
            <Text style={{ color: t.sub, fontSize: 11, fontFamily: 'ManropeBold', marginBottom: 10, letterSpacing: 0.5 }}>{neLabel.toUpperCase()}</Text>

            {/* Base — Venue NET PROFIT (already nets Booking Expenses) + manually entered income */}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 7 }}>
              <Text style={{ color: t.text, fontSize: 13, fontFamily: 'ManropeSemiBold' }}>Venue Net Profit (Bookings)</Text>
              <Text style={{ color: neVenueNetProfit >= 0 ? '#27ae60' : '#e74c3c', fontSize: 14, fontFamily: 'ManropeBold' }}>
                {neVenueNetProfit >= 0 ? '+' : '-'}{fmt(Math.abs(neVenueNetProfit))}
              </Text>
            </View>
            {neManualIncome > 0 && (
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 7 }}>
                <Text style={{ color: t.sub, fontSize: 12 }}>Other Income (Manual entries)</Text>
                <Text style={{ color: '#27ae60', fontSize: 13, fontFamily: 'ManropeSemiBold' }}>+{fmt(neManualIncome)}</Text>
              </View>
            )}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12, paddingTop: 4 }}>
              <Text style={{ color: t.text, fontSize: 13, fontFamily: 'ManropeBold' }}>Total Net Revenue</Text>
              <Text style={{ color: neTotalRevenue >= 0 ? '#27ae60' : '#e74c3c', fontSize: 14, fontFamily: 'ManropeExtraBold' }}>
                {neTotalRevenue >= 0 ? '+' : '-'}{fmt(Math.abs(neTotalRevenue))}
              </Text>
            </View>

            {/* Deduct ONLY other business overheads — not booking or decor expenses */}
            <Text style={{ color: t.sub, fontSize: 10, fontFamily: 'ManropeBold', marginBottom: 8, letterSpacing: 0.5 }}>LESS: OTHER BUSINESS EXPENSES</Text>
            {([
              ['Employee Expenses', neEmployeeExpense],
              ['Other Expenses (Rent, Power, Maintenance, etc.)', neManualExpense],
              ...(neRentalExpense > 0 ? [['Rental Expenses', neRentalExpense] as [string, number]] : []),
            ] as [string, number][]).map(([label, val]) => (
              <View key={label} style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 7 }}>
                <Text style={{ color: t.sub, fontSize: 12 }}>{label}</Text>
                <Text style={{ color: '#e74c3c', fontSize: 13, fontFamily: 'ManropeSemiBold' }}>−{fmt(val)}</Text>
              </View>
            ))}

            <View style={{ height: 1, backgroundColor: t.border, marginVertical: 10 }} />

            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
              <Text style={{ color: t.text, fontSize: 13, fontFamily: 'ManropeBold' }}>Total Other Expenses</Text>
              <Text style={{ color: '#e74c3c', fontSize: 14, fontFamily: 'ManropeExtraBold' }}>−{fmt(neOtherExpenses)}</Text>
            </View>

            <View style={{
              flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
              marginTop: 10, paddingTop: 12, borderTopWidth: 2,
              borderTopColor: neNetEarnings >= 0 ? '#6C63FF30' : '#e74c3c30',
            }}>
              <Text style={{ color: neNetEarnings >= 0 ? '#08756F' : '#e74c3c', fontSize: 15, fontFamily: 'ManropeExtraBold' }}>Overall Net Earnings</Text>
              <Text style={{ color: neNetEarnings >= 0 ? '#08756F' : '#e74c3c', fontSize: 19, fontFamily: 'ManropeExtraBold' }}>
                {neNetEarnings >= 0 ? '+' : '-'}{fmt(Math.abs(neNetEarnings))}
              </Text>
            </View>
            <Text style={{ color: t.sub, fontSize: 9, marginTop: 8, fontStyle: 'italic' }}>
              = Venue Net Profit (not Revenue) + Manual Income − Total Other Expenses (Decor expense excluded)
            </Text>
          </View>

          {/* Manual income category breakdown */}
          {neManualIncomeCats.length > 0 && (
            <View style={{ marginTop: 16, paddingTop: 14, borderTopWidth: 1, borderTopColor: t.border }}>
              <Text style={{ color: t.text, fontSize: 12, fontFamily: 'ManropeBold', marginBottom: 10 }}>Other Income — Breakdown</Text>
              {neManualIncomeCats.map(c => <HBar key={c.c} label={c.c} value={c.a} max={maxNeManualIncomeCat} color="#27ae60" isDark={isDark} />)}
            </View>
          )}

          {/* Manual expense category breakdown */}
          {neManualCats.length > 0 && (
            <View style={{ marginTop: 16, paddingTop: 14, borderTopWidth: 1, borderTopColor: t.border }}>
              <Text style={{ color: t.text, fontSize: 12, fontFamily: 'ManropeBold', marginBottom: 10 }}>Other Expenses — Breakdown</Text>
              {neManualCats.map(c => <HBar key={c.c} label={c.c} value={c.a} max={maxNeManualCat} color="#e74c3c" isDark={isDark} />)}
            </View>
          )}
        </View>

        {/* ── ACTIVITY ───────────────────────────────────────────────────── */}
        <View style={{ flexDirection: 'row', paddingHorizontal: 16, marginTop: 4, marginBottom: 12, gap: 8 }}>
          <TouchableOpacity style={[s.typeChip, { backgroundColor: viewMode === 'manual' ? '#08756F' : t.card, borderColor: viewMode === 'manual' ? '#08756F' : t.border }]}
            onPress={() => setViewMode('manual')}>
            <Text style={{ color: viewMode === 'manual' ? '#fff' : t.text, fontFamily: 'ManropeBold', fontSize: 13 }}>📋 Manual & Staff</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[s.typeChip, { backgroundColor: viewMode === 'feed' ? '#08756F' : t.card, borderColor: viewMode === 'feed' ? '#08756F' : t.border }]}
            onPress={() => setViewMode('feed')}>
            <Text style={{ color: viewMode === 'feed' ? '#fff' : t.text, fontFamily: 'ManropeBold', fontSize: 13 }}>🔄 All Activity</Text>
          </TouchableOpacity>
        </View>

        <View style={[s.chartCard, { backgroundColor: t.card, borderColor: t.border }]}>
          <View style={{ flexDirection: 'row', gap: 6, marginBottom: 10 }}>
            {(['All Time', 'Monthly', 'Yearly'] as const).map(option => (
              <TouchableOpacity key={option} onPress={() => setPeriod(option)}
                style={{ flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 42, borderRadius: 10,
                  backgroundColor: period === option ? '#08756F' : t.bg }}>
                <Text style={{ color: period === option ? '#fff' : t.text, fontFamily: 'ManropeBold', fontSize: 13 }}>{option}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {period !== 'All Time' && <PeriodPicker date={refDate} monthly={period === 'Monthly'} onChange={setRefDate} isDark={isDark} />}
        </View>

        {viewMode === 'manual' ? (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, marginBottom: 8 }}>
              <Text style={[s.sectionTitle, { color: t.text, marginBottom: 0, paddingHorizontal: 0, flex: 1 }]}>
                Transactions ({transactionRows.length})
              </Text>
              <TouchableOpacity
                style={[s.sortBtn, { backgroundColor: sortKey !== 'date-desc' ? '#08756F' : t.card, borderColor: sortKey !== 'date-desc' ? '#08756F' : t.border }]}
                onPress={() => setShowSort(true)}>
                <Text style={{ fontSize: 15, color: sortKey !== 'date-desc' ? '#fff' : t.text }}>⇅ Sort</Text>
              </TouchableOpacity>
            </View>
            {sortKey !== 'date-desc' && (
              <View style={{ paddingHorizontal: 16, marginBottom: 6 }}>
                <Text style={{ color: '#08756F', fontSize: 12 }}>
                  {SORT_OPTIONS.find(o => o.key === sortKey)?.icon} {SORT_OPTIONS.find(o => o.key === sortKey)?.label}
                </Text>
              </View>
            )}
            <View style={{ paddingHorizontal: 16, marginBottom: 10 }}>
              <TextInput style={[s.searchBox, { backgroundColor: t.card, borderColor: t.border, color: t.text }]}
                value={search} onChangeText={setSearch}
                placeholder="Search transactions…" placeholderTextColor={t.sub} />
            </View>
            {sorted.length === 0 ? (
              <View style={{ alignItems: 'center', padding: 32 }}>
                <Text style={{ fontSize: 40 }}>📂</Text>
                <Text style={{ color: t.sub, marginTop: 8 }}>No transactions found</Text>
              </View>
            ) : transactionRows.map(row => {
              if ('group' in row) return projectSummary(row.group);
              const tx = row.item;
              return 'source' in tx ? (
              <FeedRow key={tx.id} item={tx} isDark={isDark} />
            ) : (
              <TxRow key={tx.id} tx={tx} isDark={isDark}
                onView={() => setViewTx(tx)} onEdit={() => openEdit(tx)}
                onDelete={() => handleDelete(tx.id)} onPrint={() => handlePrint(tx)} />
              );
            })}
          </>
        ) : (
          <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ paddingHorizontal: 16, marginBottom: 8 }}>
              {['All', 'Bookings', 'Decors', 'Employees', 'Rentals', 'Manual'].map(src => {
                const active = feedSource === src;
                const col = src === 'All' ? '#08756F' : SOURCE_COLORS[src] ?? '#08756F';
                return (
                  <TouchableOpacity key={src}
                    style={[s.venueChip, { backgroundColor: active ? col + '20' : 'transparent', borderColor: active ? col : t.border }]}
                    onPress={() => setFeedSource(src)}>
                    <Text style={{ color: active ? col : t.sub, fontSize: 12, fontWeight: active ? '700' : '400' }}>{src}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <View style={{ paddingHorizontal: 16, marginBottom: 10, flexDirection: 'row', gap: 8 }}>
              <TextInput style={[s.searchBox, { backgroundColor: t.card, borderColor: t.border, color: t.text, flex: 1 }]}
                value={feedSearch} onChangeText={setFeedSearch}
                placeholder="Search activity…" placeholderTextColor={t.sub} />
              <TouchableOpacity style={[s.sortBtn, { backgroundColor: t.card, borderColor: t.border }]}
                onPress={() => { loadFeed(); loadTxs(); }}>
                <Text style={{ color: t.text, fontSize: 15 }}>{feedLoading ? '⏳' : '↻'}</Text>
              </TouchableOpacity>
            </View>
            {(() => {
              const matchingFeed = feedItems.filter(item => {
                const srcOk    = feedSource === 'All' || item.source === feedSource;
                const periodOk = isInPeriod(evDate(item), period, refDate);
                const searchOk = !feedSearch || [item.category, item.reference, item.venue, item.note]
                  .some(f => f?.toLowerCase().includes(feedSearch.toLowerCase()));
                return srcOk && periodOk && searchOk;
              });
              const displayFeed = projectRows(matchingFeed, item => item.source === 'Manual' ? item.reference : undefined);
              return (
                <>
                  <View style={{ paddingHorizontal: 16, marginBottom: 8 }}>
                    <Text style={{ color: t.sub, fontSize: 12 }}>
                      {displayFeed.length} entries · {feedSource !== 'All' ? feedSource : 'All Sources'}
                    </Text>
                  </View>
                  {feedLoading ? (
                    <View style={{ alignItems: 'center', padding: 32 }}>
                      <Text style={{ color: t.sub }}>Loading activity…</Text>
                    </View>
                  ) : displayFeed.length === 0 ? (
                    <View style={{ alignItems: 'center', padding: 32 }}>
                      <Text style={{ fontSize: 40 }}>📭</Text>
                      <Text style={{ color: t.sub, marginTop: 8 }}>No activity found</Text>
                    </View>
                  ) : displayFeed.map(row => 'group' in row ? projectSummary(row.group) : <FeedRow key={row.item.id} item={row.item} isDark={isDark} />)}
                </>
              );
            })()}
          </>
        )}

      </ScrollView>
      )}
      </View>

      <TxModal expenseCategories={expenseCategories} projects={projects.filter(p => p.venue === form.venue).map(p => p.name)}
        requireProject={activeTab === 'projects' && !isEdit} saving={saving} visible={showAdd} form={form} setForm={setForm} onSave={handleSave}
        onClose={() => { setShowAdd(false); setEditTx(null); }} isDark={isDark} isEdit={isEdit} />
      <DetailModal tx={viewTx} onClose={() => setViewTx(null)}
        onEdit={() => { if (viewTx) { openEdit(viewTx); setViewTx(null); } }}
        onDelete={() => { if (viewTx) { handleDelete(viewTx.id); setViewTx(null); } }}
        isDark={isDark} />
      <SortModal visible={showSort} current={sortKey} onSelect={setSortKey} onClose={() => setShowSort(false)} isDark={isDark} />
    </SafeAreaView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  safe:        { flex: 1 },
  header:      { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 14, borderBottomWidth: 1 },
  headerTitle: { fontSize: 22, fontFamily: 'ManropeExtraBold', letterSpacing: -0.6 },
  iconBtn:     { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  addBtn:      { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 20 },
  chip:        { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, borderWidth: 1, marginRight: 8 },
  venueChip:   { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20, borderWidth: 1, marginRight: 8 },
  typeChip:    { flex: 1, paddingVertical: 10, borderRadius: 12, borderWidth: 1, alignItems: 'center' },
  grid:        { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 14, gap: 10, marginVertical: 4 },
  summaryCard: { flexBasis: '45%', flexGrow: 1, padding: 14, borderRadius: 16, borderWidth: 1, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  summaryIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  summaryTitle:{ fontSize: 11, fontFamily: 'ManropeSemiBold', letterSpacing: 0.2, marginBottom: 3 },
  summaryAmt:  { fontSize: 18, fontFamily: 'ManropeExtraBold', letterSpacing: -0.3 },
  sectionTitle:{ fontSize: 16, fontFamily: 'ManropeBold', marginBottom: 10, paddingHorizontal: 16, letterSpacing: -0.2 },
  chartCard:   { marginHorizontal: 16, marginBottom: 12, padding: 16, borderRadius: 16, borderWidth: 1, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 6, elevation: 1 },
  chartTitle:  { fontSize: 15, fontFamily: 'ManropeBold', marginBottom: 14, letterSpacing: -0.2 },
  venueCard:   { width: 168, padding: 16, borderRadius: 16, borderWidth: 1, marginRight: 10 },
  txRow:       { marginHorizontal: 16, marginBottom: 10, padding: 14, borderRadius: 16, borderWidth: 1, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 1 },
  txBadge:     { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, marginRight: 8 },
  txCat:       { fontSize: 14, fontFamily: 'ManropeSemiBold' },
  txStatus:    { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 8 },
  txBtn:       { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10, borderWidth: 1 },
  searchBox:   { padding: 12, borderRadius: 12, borderWidth: 1, fontFamily: 'Manrope', fontSize: 14 },
  overlay:     { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet:       { width: '100%', maxWidth: 720, alignSelf: 'center',  maxHeight: SHEET_MAX_H, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20 },
  sheetTitle:  { fontSize: 20, fontFamily: 'ManropeExtraBold', letterSpacing: -0.3 },
  fieldLabel:  { fontSize: 12, fontFamily: 'ManropeSemiBold', marginBottom: 6, letterSpacing: 0.2 },
  selectTrigger: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12, borderRadius: 12, borderWidth: 1, marginBottom: 0 },
  selectPanel: { margin: 20, borderRadius: 16, borderWidth: 1, padding: 14 },
  selectSearch:{ padding: 11, borderRadius: 10, borderWidth: 1, marginBottom: 10 },
  selectOpt:   { padding: 13, borderRadius: 8 },
  input:       { paddingHorizontal: 14, paddingVertical: 12, borderRadius: 12, borderWidth: 1, marginBottom: 12, fontFamily: 'Manrope', fontSize: 14 },
  typeBtn:     { flex: 1, padding: 11, borderRadius: 12, borderWidth: 1.5, alignItems: 'center' },
  saveBtn:     { padding: 15, borderRadius: 11, alignItems: 'center', marginTop: 8 },
  saveTxt:     { color: '#fff', fontFamily: 'ManropeBold', fontSize: 15, letterSpacing: 0.2 },
  detailAmt:   { padding: 18, borderRadius: 16, alignItems: 'center', marginBottom: 14 },
  detailRow:   { flexDirection: 'row', paddingVertical: 12, borderBottomWidth: 1 },
  detailBtn:   { flex: 1, padding: 13, borderRadius: 12, alignItems: 'center' },
  sortBtn:     { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, borderWidth: 1 },
  sortRow:     { flexDirection: 'row', alignItems: 'center', padding: 14, borderRadius: 14, marginBottom: 8, borderWidth: 1 },
});
